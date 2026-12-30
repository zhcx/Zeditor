import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNoteMetadata } from '../src/utils/metadataIndex.ts';
import { filterKnowledgeNotes } from '../src/utils/knowledgeTree.ts';
import {
  buildTagTree,
  isValidTagName,
  renameTagInMarkdown,
  tagMatchesFilter,
} from '../src/utils/nestedTags.ts';

test('parseNoteMetadata 支持嵌套标签并兼容 Frontmatter 带 # 前缀', () => {
  const md = [
    '---',
    'tags:',
    '  - "#工作/项目/Zeditor"',
    '  - 知识库',
    '---',
    '正文含 #工作/周报 与 #生活/读书/2026。',
    '- [ ] 任务 #工作/项目/P0',
  ].join('\n');
  const meta = parseNoteMetadata('/vault/a.md', md);
  assert.ok(meta.tags.includes('工作/项目/Zeditor'));
  assert.ok(meta.tags.includes('工作/周报'));
  assert.ok(meta.tags.includes('生活/读书/2026'));
  assert.ok(meta.tags.includes('工作/项目/P0'));
  assert.deepEqual(meta.tasks[0].tags, ['工作/项目/P0']);
});

test('buildTagTree 构建层级树并正确去重计算子树文档数', () => {
  const tree = buildTagTree([
    { path: '/v/1.md', tags: ['工作/前端', '工作/后端'] },
    { path: '/v/2.md', tags: ['工作/前端/React'] },
    { path: '/v/3.md', tags: ['生活'] },
  ]);
  const work = tree.find((node) => node.name === '工作');
  assert.ok(work);
  // 1.md 同时有两个子标签，父节点应去重计为 2 篇而非 3 篇
  assert.equal(work.totalCount, 2);
  assert.equal(work.directCount, 0);
  const fe = work.children.find((node) => node.name === '前端');
  assert.ok(fe);
  assert.equal(fe.fullPath, '工作/前端');
  assert.equal(fe.directCount, 1);
  assert.equal(fe.totalCount, 2);
  assert.equal(fe.children[0].fullPath, '工作/前端/React');
});

test('filterKnowledgeNotes 选中父标签时前缀匹配子标签', () => {
  const n1 = parseNoteMetadata('/v/1.md', '# A\n#工作/项目/Zeditor');
  const n2 = parseNoteMetadata('/v/2.md', '# B\n#工作区');
  assert.equal(tagMatchesFilter('工作/项目/Zeditor', '工作'), true);
  assert.equal(tagMatchesFilter('工作区', '工作'), false);
  const filtered = filterKnowledgeNotes([n1, n2], '', '工作');
  assert.deepEqual(filtered.map((n) => n.path), ['/v/1.md']);
});

test('renameTagInMarkdown 同步更新 Frontmatter 与正文子标签，并跳过代码块', () => {
  const source = [
    '---',
    'title: 测试',
    'tags:',
    '  - 工作/前端',
    '  - 其他',
    '---',
    '正文 #工作 与 #工作/前端/UI 以及不相关的 #工作区。',
    '',
    '行内代码 `#工作/前端` 不应修改。',
    '```md',
    '#工作/前端 围栏代码内也不应修改',
    '```',
  ].join('\n');

  const { content, replacements } = renameTagInMarkdown(source, '工作', '研发');
  assert.equal(replacements, 3);
  assert.match(content, /- 研发\/前端/);
  assert.match(content, /正文 #研发 与 #研发\/前端\/UI 以及不相关的 #工作区/);
  assert.match(content, /`#工作\/前端`/);
  assert.match(content, /#工作\/前端 围栏代码内也不应修改/);
  assert.equal(isValidTagName('研发/前端'), true);
  assert.equal(isValidTagName('含 空格'), false);
});
