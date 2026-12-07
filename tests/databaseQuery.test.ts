import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDatabaseQuery,
  runDatabaseQuery,
  fieldValue,
  statusOf,
  dueOf,
  propertyText,
  DEFAULT_QUERY_FIELDS,
  buildQueryText,
  isQueryBuilderActive,
  EMPTY_QUERY_BUILDER,
} from '../src/utils/databaseQuery.ts';
import type { NoteMetadata, NoteTask } from '../src/utils/metadataIndex.ts';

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

function makeTask(over: Partial<NoteTask> = {}): NoteTask {
  return {
    text: 'task',
    done: false,
    due: null,
    tags: [],
    path: 'root/note.md',
    line: 1,
    ...over,
  };
}

// ---- parseDatabaseQuery ----

test('parses a full TABLE query with fields, FROM, WHERE, SORT and LIMIT', () => {
  const { query, error } = parseDatabaseQuery('TABLE title, status FROM #work WHERE status = active SORT due DESC LIMIT 5');
  assert.equal(error, undefined);
  assert.ok(query);
  assert.equal(query.type, 'table');
  assert.deepEqual(query.fields, ['title', 'status']);
  assert.deepEqual(query.from, { kind: 'tag', value: 'work' });
  assert.deepEqual(query.where, [{ field: 'status', operator: '=', value: 'active' }]);
  assert.deepEqual(query.sort, { field: 'due', direction: 'desc' });
  assert.equal(query.limit, 5);
});

test('parses LIST with a quoted folder source', () => {
  const { query, error } = parseDatabaseQuery('LIST FROM "projects"');
  assert.equal(error, undefined);
  assert.ok(query);
  assert.equal(query.type, 'list');
  assert.deepEqual(query.from, { kind: 'folder', value: 'projects' });
});

test('parses TASK with a tag source and no field list', () => {
  const { query, error } = parseDatabaseQuery('TASK FROM #todo');
  assert.equal(error, undefined);
  assert.ok(query);
  assert.equal(query.type, 'task');
  assert.deepEqual(query.from, { kind: 'tag', value: 'todo' });
  assert.deepEqual(query.fields, []);
});

test('TABLE without a field list keeps fields empty so defaults apply at run time', () => {
  const { query } = parseDatabaseQuery('TABLE');
  assert.ok(query);
  assert.equal(query.type, 'table');
  assert.deepEqual(query.fields, []);
});

test('rejects a query without a type keyword', () => {
  const { query, error } = parseDatabaseQuery('FROM #work');
  assert.equal(query, undefined);
  assert.ok(error);
  assert.match(error, /TABLE、LIST 或 TASK/);
});

test('rejects an empty query', () => {
  const { query, error } = parseDatabaseQuery('   ');
  assert.equal(query, undefined);
  assert.equal(error, '查询为空');
});

test('rejects a field list on LIST', () => {
  const { query, error } = parseDatabaseQuery('LIST title FROM #work');
  assert.equal(query, undefined);
  assert.ok(error);
  assert.match(error, /只有 TABLE 支持字段列表/);
});

test('rejects an unparseable WHERE leftover', () => {
  const { query, error } = parseDatabaseQuery('TABLE status WHERE status = active and more');
  assert.equal(query, undefined);
  assert.ok(error);
  assert.match(error, /无法解析 WHERE/);
});

test('rejects a non-positive LIMIT', () => {
  const { query, error } = parseDatabaseQuery('TABLE LIMIT 0');
  assert.equal(query, undefined);
  assert.ok(error);
  assert.match(error, /LIMIT 需要正整数/);
});

test('parses multiple WHERE conditions joined by AND', () => {
  const { query } = parseDatabaseQuery('TABLE status WHERE status = active AND tags = work');
  assert.ok(query);
  assert.equal(query.where.length, 2);
  assert.deepEqual(query.where[0], { field: 'status', operator: '=', value: 'active' });
  assert.deepEqual(query.where[1], { field: 'tags', operator: '=', value: 'work' });
});

test('parses quoted WHERE values containing spaces', () => {
  const { query } = parseDatabaseQuery('TABLE status WHERE status = "in progress"');
  assert.ok(query);
  assert.deepEqual(query.where, [{ field: 'status', operator: '=', value: 'in progress' }]);
});

// ---- fieldValue / statusOf / dueOf / propertyText ----

test('propertyText renders arrays, nullish and primitives', () => {
  assert.equal(propertyText(['a', 'b']), 'a, b');
  assert.equal(propertyText(null), '');
  assert.equal(propertyText(undefined), '');
  assert.equal(propertyText(42), '42');
});

test('statusOf and dueOf read frontmatter properties', () => {
  const note = makeNote({ properties: { status: 'active', due: '2026-12-31', date: '2026-01-01' } });
  assert.equal(statusOf(note), 'active');
  assert.equal(dueOf(note), '2026-12-31');
  assert.equal(statusOf(makeNote()), '未设置');
  assert.equal(dueOf(makeNote({ properties: { date: '2026-01-01' } })), '2026-01-01');
});

test('fieldValue resolves whitelisted and frontmatter fields', () => {
  const note = makeNote({ path: 'root/a.md', title: 'A', tags: ['x', 'y'], properties: { status: 'active', priority: 'high' } });
  assert.equal(fieldValue(note, 'title'), 'A');
  assert.equal(fieldValue(note, 'status'), 'active');
  assert.equal(fieldValue(note, 'tags'), 'x, y');
  assert.equal(fieldValue(note, 'path'), 'root/a.md');
  assert.equal(fieldValue(note, 'priority'), 'high');
  assert.equal(fieldValue(note, 'missing'), '');
});

// ---- runDatabaseQuery ----

test('runDatabaseQuery filters by tag source', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'A', tags: ['work'] }),
    makeNote({ path: 'b.md', title: 'B', tags: ['personal'] }),
  ];
  const outcome = runDatabaseQuery('TABLE title FROM #work', notes);
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rows[0].note.path, 'a.md');
});

test('runDatabaseQuery filters by folder source', () => {
  const notes = [
    makeNote({ path: 'projects/a.md', title: 'A' }),
    makeNote({ path: 'docs/b.md', title: 'B' }),
  ];
  const outcome = runDatabaseQuery('LIST FROM "projects"', notes);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rows[0].note.path, 'projects/a.md');
});

test('runDatabaseQuery applies WHERE contains on a field', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'Alpha', properties: { status: 'active' } }),
    makeNote({ path: 'b.md', title: 'Beta', properties: { status: 'inactive' } }),
  ];
  const outcome = runDatabaseQuery('TABLE title WHERE title contains alp', notes);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rows[0].note.path, 'a.md');
});

test('runDatabaseQuery tags = matches membership case-insensitively', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'A', tags: ['Work'] }),
    makeNote({ path: 'b.md', title: 'B', tags: ['home'] }),
  ];
  const outcome = runDatabaseQuery('TABLE title WHERE tags = work', notes);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rows[0].note.path, 'a.md');
});

test('runDatabaseQuery tags contains matches tag substrings', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'A', tags: ['work-project'] }),
    makeNote({ path: 'b.md', title: 'B', tags: ['home'] }),
  ];
  const outcome = runDatabaseQuery('TABLE title WHERE tags contains work', notes);
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.rows[0].note.path, 'a.md');
});

test('runDatabaseQuery sorts ascending and limits', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'C', properties: { due: '2026-03-01' } }),
    makeNote({ path: 'b.md', title: 'A', properties: { due: '2026-01-01' } }),
    makeNote({ path: 'c.md', title: 'B', properties: { due: '2026-02-01' } }),
  ];
  const outcome = runDatabaseQuery('TABLE title,due SORT due ASC LIMIT 2', notes);
  assert.equal(outcome.rows.length, 2);
  assert.equal(outcome.rows[0].note.path, 'b.md');
  assert.equal(outcome.rows[1].note.path, 'c.md');
});

test('runDatabaseQuery desc sort reverses order', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'A', properties: { due: '2026-01-01' } }),
    makeNote({ path: 'b.md', title: 'B', properties: { due: '2026-03-01' } }),
  ];
  const outcome = runDatabaseQuery('TABLE title SORT due DESC', notes);
  assert.equal(outcome.rows[0].note.path, 'b.md');
});

test('runDatabaseQuery TABLE without fields uses DEFAULT_QUERY_FIELDS', () => {
  const notes = [makeNote({ path: 'a.md', title: 'A', tags: ['x'], properties: { status: 'active', due: '2026-01-01' } })];
  const outcome = runDatabaseQuery('TABLE', notes);
  assert.deepEqual(outcome.fields, DEFAULT_QUERY_FIELDS);
  assert.deepEqual(Object.keys(outcome.rows[0].values), DEFAULT_QUERY_FIELDS);
});

test('runDatabaseQuery TASK returns task rows with note titles', () => {
  const notes = [
    makeNote({
      path: 'a.md',
      title: 'Note A',
      tags: ['work'],
      tasks: [makeTask({ text: 'do thing', done: false, due: '2026-01-01', tags: ['work'] })],
    }),
    makeNote({ path: 'b.md', title: 'Note B', tags: ['home'], tasks: [] }),
  ];
  const outcome = runDatabaseQuery('TASK FROM #work', notes);
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.tasks.length, 1);
  assert.equal(outcome.tasks[0].task.text, 'do thing');
  assert.equal(outcome.tasks[0].noteTitle, 'Note A');
  assert.equal(outcome.rows.length, 0);
});

test('runDatabaseQuery TASK sorts by due', () => {
  const notes = [
    makeNote({ path: 'a.md', title: 'A', tasks: [makeTask({ text: 'later', due: '2026-05-01' })] }),
    makeNote({ path: 'b.md', title: 'B', tasks: [makeTask({ text: 'sooner', due: '2026-01-01' })] }),
  ];
  const outcome = runDatabaseQuery('TASK SORT due ASC', notes);
  assert.equal(outcome.tasks[0].task.text, 'sooner');
});

test('runDatabaseQuery returns an error outcome for invalid queries', () => {
  const outcome = runDatabaseQuery('NOTAQUERY', [makeNote()]);
  assert.ok(outcome.error);
  assert.equal(outcome.rows.length, 0);
  assert.equal(outcome.tasks.length, 0);
});

test('buildQueryText 默认态生成 TABLE 全字段且判为未激活', () => {
  assert.equal(buildQueryText(EMPTY_QUERY_BUILDER), 'TABLE title, status, tags, due');
  assert.equal(isQueryBuilderActive(EMPTY_QUERY_BUILDER), false);
});

test('buildQueryText 组合范围/筛选/排序/数量并可按语法解析', () => {
  const state = {
    ...EMPTY_QUERY_BUILDER,
    scope: 'tag' as const,
    scopeValue: '项目',
    filterField: 'status',
    filterOperator: '=' as const,
    filterValue: '进行中',
    sortField: 'due',
    sortDirection: 'desc' as const,
    limit: '20',
  };
  const text = buildQueryText(state);
  assert.equal(text, 'TABLE title, status, tags, due FROM #项目 WHERE status = "进行中" SORT due DESC LIMIT 20');
  const parsed = parseDatabaseQuery(text);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.query?.from?.kind, 'tag');
  assert.equal(parsed.query?.where[0]?.field, 'status');
  assert.equal(parsed.query?.sort?.direction, 'desc');
  assert.equal(parsed.query?.limit, 20);
  assert.equal(isQueryBuilderActive(state), true);
});

test('buildQueryText 切换 list/task 视图', () => {
  assert.equal(buildQueryText({ ...EMPTY_QUERY_BUILDER, view: 'list' }), 'LIST');
  assert.equal(buildQueryText({ ...EMPTY_QUERY_BUILDER, view: 'task', sortField: 'due' }), 'TASK SORT due ASC');
});

test('buildQueryText 支持文件夹范围并忽略非法数量', () => {
  const text = buildQueryText({ ...EMPTY_QUERY_BUILDER, scope: 'folder', scopeValue: '日记/2026', limit: 'abc' });
  assert.equal(text, 'TABLE title, status, tags, due FROM "日记/2026"');
});

test('isQueryBuilderActive 忽略未选中的标签、识别视图切换', () => {
  assert.equal(isQueryBuilderActive({ ...EMPTY_QUERY_BUILDER, scope: 'tag' }), false);
  assert.equal(isQueryBuilderActive({ ...EMPTY_QUERY_BUILDER, scope: 'tag', scopeValue: '项目' }), true);
  assert.equal(isQueryBuilderActive({ ...EMPTY_QUERY_BUILDER, view: 'list' }), true);
});