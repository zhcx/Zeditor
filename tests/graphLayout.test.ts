import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdjacency,
  circularLayout,
  filterGraph,
  neighborhoodIds,
  radialLayout,
} from '../src/utils/graphLayout.ts';

const node = (id: string, tags: string[] = []) => ({ id, title: id, tags });
const edge = (source: string, target: string) => ({ source, target });

test('buildAdjacency 构建无向邻接表', () => {
  const adjacency = buildAdjacency([edge('a', 'b'), edge('c', 'a')]);
  assert.deepEqual([...(adjacency.get('a') ?? [])].sort(), ['b', 'c']);
  assert.deepEqual([...(adjacency.get('b') ?? [])], ['a']);
  assert.deepEqual([...(adjacency.get('c') ?? [])], ['a']);
  assert.equal(adjacency.get('d'), undefined);
});

test('neighborhoodIds 按跳数 BFS 收集邻居', () => {
  const adjacency = buildAdjacency([edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'e')]);
  assert.deepEqual([...neighborhoodIds(adjacency, 'a', 0)], ['a']);
  assert.deepEqual([...neighborhoodIds(adjacency, 'a', 1)].sort(), ['a', 'b']);
  assert.deepEqual([...neighborhoodIds(adjacency, 'a', 2)].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...neighborhoodIds(adjacency, 'a', 4)].sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('circularLayout 将节点均匀分布到以视口为中心的圆上', () => {
  const positions = circularLayout([node('a'), node('b'), node('c')], 720, 520);
  assert.equal(positions.size, 3);
  const expectedRadius = Math.min(720, 520) * 0.34;
  for (const point of positions.values()) {
    const radius = Math.hypot(point.x - 360, point.y - 260);
    assert.ok(Math.abs(radius - expectedRadius) < 1e-6, `radius ${radius}`);
  }
});

test('radialLayout 以根节点为中心按跳数分层', () => {
  const nodes = [node('r'), node('a'), node('b'), node('c')];
  const adjacency = buildAdjacency([edge('r', 'a'), edge('r', 'b'), edge('a', 'c')]);
  const positions = radialLayout(nodes, 'r', adjacency, 720, 520, 2);
  assert.deepEqual(positions.get('r'), { x: 360, y: 260 });
  const ringGap = Math.min(720, 520) / (2 * (2 + 0.5));
  const radiusA = Math.hypot(positions.get('a')!.x - 360, positions.get('a')!.y - 260);
  assert.ok(Math.abs(radiusA - ringGap) < 1e-6, `radiusA ${radiusA}`);
  const radiusC = Math.hypot(positions.get('c')!.x - 360, positions.get('c')!.y - 260);
  assert.ok(Math.abs(radiusC - 2 * ringGap) < 1e-6, `radiusC ${radiusC}`);
});

test('radialLayout 在根节点不在集合时返回空', () => {
  const positions = radialLayout([node('a')], 'missing', buildAdjacency([]), 720, 520, 2);
  assert.equal(positions.size, 0);
});

test('filterGraph 按标签与标题过滤并保留两端可见的边', () => {
  const nodes = [node('a', ['x']), { id: 'b', title: 'Beta', tags: ['y'] }, node('c', ['x', 'z'])];
  const edges = [edge('a', 'b'), edge('b', 'c'), edge('a', 'missing')];
  const byTag = filterGraph(nodes, edges, { tag: 'x' });
  assert.deepEqual(byTag.nodes.map(item => item.id), ['a', 'c']);
  assert.deepEqual(byTag.edges, []);
  const bySearch = filterGraph(nodes, edges, { search: 'BETA' });
  assert.deepEqual(bySearch.nodes.map(item => item.id), ['b']);
  const all = filterGraph(nodes, edges, {});
  assert.deepEqual(all.edges, [edge('a', 'b'), edge('b', 'c')]);
});