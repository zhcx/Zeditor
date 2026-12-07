import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKnowledgeTree, countTreeNotes, filterKnowledgeNotes } from '../src/utils/knowledgeTree.ts';
import type { NoteMetadata } from '../src/utils/metadataIndex.ts';

function makeNote(over: Partial<NoteMetadata> = {}): NoteMetadata {
  return {
    path: 'root/note.md',
    title: 'Note',
    aliases: [],
    tags: [],
    properties: {},
    headings: [],
    links: [],
    tasks: [],
    searchText: '',
    modifiedAt: null,
    ...over,
  };
}

test('buildKnowledgeTree 按相对路径还原文件夹层级并统计笔记数', () => {
  const notes = [
    makeNote({ path: 'D:/vault/会议/周会.md', title: '周会' }),
    makeNote({ path: 'D:/vault/会议/月度/月会.md', title: '月会' }),
    makeNote({ path: 'D:/vault/随手记.md', title: '随手记' }),
    makeNote({ path: 'D:/other/外部.md', title: '外部' }),
  ];
  const tree = buildKnowledgeTree(notes, 'D:/vault');
  assert.equal(tree.name, 'vault');
  assert.equal(countTreeNotes(tree), 3);
  const folder = tree.children.find(child => child.name === '会议');
  assert.ok(folder?.isDirectory);
  assert.equal(folder.children.length, 2);
  assert.equal(countTreeNotes(folder), 2);
  assert.deepEqual(tree.children.map(child => child.name), ['会议', '随手记']);
  const conference = tree.children.find(child => child.name === '会议');
  assert.deepEqual(conference?.children.map(child => child.name), ['月度', '周会']);
});

test('filterKnowledgeNotes 按关键词与标签过滤，关键词覆盖标题、路径与标签', () => {
  const notes = [
    makeNote({ path: 'D:/vault/项目计划.md', title: '项目计划', tags: ['work'] }),
    makeNote({ path: 'D:/vault/读书笔记.md', title: '读书笔记', tags: ['life'] }),
    makeNote({ path: 'D:/vault/工作/周报.md', title: '周报', tags: ['work', 'week'] }),
  ];
  assert.deepEqual(filterKnowledgeNotes(notes, '', '').length, 3);
  assert.deepEqual(filterKnowledgeNotes(notes, '计划', '').map(note => note.title), ['项目计划']);
  assert.deepEqual(filterKnowledgeNotes(notes, '工作/', '').map(note => note.title), ['周报']);
  assert.deepEqual(filterKnowledgeNotes(notes, '', 'work').map(note => note.title), ['项目计划', '周报']);
  assert.deepEqual(filterKnowledgeNotes(notes, '周', 'work').map(note => note.title), ['周报']);
});
