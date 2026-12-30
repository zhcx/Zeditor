/**
 * tableHelpers — GFM Markdown 表格解析、格式化与可视化行列增删改纯函数。
 * 供 CodeMirror 6 Live Preview 表格 Widget 实时渲染与快捷操作使用，不依赖 DOM。
 */

export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface ParsedMarkdownTable {
  header: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

const SEPARATOR_CELL_RE = /^:?-{3,}:?$/;

/** 切分 Markdown 表格行的单元格，正确处理转义竖线 `\|` 与行内代码反引号。 */
export function splitPipeCells(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return [];
  let raw = trimmed;
  if (raw.startsWith('|')) raw = raw.slice(1);
  if (raw.endsWith('|') && !raw.endsWith('\\|')) raw = raw.slice(0, -1);

  const cells: string[] = [];
  let buf = '';
  let inCode = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && raw[i + 1] === '|') {
      buf += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      buf += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

export function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitPipeCells(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => SEPARATOR_CELL_RE.test(cell.replace(/\s+/g, '')));
}

export function parseTableAlignments(line: string): TableAlignment[] {
  return splitPipeCells(line).map((cell) => {
    const clean = cell.replace(/\s+/g, '');
    const left = clean.startsWith(':');
    const right = clean.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

export function parseMarkdownTable(lines: readonly string[]): ParsedMarkdownTable | null {
  if (lines.length < 2) return null;
  if (!isTableSeparatorLine(lines[1])) return null;
  const header = splitPipeCells(lines[0]);
  const alignments = parseTableAlignments(lines[1]);
  if (header.length === 0 || header.length !== alignments.length) return null;

  const colCount = header.length;
  const rows: string[][] = [];
  for (let i = 2; i < lines.length; i += 1) {
    const rawCells = splitPipeCells(lines[i]);
    const normalized = Array.from({ length: colCount }, (_, idx) => rawCells[idx] ?? '');
    rows.push(normalized);
  }
  return { header, alignments, rows };
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function visualWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    width += (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef) ? 2 : 1;
  }
  return width;
}

function padCell(text: string, targetWidth: number, align: TableAlignment): string {
  const diff = Math.max(0, targetWidth - visualWidth(text));
  if (align === 'right') return `${' '.repeat(diff)}${text}`;
  if (align === 'center') {
    const left = Math.floor(diff / 2);
    return `${' '.repeat(left)}${text}${' '.repeat(diff - left)}`;
  }
  return `${text}${' '.repeat(diff)}`;
}

export function formatMarkdownTable(table: ParsedMarkdownTable): string {
  const colCount = table.header.length;
  const escapedHeader = table.header.map(escapeCell);
  const escapedRows = table.rows.map((row) =>
    Array.from({ length: colCount }, (_, idx) => escapeCell(row[idx] ?? '')),
  );
  const widths = Array.from({ length: colCount }, (_, col) => {
    let w = Math.max(3, visualWidth(escapedHeader[col] ?? ''));
    for (const row of escapedRows) {
      w = Math.max(w, visualWidth(row[col] ?? ''));
    }
    return w;
  });

  const headerLine = `| ${escapedHeader.map((cell, col) => padCell(cell, widths[col], table.alignments[col])).join(' | ')} |`;
  const sepLine = `| ${widths.map((w, col) => {
    const align = table.alignments[col];
    const dashes = '-'.repeat(Math.max(3, w));
    if (align === 'center') return `:${'-'.repeat(Math.max(1, w - 2))}:`;
    if (align === 'right') return `${'-'.repeat(Math.max(2, w - 1))}:`;
    if (align === 'left') return `:${'-'.repeat(Math.max(2, w - 1))}`;
    return dashes;
  }).join(' | ')} |`;
  const bodyLines = escapedRows.map(
    (row) => `| ${row.map((cell, col) => padCell(cell, widths[col], table.alignments[col])).join(' | ')} |`,
  );

  return [headerLine, sepLine, ...bodyLines].join('\n');
}

export function appendTableRow(table: ParsedMarkdownTable): ParsedMarkdownTable {
  return {
    ...table,
    rows: [...table.rows, Array.from({ length: table.header.length }, () => '')],
  };
}

export function appendTableColumn(table: ParsedMarkdownTable, headerLabel = '新列'): ParsedMarkdownTable {
  return {
    header: [...table.header, headerLabel],
    alignments: [...table.alignments, null],
    rows: table.rows.map((row) => [...row, '']),
  };
}

export function updateTableCell(
  table: ParsedMarkdownTable,
  rowIndex: number,
  colIndex: number,
  value: string,
): ParsedMarkdownTable {
  if (colIndex < 0 || colIndex >= table.header.length) return table;
  if (rowIndex === -1) {
    const nextHeader = [...table.header];
    nextHeader[colIndex] = value;
    return { ...table, header: nextHeader };
  }
  if (rowIndex < 0 || rowIndex >= table.rows.length) return table;
  const nextRows = table.rows.map((row, r) => {
    if (r !== rowIndex) return row;
    const copy = [...row];
    copy[colIndex] = value;
    return copy;
  });
  return { ...table, rows: nextRows };
}
