import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeLivePreviewOps, isBlockReplaceOp, type LineSlice } from '../src/utils/cm6/livePreviewRules.ts';
import {
  appendTableColumn,
  appendTableRow,
  formatMarkdownTable,
  parseMarkdownTable,
  splitPipeCells,
  updateTableCell,
} from '../src/utils/cm6/tableHelpers.ts';

function toLineSlices(doc: string): LineSlice[] {
  const rawLines = doc.split('\n');
  const slices: LineSlice[] = [];
  let offset = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const text = rawLines[i];
    slices.push({
      number: i + 1,
      from: offset,
      to: offset + text.length,
      text,
    });
    offset += text.length + 1;
  }
  return slices;
}

test('CM6 Live Preview hides markers off-cursor and reveals raw Markdown when cursor touches the line', () => {
  const doc = '# 标题一\n正文包含 **粗体**、==高亮==、[[架构设计|设计稿]] 与 $a^2+b^2=c^2$。';
  const lines = toLineSlices(doc);

  // 光标在第 2 行末尾：第 1 行 `# ` 应隐藏并应用 cm-live-h1
  const opsOnLine2 = computeLivePreviewOps(lines, [{ from: lines[1].to, to: lines[1].to }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  assert.ok(opsOnLine2.some((op) => op.kind === 'line' && op.from === 0 && op.className.includes('cm-live-h1')));
  assert.ok(opsOnLine2.some((op) => op.kind === 'hide' && op.from === 0 && op.to === 2));

  // 光标移回第 1 行：第 1 行 `# ` 必须显露，同时第 2 行行内语法全部渲染
  const opsOnLine1 = computeLivePreviewOps(lines, [{ from: 1, to: 1 }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  assert.ok(!opsOnLine1.some((op) => op.kind === 'hide' && op.from === 0 && op.to === 2));
  assert.ok(opsOnLine1.some((op) => op.kind === 'mark' && op.className === 'cm-live-strong'));
  assert.ok(opsOnLine1.some((op) => op.kind === 'mark' && op.className === 'cm-live-mark'));
  assert.ok(opsOnLine1.some((op) => op.kind === 'mark' && op.className === 'cm-live-wikilink' && op.attrs?.['data-wiki-target'] === '架构设计'));
  assert.ok(opsOnLine1.some((op) => op.kind === 'inline-math' && op.latex === 'a^2+b^2=c^2'));
});

test('CM6 Live Preview protects CJK IME composition by never hiding markers while composing', () => {
  const doc = '# 正在输入\n- [ ] 待办 **加粗**';
  const lines = toLineSlices(doc);

  const ops = computeLivePreviewOps(lines, [{ from: 0, to: 0 }], {
    livePreview: true,
    composing: true,
    focusMode: 'off',
  });
  assert.equal(ops.filter((op) => op.kind === 'hide').length, 0);
  assert.equal(ops.filter((op) => op.kind === 'checkbox').length, 0);
  assert.equal(ops.filter((op) => op.kind === 'inline-math').length, 0);
});

test('CM6 Live Preview handles Callouts, Tasks, HR, Block Math, Frontmatter and skips fenced code', () => {
  const doc = [
    '---',
    'title: 架构备忘',
    '---',
    '> [!WARNING] 注意性能',
    '- [x] 已完成任务',
    '---',
    '$$',
    '\\int_0^1 x^2 dx',
    '$$',
    '```ts',
    'const x = "**not bold**";',
    '```',
  ].join('\n');
  const lines = toLineSlices(doc);

  // 光标放在代码块内，避免影响其他块渲染
  const codeLine = lines[10];
  const ops = computeLivePreviewOps(lines, [{ from: codeLine.from, to: codeLine.from }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });

  assert.ok(ops.some((op) => op.kind === 'line' && op.from === lines[0].from && op.className === 'cm-live-frontmatter'));
  assert.ok(ops.some((op) => op.kind === 'line' && op.from === lines[3].from && op.className.includes('cm-live-callout-warning')));
  assert.ok(ops.some((op) => op.kind === 'callout-badge' && op.calloutType === 'warning'));
  assert.ok(ops.some((op) => op.kind === 'checkbox' && op.checked === true && op.from === lines[4].from && op.bracketPos === lines[4].from + 2));
  assert.ok(ops.some((op) => op.kind === 'hr' && op.from === lines[5].from));
  assert.ok(ops.some((op) => op.kind === 'block-math' && op.latex === '\\int_0^1 x^2 dx'));
  // 代码块内的 **not bold** 绝不应生成 strong mark
  assert.ok(!ops.some((op) => op.kind === 'mark' && op.from >= codeLine.from && op.to <= codeLine.to));
});

test('CM6 Source mode disables syntax hiding while preserving Focus Mode dimming', () => {
  const doc = '第一段内容。\n\n第二段 **保留源码**。';
  const lines = toLineSlices(doc);

  const ops = computeLivePreviewOps(lines, [{ from: lines[0].from, to: lines[0].from }], {
    livePreview: false,
    composing: false,
    focusMode: 'paragraph',
    fullText: doc,
  });

  assert.equal(ops.filter((op) => op.kind === 'hide').length, 0);
  assert.ok(ops.some((op) => op.kind === 'line' && op.from === lines[2].from && op.className === 'cm-live-dimmed'));
  assert.ok(!ops.some((op) => op.kind === 'line' && op.from === lines[0].from && op.className === 'cm-live-dimmed'));
});

test('M2 Cm6LiveEditor is lazily wired behind experimental_cm6_live opt-in toggle', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const appTsx = read('src/App.tsx');
  assert.match(appTsx, /lazy\(\(\)\s*=>\s*import\('\.\/components\/Editor\/Cm6LiveEditor'\)/);
  assert.match(appTsx, /experimental_cm6_live/);

  const settingsTsx = read('src/components/Settings/SettingsPanel.tsx');
  assert.match(settingsTsx, /experimental_cm6_live/);
  assert.match(settingsTsx, /CodeMirror 6/);

  const cm6Editor = read('src/components/Editor/Cm6LiveEditor.tsx');
  assert.match(cm6Editor, /new Compartment\(\)/);
  assert.match(cm6Editor, /StateField\.define/);
  assert.match(cm6Editor, /TableWidget/);
  assert.match(cm6Editor, /MermaidWidget/);
  assert.match(cm6Editor, /ImageWidget/);
  assert.match(cm6Editor, /sanitizeRenderedHtml/);
  assert.match(cm6Editor, /createCm6EditorController/);
  assert.match(cm6Editor, /createCm6VimExtension/);
  assert.match(cm6Editor, /view\.composing/);
});

test('CM6 tableHelpers parses, formats, and mutates GFM pipe tables cleanly', () => {
  assert.deepEqual(splitPipeCells('| `a|b` | c\\|d | 数值 |'), ['`a|b`', 'c|d', '数值']);

  const parsed = parseMarkdownTable([
    '| 指标 | 现状 | 目标 |',
    '| :--- | :---: | ---: |',
    '| 内存 | 280MB | 100MB |',
  ]);
  assert.ok(parsed);
  assert.deepEqual(parsed.alignments, ['left', 'center', 'right']);
  assert.equal(parsed.rows.length, 1);

  const withRow = appendTableRow(parsed);
  assert.equal(withRow.rows.length, 2);
  const edited = updateTableCell(withRow, 1, 0, '速度');
  assert.equal(edited.rows[1][0], '速度');
  const withCol = appendTableColumn(edited, '备注');
  assert.equal(withCol.header.length, 4);
  assert.equal(withCol.rows[0].length, 4);

  const formatted = formatMarkdownTable(withCol);
  const reparsed = parseMarkdownTable(formatted.split('\n'));
  assert.ok(reparsed);
  assert.deepEqual(reparsed.header, ['指标', '现状', '目标', '备注']);
  assert.deepEqual(reparsed.alignments, ['left', 'center', 'right', null]);
});

test('CM6 Live Preview emits block ops for GFM tables, Mermaid diagrams, and safe images', () => {
  const doc = [
    '说明文字',
    '| 引擎 | 延迟 |',
    '| --- | ---: |',
    '| SQLite | 3ms |',
    '',
    '```mermaid',
    'flowchart LR',
    '  A --> B',
    '```',
    '![示意图](https://example.com/demo.png)',
    '![恶意](javascript:alert(1))',
  ].join('\n');
  const lines = toLineSlices(doc);

  // 光标停在首行：表格、Mermaid 与合法图片应全部产出 Live Preview op，恶意协议图片被拒绝
  const ops = computeLivePreviewOps(lines, [{ from: 0, to: 0 }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  const tableOp = ops.find((op) => op.kind === 'table');
  const mermaidOp = ops.find((op) => op.kind === 'mermaid');
  const imageOps = ops.filter((op) => op.kind === 'image');

  assert.ok(tableOp && isBlockReplaceOp(tableOp));
  assert.equal(tableOp.table.header[0], '引擎');
  assert.equal(tableOp.table.rows[0][1], '3ms');
  assert.ok(mermaidOp && isBlockReplaceOp(mermaidOp));
  assert.match(mermaidOp.code, /A --> B/);
  assert.equal(imageOps.length, 1);
  assert.equal(imageOps[0].src, 'https://example.com/demo.png');

  // 光标移入表格第 2 行：表格立即退回源码并打上 cm-live-table-source
  const opsInsideTable = computeLivePreviewOps(lines, [{ from: lines[2].from, to: lines[2].from }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  assert.equal(opsInsideTable.filter((op) => op.kind === 'table').length, 0);
  assert.ok(opsInsideTable.some((op) => op.kind === 'line' && op.className === 'cm-live-table-source'));
});
