import test from 'node:test';
import assert from 'node:assert/strict';
import { assignNodeGroup, computeForceLayout, computeNodeDegrees } from '../src/utils/forceGraph.ts';
import {
  addCanvasNode,
  buildCanvasEdgePath,
  collectCanvasMarkdownForAI,
  connectCanvasNodes,
  createStarterCanvas,
  deleteCanvasNodes,
  isCanvasFilePath,
  parseJsonCanvas,
  serializeJsonCanvas,
} from '../src/utils/jsonCanvas.ts';

test('computeForceLayout 确定性收敛且尊重拖拽固定节点坐标', () => {
  const nodes = [
    { id: 'a.md', title: 'A', tags: ['工作/后端'] },
    { id: 'b.md', title: 'B', tags: ['工作/前端'] },
    { id: 'c.md', title: 'C', tags: ['生活'] },
  ];
  const edges = [{ source: 'a.md', target: 'b.md' }];
  const pinned = new Map([['a.md', { x: 120, y: 140 }]]);
  const pos1 = computeForceLayout(nodes, edges, 720, 520, { pinned });
  const pos2 = computeForceLayout(nodes, edges, 720, 520, { pinned });

  assert.deepEqual(pos1.get('a.md'), { x: 120, y: 140 });
  assert.deepEqual(pos1.get('b.md'), pos2.get('b.md'));
  assert.equal(assignNodeGroup(nodes[0]), assignNodeGroup(nodes[1]));
  assert.equal(computeNodeDegrees(nodes, edges).get('a.md'), 1);
});

test('JSON Canvas 1.0 序列化、连线、删除与 AI 素材提取全流程正确', () => {
  assert.equal(isCanvasFilePath('/vault/idea.canvas'), true);
  assert.equal(isCanvasFilePath('/vault/readme.md'), false);

  const starter = createStarterCanvas();
  const raw = serializeJsonCanvas(starter);
  const parsed = parseJsonCanvas(raw);
  assert.equal(parsed.error, null);
  assert.equal(parsed.doc.nodes.length, 2);
  assert.equal(parsed.doc.edges.length, 1);

  const added = addCanvasNode(parsed.doc, {
    id: 'n3', type: 'file', x: 100, y: 300, width: 220, height: 100, file: 'notes/design.md',
  });
  const linked = connectCanvasNodes(added, 'card_ideas', 'n3', '参考');
  assert.equal(linked.edges.length, 2);

  const edgePath = buildCanvasEdgePath(linked.nodes[1], linked.nodes[2]);
  assert.match(edgePath.d, /^M /);

  const aiMarkdown = collectCanvasMarkdownForAI(linked);
  assert.match(aiMarkdown, /视觉白板/);
  assert.match(aiMarkdown, /\[\[notes\/design\.md\]\]/);
  assert.match(aiMarkdown, /参考/);

  const pruned = deleteCanvasNodes(linked, new Set(['n3']));
  assert.equal(pruned.nodes.length, 2);
  assert.equal(pruned.edges.length, 1);
});
