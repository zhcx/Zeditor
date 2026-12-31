import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectDocLines,
  computeLivePreviewBlockOps,
  computeLivePreviewOps,
  isBlockReplaceOp,
  type LiveDecorationOp,
  type LineSlice,
} from '../src/utils/cm6/livePreviewRules.ts';
import { EditorState } from '@codemirror/state';
import {
  computeAllMarkdownFoldRanges,
  computeMarkdownFoldRange,
} from '../src/utils/cm6/cm6Folding.ts';
import { filterSlashCommands, matchSlashCommandTrigger } from '../src/utils/cm6/cm6SlashCommands.ts';
import {
  computeInlineWrapEdit,
  computeSmartUrlPasteEdit,
  computeSmartUrlPasteEditForSelection,
} from '../src/utils/cm6/markdownCommands.ts';
import {
  CM6_BUBBLE_ACTIONS,
  computeLinkWrapEdit,
  shouldShowSelectionBubble,
} from '../src/utils/cm6/selectionBubble.ts';
import { resolveCm6ImageSrc, resolveLocalImagePath } from '../src/utils/cm6/imageResolver.ts';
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
  assert.match(cm6Editor, /WikiEmbedWidget/);
  assert.match(cm6Editor, /CodeFenceHeaderWidget/);
  assert.match(cm6Editor, /TocWidget/);
  assert.match(cm6Editor, /cm6SelectionBubbleField/);
  assert.match(cm6Editor, /showTooltip/);
  assert.match(cm6Editor, /resolveCm6ImageSrc/);
  assert.match(cm6Editor, /writeClipboardText/);
  assert.match(cm6Editor, /foldGutter/);
  assert.match(cm6Editor, /cm6SlashMenuExtension/);
  assert.match(cm6Editor, /cm6ListEnterExtension/);
  assert.doesNotMatch(cm6Editor, /slashCommandCompletions/);
  assert.match(cm6Editor, /computeSmartUrlPasteEdit/);
  assert.match(cm6Editor, /moveLineUp/);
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

test('CM6 folding computes accurate ranges for frontmatter, headings, code fences, and math blocks', () => {
  const doc = [
    '---',
    'title: 折叠测试',
    '---',
    '# 一级章节',
    '第一段',
    '```python',
    '# 这不是标题，只是注释',
    'print(1)',
    '```',
    '## 二级子节',
    '子节正文',
    '',
    '# 下一个一级章节',
    '$$',
    'a+b',
    '$$',
  ].join('\n');
  const lines = toLineSlices(doc);

  // Frontmatter: 第 0 行折叠到第 2 行末尾
  const fmFold = computeMarkdownFoldRange(lines, 0);
  assert.deepEqual(fmFold, { from: lines[0].to, to: lines[2].to });

  // 一级章节: 第 3 行应跨过代码块内 `#` 注释和二级子节，去掉空行后停在第 10 行（子节正文）
  const h1Fold = computeMarkdownFoldRange(lines, 3);
  assert.deepEqual(h1Fold, { from: lines[3].to, to: lines[10].to });

  // 代码块内部 `#` 注释不能折叠
  assert.equal(computeMarkdownFoldRange(lines, 6), null);

  // 代码块开始行可折叠到闭合行，闭合行本身不可折叠
  assert.deepEqual(computeMarkdownFoldRange(lines, 5), { from: lines[5].to, to: lines[8].to });
  assert.equal(computeMarkdownFoldRange(lines, 8), null);

  // 块级公式折叠
  assert.deepEqual(computeMarkdownFoldRange(lines, 13), { from: lines[13].to, to: lines[15].to });
});

test('CM6 slash commands trigger safely and match Chinese and English queries', () => {
  assert.deepEqual(matchSlashCommandTrigger('/'), { query: '', triggerOffsetInLine: 0 });
  assert.deepEqual(matchSlashCommandTrigger('输入 /表格'), { query: '表格', triggerOffsetInLine: 3 });
  // URL 和单词路径绝不误触发
  assert.equal(matchSlashCommandTrigger('https://example.com/path'), null);
  assert.equal(matchSlashCommandTrigger('docs/api'), null);

  const zhTables = filterSlashCommands('表格');
  assert.equal(zhTables.length, 1);
  assert.equal(zhTables[0].id, 'table');

  const dateCmd = filterSlashCommands('date')[0];
  assert.ok(dateCmd);
  const builtDate = dateCmd.build(new Date(2026, 11, 30));
  assert.equal(builtDate.text, '2026-12-30');
});

test('CM6 inline wrap commands and smart URL paste preserve selections accurately', () => {
  // 包裹普通选区
  const wrap = computeInlineWrapEdit('你好 世界', 3, 5, '**');
  assert.equal(wrap.insert, '**世界**');
  assert.equal(wrap.selectionFrom, 5);
  assert.equal(wrap.selectionTo, 7);

  // 再次触发外侧已有 marker 自动解包
  const unwrap = computeInlineWrapEdit('你好 **世界**', 5, 7, '**');
  assert.equal(unwrap.from, 3);
  assert.equal(unwrap.to, 9);
  assert.equal(unwrap.insert, '世界');

  // 智能 URL 粘贴包裹选中文本
  const paste = computeSmartUrlPasteEdit('查看 官方文档 了解详情', 3, 7, 'https://zeditor.dev');
  assert.ok(paste);
  assert.equal(paste.insert, '[官方文档](https://zeditor.dev)');
  // 非 URL 或多行选区不触发
  assert.equal(computeSmartUrlPasteEdit('普通文字', 0, 4, 'not a url'), null);
  assert.equal(computeSmartUrlPasteEdit('第一行\n第二行', 0, 7, 'https://zeditor.dev'), null);
});

test('CM6 Live Preview recognizes standalone Wiki transclusion embeds', () => {
  const doc = '顶部\n![[架构设计#存储引擎|存储章节]]\n底部';
  const lines = toLineSlices(doc);
  const ops = computeLivePreviewOps(lines, [{ from: 0, to: 0 }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  const embedOp = ops.find((op) => op.kind === 'wiki-embed');
  assert.ok(embedOp && isBlockReplaceOp(embedOp));
  assert.equal(embedOp.target, '架构设计');
  assert.equal(embedOp.anchor, '存储引擎');
  assert.equal(embedOp.alias, '存储章节');
});

test('CM6 selectionBubble validates selection eligibility and wraps links accurately', () => {
  assert.ok(CM6_BUBBLE_ACTIONS.length >= 6);
  assert.equal(shouldShowSelectionBubble(0, 4, '核心架构设计', false), true);
  assert.equal(shouldShowSelectionBubble(0, 0, '核心架构设计', false), false);
  assert.equal(shouldShowSelectionBubble(0, 4, '核心架构设计', true), false);
  assert.equal(shouldShowSelectionBubble(0, 7, '第一行\n第二行', false), false);
  assert.equal(shouldShowSelectionBubble(0, 3, '   ', false), false);

  const linkPlan = computeLinkWrapEdit('打开 官网 查看', 3, 5);
  assert.equal(linkPlan.insert, '[官网](https://)');
  assert.equal(linkPlan.insert.slice(linkPlan.selectionFrom - linkPlan.from, linkPlan.selectionTo - linkPlan.from), 'https://');
});

test('CM6 imageResolver resolves relative desktop paths and preserves remote URLs', () => {
  assert.equal(
    resolveLocalImagePath('./assets/demo.png', 'D:\\Notes\\docs\\guide.md'),
    'D:/Notes/docs/assets/demo.png',
  );
  assert.equal(
    resolveLocalImagePath('../images/hero.webp', '/Users/me/vault/notes/a.md'),
    '/Users/me/vault/images/hero.webp',
  );
  assert.equal(resolveLocalImagePath('https://cdn.example.com/a.png', 'D:\\Notes\\a.md'), null);

  const converted = resolveCm6ImageSrc('./pic.png', 'D:\\Vault\\doc.md', (p) => `asset://localhost/${p}`);
  assert.equal(converted, 'asset://localhost/D:/Vault/pic.png');
  assert.equal(
    resolveCm6ImageSrc('https://example.com/pic.png', 'D:\\Vault\\doc.md', (p) => `asset://localhost/${p}`),
    'https://example.com/pic.png',
  );
});

test('CM6 Live Preview emits [TOC] block op and fenced code-header op with copy payload', () => {
  const doc = [
    '[TOC]',
    '# 标题一',
    '```rust',
    'fn main() {}',
    '```',
    '尾部说明',
  ].join('\n');
  const lines = toLineSlices(doc);

  // 光标在最后一行：应同时产出 toc 块与 rust code-header
  const ops = computeLivePreviewOps(lines, [{ from: lines[5].from, to: lines[5].from }], {
    livePreview: true,
    composing: false,
    focusMode: 'off',
  });
  const tocOp = ops.find((op) => op.kind === 'toc');
  const codeHeaderOp = ops.find((op) => op.kind === 'code-header');
  assert.ok(tocOp && isBlockReplaceOp(tocOp));
  assert.ok(codeHeaderOp && !isBlockReplaceOp(codeHeaderOp));
  assert.equal(codeHeaderOp.lang, 'rust');
  assert.equal(codeHeaderOp.code, 'fn main() {}');
});

test('CM6 collectDocLines matches line slices derived from Text for edge documents', () => {
  const docs = ['', 'a', 'a\n', 'a\n\nb', '# 标题\r\n正文\n', '中文段落\n最后一行'];
  for (const doc of docs) {
    const state = EditorState.create({ doc });
    // CodeMirror 默认按 \r\n / \r / \n 切行并规范化行分隔符
    const normalized = doc.replace(/\r\n?/g, '\n');
    assert.deepEqual(collectDocLines(state.doc), toLineSlices(normalized));
  }
});

test('CM6 computeAllMarkdownFoldRanges matches per-line fold computation on tricky documents', () => {
  const docs: string[] = [
    [
      '---',
      'title: demo',
      'tags: [a, b]',
      '---',
      '# 顶层标题',
      '正文',
      '## 二级标题',
      '正文',
      '### 三级标题',
      '内容',
      '',
      '',
      '## 另一个二级',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '结尾',
      '~~~python',
      'print(1)',
      '~~~',
      '$$',
      'E = mc^2',
      '$$',
      '# 文末一级',
      '最后一段',
      '',
    ].join('\n'),
    ['# 无 frontmatter 结尾', '## 子标题', '正文', '---', '分隔线', '---', '# 下一节'].join('\n'),
    ['---', 'unclosed: true', '# 标题在未闭合 frontmatter 中', '正文'].join('\n'),
    ['---', 'title: dots', '...', '# 顶层', '正文'].join('\n'),
    ['```ts', '# 代码块里的标题', '```', '## 标题二', '````js', '```', '````', '## 标题三'].join('\n'),
    ['~~~~', '```', '# 仍在围栏内', '~~~', '~~~~', '# 外部标题', '内容'].join('\n'),
    ['```', '$$', '不是公式', '$$', '```', '$$', 'x = 1', '$$'].join('\n'),
    ['$$', '# 公式块里的井号', '$$', '## 真实标题', '内容'].join('\n'),
    ['$$', '只有开公式', '# 标题', '内容'].join('\n'),
    ['# A', '# B', '内容', '## C', '### D', '', '## E', '内容', '### F', '内容'].join('\n'),
    ['## 无正文标题', '## 紧邻标题', '### 子项', '', '', '## 末尾', ''].join('\n'),
    [
      '---',
      '```',
      'fence inside frontmatter?',
      '```',
      '---',
      '# 标题在含围栏伪影的 frontmatter 后',
      '正文',
      '```',
      'unclosed fence',
      '# 被未闭合围栏吞掉的标题',
    ].join('\n'),
  ];

  // 确定性伪随机模糊测试：验证单趟算法与逐行算法在大量随机组合下行为完全一致
  const fragments = [
    '# 一级', '## 二级', '### 三级', '正文', '', '   ', '---', '...', '$$', '```js', '```', '~~~', '~~~~',
    '# 代码标题', '  ## 带空格标题', '--- ---', '`a`', '| a | b |', '| --- | --- |', '| 1 | 2 |',
    '![[note]]', '[TOC]', '> 引用', '- [ ] 任务', '    # 缩进不识别', '#无空格',
  ];
  let seed = 20261231;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let sample = 0; sample < 200; sample += 1) {
    const count = 6 + Math.floor(rand() * 30);
    const picked: string[] = [];
    for (let i = 0; i < count; i += 1) {
      picked.push(fragments[Math.floor(rand() * fragments.length)]);
    }
    docs.push(picked.join('\n'));
  }

  for (const doc of docs) {
    const lines = toLineSlices(doc);
    const all = computeAllMarkdownFoldRanges(lines);
    assert.equal(all.length, lines.length);
    for (let i = 0; i < lines.length; i += 1) {
      assert.deepEqual(
        all[i],
        computeMarkdownFoldRange(lines, i),
        `fold mismatch for line ${i} in document:\n${doc}`,
      );
    }
  }
});

test('CM6 computeLivePreviewBlockOps matches block ops from the full rules engine', () => {
  const doc = [
    '---',
    'title: blocks',
    '---',
    '# 文档标题',
    '[TOC]',
    '| 列 A | 列 B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '```mermaid',
    'graph TD',
    '  A --> B',
    '```',
    '```ts',
    'const x = 1;',
    '```',
    '$$',
    'a^2 + b^2 = c^2',
    '$$',
    '![[另一篇笔记]]',
    '![[image.png]]',
    '普通段落',
    '[TOC] 这不是独立 TOC 行',
  ].join('\n');
  const lines = toLineSlices(doc);
  const selections = [
    [{ from: 0, to: 0 }],
    [{ from: lines[5].from + 2, to: lines[5].from + 2 }],
    [{ from: lines[10].from + 1, to: lines[10].from + 1 }],
    [{ from: lines[17].from, to: lines[17].from }],
    [{ from: lines[3].from, to: lines[3].from }],
  ];
  for (const selection of selections) {
    for (const composing of [false, true]) {
      for (const livePreview of [true, false]) {
        const full = computeLivePreviewOps(lines, selection, {
          livePreview,
          composing,
          focusMode: 'off',
        }).filter(isBlockReplaceOp);
        const blocks = computeLivePreviewBlockOps(lines, selection, { livePreview, composing });
        assert.deepEqual(blocks as LiveDecorationOp[], full as LiveDecorationOp[]);
      }
    }
  }
});

test('CM6 smart URL paste selection helper matches full-document computation', () => {
  const doc = '前文 选中文字 后文';
  const from = doc.indexOf('选中文字');
  const to = from + '选中文字'.length;
  for (const pasted of ['https://example.com', 'not-a-url', 'https://a.b\nnext']) {
    assert.deepEqual(
      computeSmartUrlPasteEditForSelection('选中文字', from, to, pasted),
      computeSmartUrlPasteEdit(doc, from, to, pasted),
    );
  }
  assert.equal(computeSmartUrlPasteEditForSelection('选中文字', 3, 3, 'https://example.com'), null);
});
