import type { NoteMetadata, NoteTask } from './metadataIndex.ts';

export type QueryType = 'table' | 'list' | 'task';
export type QueryOperator = '=' | '!=' | 'contains';

export interface QueryCondition {
  field: string;
  operator: QueryOperator;
  value: string;
}

export interface QueryFrom {
  kind: 'tag' | 'folder';
  value: string;
}

export interface DatabaseQuery {
  type: QueryType;
  fields: string[];
  from?: QueryFrom;
  where: QueryCondition[];
  sort?: { field: string; direction: 'asc' | 'desc' };
  limit?: number;
}

export interface QueryRow {
  note: NoteMetadata;
  values: Record<string, string>;
}

export interface TaskRow {
  task: NoteTask;
  noteTitle: string;
}

export interface QueryOutcome {
  query?: DatabaseQuery;
  /** Resolved display fields for table/list views; empty for task views. */
  fields: string[];
  rows: QueryRow[];
  tasks: TaskRow[];
  error?: string;
}

export const DEFAULT_QUERY_FIELDS = ['title', 'status', 'tags', 'due'];

/** 可视化查询构建器的状态（供不熟悉语法的用户使用，最终拼成一条查询语句）。 */
export interface QueryBuilderState {
  view: QueryType;
  scope: 'all' | 'tag' | 'folder';
  scopeValue: string;
  filterField: string;
  filterOperator: QueryOperator;
  filterValue: string;
  sortField: string;
  sortDirection: 'asc' | 'desc';
  limit: string;
}

/** 构建器默认态：不产生任何查询（展示默认浏览视图）。 */
export const EMPTY_QUERY_BUILDER: QueryBuilderState = {
  view: 'table',
  scope: 'all',
  scopeValue: '',
  filterField: '',
  filterOperator: '=',
  filterValue: '',
  sortField: '',
  sortDirection: 'asc',
  limit: '',
};

/** 把可视化查询构建器状态拼成一条数据库查询语句。 */
export function buildQueryText(state: QueryBuilderState): string {
  const parts: string[] = [state.view.toUpperCase()];
  if (state.view === 'table') parts.push(DEFAULT_QUERY_FIELDS.join(', '));
  const scopeValue = state.scopeValue.trim();
  if (state.scope === 'tag' && scopeValue) parts.push(`FROM #${scopeValue}`);
  else if (state.scope === 'folder' && scopeValue) parts.push(`FROM "${scopeValue}"`);
  const filterValue = state.filterValue.trim();
  if (state.filterField && filterValue) parts.push(`WHERE ${state.filterField} ${state.filterOperator} "${filterValue}"`);
  if (state.sortField) parts.push(`SORT ${state.sortField} ${state.sortDirection.toUpperCase()}`);
  const limit = Number(state.limit);
  if (state.limit.trim() && Number.isInteger(limit) && limit > 0) parts.push(`LIMIT ${limit}`);
  return parts.join(' ');
}

/** 构建器是否设置了任何非默认条件；为 false 时展示默认浏览视图。 */
export function isQueryBuilderActive(state: QueryBuilderState): boolean {
  const scopeReady = state.scope === 'all' || state.scopeValue.trim().length > 0;
  return (
    state.view !== 'table' ||
    (state.scope !== 'all' && scopeReady) ||
    state.filterField.trim().length > 0 ||
    state.sortField.trim().length > 0 ||
    state.limit.trim().length > 0
  );
}

/** Mirror of knowledgeModel.propertyText, kept local so this module stays pure and Node-testable. */
export function propertyText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(item => String(item)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Mirror of knowledgeModel.noteStatus. */
export function statusOf(note: NoteMetadata): string {
  return propertyText(note.properties.status) || '未设置';
}

/** Mirror of knowledgeModel.noteDue. */
export function dueOf(note: NoteMetadata): string {
  return propertyText(note.properties.due ?? note.properties.date);
}

/** Resolve a whitelisted field (built-in or any frontmatter property) to its display string. */
export function fieldValue(note: NoteMetadata, field: string): string {
  switch (field) {
    case 'title': return note.title;
    case 'status': return statusOf(note);
    case 'tags': return note.tags.join(', ');
    case 'due': return dueOf(note);
    case 'date': return propertyText(note.properties.date);
    case 'path': return note.path;
    default: return propertyText(note.properties[field]);
  }
}

function resolveFields(query: DatabaseQuery): string[] {
  if (query.type === 'table') return query.fields.length ? query.fields : DEFAULT_QUERY_FIELDS;
  if (query.type === 'list') return ['title'];
  return [];
}

const FIELD_TOKEN = '[A-Za-z_][\\w.-]*';

function parseFrom(text: string): { from?: QueryFrom; error?: string } {
  const value = text.trim();
  if (!value) return { error: 'FROM 需要 #标签 或 "文件夹"' };
  if (value.startsWith('#')) {
    const tag = value.slice(1).trim();
    return tag ? { from: { kind: 'tag', value: tag } } : { error: 'FROM #标签 需要标签名' };
  }
  const quoted = /^"([^"]+)"$/.exec(value) || /^'([^']+)'$/.exec(value);
  const folder = (quoted ? quoted[1] : value).trim();
  return folder ? { from: { kind: 'folder', value: folder } } : { error: 'FROM 需要 #标签 或 "文件夹"' };
}

function unquote(raw: string): string {
  if (raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))) {
    return raw.slice(1, -1);
  }
  return raw;
}

function stripQuotes(text: string): string {
  return text.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
}

function parseWhere(text: string): { conditions: QueryCondition[]; error?: string } {
  const value = text.trim();
  if (!value) return { conditions: [], error: 'WHERE 需要至少一个条件' };
  const pattern = new RegExp(`(${FIELD_TOKEN})\\s*(!=|contains|=)\\s+("[^"]*"|'[^']*'|\\S+)`, 'gi');
  const conditions: QueryCondition[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    const field = match[1];
    const operator = match[2];
    const rawValue = match[3];
    if (!field || !operator || !rawValue) continue;
    conditions.push({ field, operator: operator.toLowerCase() as QueryOperator, value: unquote(rawValue) });
  }
  if (!conditions.length) return { conditions: [], error: `无法解析 WHERE 条件：${value}` };
  const leftover = stripQuotes(value)
    .replace(new RegExp(`(${FIELD_TOKEN})\\s*(!=|contains|=)\\s+("[^"]*"|'[^']*'|\\S+)`, 'gi'), '')
    .replace(/\bAND\b/gi, '')
    .trim();
  if (leftover) return { conditions: [], error: `无法解析 WHERE 条件：${leftover}` };
  return { conditions };
}

function parseSort(text: string): { sort?: { field: string; direction: 'asc' | 'desc' }; error?: string } {
  const value = text.trim();
  if (!value) return { error: 'SORT 需要字段名' };
  const match = new RegExp(`^(${FIELD_TOKEN})\\s*(ASC|DESC)?$`, 'i').exec(value);
  const field = match?.[1];
  if (!field) return { error: `无法解析 SORT：${value}` };
  const directionText = match?.[2];
  return { sort: { field, direction: directionText ? (directionText.toLowerCase() as 'asc' | 'desc') : 'asc' } };
}

export function parseDatabaseQuery(input: string): { query?: DatabaseQuery; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) return { error: '查询为空' };
  const typeMatch = /^(TABLE|LIST|TASK)\b/i.exec(trimmed);
  const typeWord = typeMatch?.[1];
  if (!typeWord) return { error: '查询必须以 TABLE、LIST 或 TASK 开头' };
  const type = typeWord.toLowerCase() as QueryType;
  const rest = trimmed.slice(typeMatch[0].length);

  const marks: Array<{ keyword: string; start: number; end: number }> = [];
  const keywordPattern = /\b(FROM|WHERE|SORT|LIMIT)\b/gi;
  for (const match of rest.matchAll(keywordPattern)) {
    const keyword = match[1] ?? '';
    const start = match.index ?? 0;
    marks.push({ keyword: keyword.toUpperCase(), start, end: start + match[0].length });
  }
  marks.sort((a, b) => a.start - b.start);

  const sectionText = (index: number): string => {
    const mark = marks[index];
    const next = marks[index + 1];
    return rest.slice(mark.end, next ? next.start : rest.length).trim();
  };

  const query: DatabaseQuery = { type, fields: [], where: [] };

  const firstMarkStart = marks.length ? marks[0].start : rest.length;
  const fieldListText = rest.slice(0, firstMarkStart).trim();
  if (type === 'table' && fieldListText) {
    query.fields = fieldListText.split(',').map(item => item.trim()).filter(Boolean);
  } else if (fieldListText) {
    return { error: '只有 TABLE 支持字段列表' };
  }

  for (let index = 0; index < marks.length; index += 1) {
    const keyword = marks[index].keyword;
    const text = sectionText(index);
    if (keyword === 'FROM') {
      const parsed = parseFrom(text);
      if (parsed.error) return { error: parsed.error };
      query.from = parsed.from;
    } else if (keyword === 'WHERE') {
      const parsed = parseWhere(text);
      if (parsed.error) return { error: parsed.error };
      query.where = parsed.conditions;
    } else if (keyword === 'SORT') {
      const parsed = parseSort(text);
      if (parsed.error) return { error: parsed.error };
      query.sort = parsed.sort;
    } else if (keyword === 'LIMIT') {
      const limit = Number(text);
      if (!Number.isInteger(limit) || limit <= 0) return { error: `LIMIT 需要正整数：${text}` };
      query.limit = limit;
    }
  }

  return { query };
}

function matchesCondition(note: NoteMetadata, condition: QueryCondition): boolean {
  const { field, operator } = condition;
  const value = condition.value.toLowerCase();
  if (field === 'tags') {
    if (operator === '=') return note.tags.some(tag => tag.toLowerCase() === value);
    if (operator === '!=') return !note.tags.some(tag => tag.toLowerCase() === value);
    return note.tags.some(tag => tag.toLowerCase().includes(value));
  }
  const actual = fieldValue(note, field).toLowerCase();
  if (operator === '=') return actual === value;
  if (operator === '!=') return actual !== value;
  return actual.includes(value);
}

function taskSortValue(task: NoteTask, field: string): string {
  switch (field) {
    case 'due': return task.due ?? '';
    case 'done': return task.done ? '1' : '0';
    case 'text': return task.text;
    case 'tags': return task.tags.join(', ');
    default: return '';
  }
}

function compareValues(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

export function runDatabaseQuery(input: string, notes: readonly NoteMetadata[]): QueryOutcome {
  const parsed = parseDatabaseQuery(input);
  if (parsed.error || !parsed.query) return { fields: [], rows: [], tasks: [], error: parsed.error ?? '查询解析失败' };
  const query = parsed.query;

  let matched = notes.slice();
  if (query.from) {
    if (query.from.kind === 'tag') {
      const tag = query.from.value.toLowerCase();
      matched = matched.filter(note => note.tags.some(item => item.toLowerCase() === tag));
    } else {
      const prefix = query.from.value.replace(/\\/g, '/').toLowerCase();
      matched = matched.filter(note => note.path.replace(/\\/g, '/').toLowerCase().includes(prefix));
    }
  }
  for (const condition of query.where) matched = matched.filter(note => matchesCondition(note, condition));

  if (query.type === 'task') {
    let tasks: TaskRow[] = matched.flatMap(note => note.tasks.map(task => ({ task, noteTitle: note.title })));
    if (query.sort) {
      const { field, direction } = query.sort;
      tasks = tasks
        .slice()
        .sort((a, b) => {
          const cmp = compareValues(taskSortValue(a.task, field), taskSortValue(b.task, field));
          return direction === 'desc' ? -cmp : cmp;
        });
    }
    if (query.limit !== undefined) tasks = tasks.slice(0, query.limit);
    return { query, fields: [], rows: [], tasks };
  }

  if (query.sort) {
    const { field, direction } = query.sort;
    matched = matched
      .slice()
      .sort((a, b) => {
        const cmp = compareValues(fieldValue(a, field), fieldValue(b, field));
        return direction === 'desc' ? -cmp : cmp;
      });
  }
  if (query.limit !== undefined) matched = matched.slice(0, query.limit);

  const fields = resolveFields(query);
  const rows = matched.map(note => ({
    note,
    values: Object.fromEntries(fields.map(field => [field, fieldValue(note, field)])),
  }));
  return { query, fields, rows, tasks: [] };
}