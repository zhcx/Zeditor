/**
 * livePreviewRules — CodeMirror 6 统一实时预览（Live Preview）纯规则引擎。
 *
 * 设计原则（遵循 ADR-02 §2.5）：
 * 1. 仅在可视视口行范围内运行，单帧计算 < 1ms，万行文档保持 60fps。
 * 2. CJK IME 绝对安全：只要光标/选区触及该行，或编辑器处于 IME 组合态（composing），
 *    立即保留原始 Markdown 标记不隐藏、不替换，绝不打断输入法组合串。
 * 3. 支持行内样式、标题、引用/Callout、任务复选框、分割线、图片、行内/块级 KaTeX、
 *    GFM 表格与 Mermaid 围栏块的统一规则计算；纯函数实现，不依赖 DOM。
 */
import { findFocusRange, type FocusMode } from '../focusMode.ts';
import type { Text } from '@codemirror/state';
import {
  isTableSeparatorLine,
  parseMarkdownTable,
  type ParsedMarkdownTable,
} from './tableHelpers.ts';

export interface TextRange {
  from: number;
  to: number;
}

export interface LineSlice {
  /** 1-indexed 行号 */
  number: number;
  /** 行首文档偏移 */
  from: number;
  /** 行尾文档偏移（不含换行符） */
  to: number;
  /** 行文本 */
  text: string;
}

export type LiveDecorationOp =
  | { kind: 'line'; from: number; className: string }
  | { kind: 'hide'; from: number; to: number }
  | { kind: 'mark'; from: number; to: number; className: string; attrs?: Record<string, string> }
  | { kind: 'callout-badge'; from: number; to: number; calloutType: string }
  | { kind: 'checkbox'; from: number; to: number; bracketPos: number; checked: boolean }
  | { kind: 'hr'; from: number; to: number }
  | { kind: 'inline-math'; from: number; to: number; latex: string }
  | { kind: 'image'; from: number; to: number; alt: string; src: string }
  | { kind: 'code-header'; from: number; to: number; lang: string; code: string }
  | { kind: 'block-math'; from: number; to: number; latex: string }
  | { kind: 'mermaid'; from: number; to: number; code: string }
  | { kind: 'table'; from: number; to: number; table: ParsedMarkdownTable }
  | { kind: 'wiki-embed'; from: number; to: number; target: string; anchor: string | null; alias: string }
  | { kind: 'toc'; from: number; to: number };

export interface LivePreviewOptions {
  /** 是否开启实时预览（false 时退化为纯源码高亮，仅保留聚焦模式淡化） */
  livePreview: boolean;
  /** 当前是否处于输入法组合态（IME composing） */
  composing: boolean;
  /** 聚焦模式：off / paragraph / sentence */
  focusMode: FocusMode;
  /** 文档全文（仅在 focusMode !== 'off' 时用于计算段落/句子范围） */
  fullText?: string;
}

const CALLOUT_HEADER_RE = /^(\s*>\s*)(\[!([A-Za-z0-9_-]+)\][+-]?)(?:\s+(.*))?$/;
const TASK_LIST_RE = /^(\s*)((?:[-*+]|\d+\.)\s+)\[([ xX])\](\s+)(.*)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const HEADING_RE = /^(#{1,6})([ \t]+)(.+?)(?:[ \t]+#+)?\s*$/;
const BLOCKQUOTE_RE = /^(\s*>\s?)/;
const CODE_FENCE_RE = /^\s*(```|~~~)(.*)$/;
const WIKI_EMBED_LINE_RE = /^\s*!\[\[([^\]\r\n]+)\]\]\s*$/;
const TOC_LINE_RE = /^\s*(?:\[TOC\]|\[\[_TOC_\]\])\s*$/i;

function rangeOverlaps(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

function isLineActive(line: LineSlice, selections: readonly TextRange[]): boolean {
  for (const sel of selections) {
    if (rangeOverlaps(line.from, line.to, sel.from, sel.to)) {
      return true;
    }
  }
  return false;
}

function isSpanActive(from: number, to: number, selections: readonly TextRange[], composing: boolean): boolean {
  if (composing) return true;
  for (const sel of selections) {
    if (rangeOverlaps(from, to, sel.from, sel.to)) {
      return true;
    }
  }
  return false;
}

function isSafePreviewImageSrc(src: string): boolean {
  const clean = src.trim();
  if (!clean) return false;
  if (/^(?:javascript|vbscript|file):/i.test(clean)) return false;
  return /^(?:https?:\/\/|data:image\/|asset:\/\/|\/|\.\.?\/|[^:\s]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)(?:[?#].*)?$)/i.test(clean);
}

/** 扫描行内 Markdown 语法（粗体、斜体、删除线、高亮、行内代码、图片、链接、Wiki 链接、行内公式）。 */
function collectInlineOps(
  line: LineSlice,
  startOffsetInLine: number,
  selections: readonly TextRange[],
  composing: boolean,
  out: LiveDecorationOp[],
): void {
  const text = line.text;
  const len = text.length;
  let i = startOffsetInLine;

  while (i < len) {
    const ch = text[i];

    // 1. 行内代码 `code`（内部不做其他行内解析）
    if (ch === '`') {
      let tickLen = 1;
      while (i + tickLen < len && text[i + tickLen] === '`') tickLen += 1;
      const closeIdx = text.indexOf('`'.repeat(tickLen), i + tickLen);
      if (closeIdx > i + tickLen) {
        const from = line.from + i;
        const to = line.from + closeIdx + tickLen;
        if (!isSpanActive(from, to, selections, composing)) {
          out.push({ kind: 'hide', from, to: from + tickLen });
          out.push({ kind: 'mark', from: from + tickLen, to: line.from + closeIdx, className: 'cm-live-code' });
          out.push({ kind: 'hide', from: line.from + closeIdx, to });
        }
        i = closeIdx + tickLen;
        continue;
      }
    }

    // 2. 行内公式 $expr$（排除 $$ 块级公式与 \$ 转义）
    if (ch === '$' && text[i + 1] !== '$' && (i === 0 || text[i - 1] !== '\\')) {
      let closeIdx = -1;
      for (let j = i + 1; j < len; j += 1) {
        if (text[j] === '$' && text[j - 1] !== '\\' && text[j + 1] !== '$') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        const latex = text.slice(i + 1, closeIdx).trim();
        if (latex.length > 0) {
          const from = line.from + i;
          const to = line.from + closeIdx + 1;
          if (!isSpanActive(from, to, selections, composing)) {
            out.push({ kind: 'inline-math', from, to, latex });
          }
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 3. 图片 ![alt](src)
    if (ch === '!' && text[i + 1] === '[' && text[i + 2] !== '[') {
      const closeBracket = text.indexOf(']', i + 2);
      if (closeBracket >= i + 2 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const alt = text.slice(i + 2, closeBracket).trim();
          const rawTarget = text.slice(closeBracket + 2, closeParen).trim();
          // 剥离可选标题 `"title"`
          const src = rawTarget.replace(/\s+["'][^"']*["']\s*$/, '').replace(/^<|>$/g, '').trim();
          const from = line.from + i;
          const to = line.from + closeParen + 1;
          if (isSafePreviewImageSrc(src) && !isSpanActive(from, to, selections, composing)) {
            out.push({ kind: 'image', from, to, alt, src });
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 4. Wiki 链接 [[target]] 或 [[target|alias]]（跳过 ![[embed]] 嵌入）
    if (ch === '[' && text[i + 1] === '[' && (i === 0 || text[i - 1] !== '!')) {
      const closeIdx = text.indexOf(']]', i + 2);
      if (closeIdx > i + 2) {
        const inner = text.slice(i + 2, closeIdx);
        const from = line.from + i;
        const to = line.from + closeIdx + 2;
        if (!isSpanActive(from, to, selections, composing)) {
          const pipeIdx = inner.indexOf('|');
          const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
          const visibleStart = pipeIdx >= 0 ? from + 2 + pipeIdx + 1 : from + 2;
          const visibleEnd = line.from + closeIdx;
          if (visibleStart < visibleEnd && target) {
            out.push({ kind: 'hide', from, to: visibleStart });
            out.push({
              kind: 'mark',
              from: visibleStart,
              to: visibleEnd,
              className: 'cm-live-wikilink',
              attrs: { 'data-wiki-target': target },
            });
            out.push({ kind: 'hide', from: visibleEnd, to });
          }
        }
        i = closeIdx + 2;
        continue;
      }
    }

    // 5. 标准链接 [label](url)
    if (ch === '[' && text[i + 1] !== '[' && (i === 0 || text[i - 1] !== '!')) {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const href = text.slice(closeBracket + 2, closeParen).trim();
          const from = line.from + i;
          const to = line.from + closeParen + 1;
          if (href && !isSpanActive(from, to, selections, composing)) {
            out.push({ kind: 'hide', from, to: from + 1 });
            out.push({
              kind: 'mark',
              from: from + 1,
              to: line.from + closeBracket,
              className: 'cm-live-link',
              attrs: { 'data-href': href },
            });
            out.push({ kind: 'hide', from: line.from + closeBracket, to });
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 6. 双字符包裹：**bold** / ~~strike~~ / ==highlight==
    if (
      (ch === '*' && text[i + 1] === '*')
      || (ch === '~' && text[i + 1] === '~')
      || (ch === '=' && text[i + 1] === '=')
    ) {
      const marker = ch + ch;
      const closeIdx = text.indexOf(marker, i + 2);
      if (closeIdx > i + 2 && text[i + 2] !== ' ') {
        const from = line.from + i;
        const to = line.from + closeIdx + 2;
        const className = ch === '*'
          ? 'cm-live-strong'
          : ch === '~'
            ? 'cm-live-strike'
            : 'cm-live-mark';
        if (!isSpanActive(from, to, selections, composing)) {
          out.push({ kind: 'hide', from, to: from + 2 });
          out.push({ kind: 'mark', from: from + 2, to: line.from + closeIdx, className });
          out.push({ kind: 'hide', from: line.from + closeIdx, to });
        }
        i = closeIdx + 2;
        continue;
      }
    }

    // 7. 单星号斜体 *italic*（不匹配列表项 `* `）
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ' && text[i + 1] !== undefined) {
      const closeIdx = text.indexOf('*', i + 1);
      if (closeIdx > i + 1 && text[closeIdx - 1] !== ' ') {
        const from = line.from + i;
        const to = line.from + closeIdx + 1;
        if (!isSpanActive(from, to, selections, composing)) {
          out.push({ kind: 'hide', from, to: from + 1 });
          out.push({ kind: 'mark', from: from + 1, to: line.from + closeIdx, className: 'cm-live-em' });
          out.push({ kind: 'hide', from: line.from + closeIdx, to });
        }
        i = closeIdx + 1;
        continue;
      }
    }

    i += 1;
  }
}

/** 判断某条装饰操作是否为跨行块级替换（需由 CM6 StateField 承载，而非 ViewPlugin）。 */
export function isBlockReplaceOp(op: LiveDecorationOp): boolean {
  return (
    op.kind === 'block-math'
    || op.kind === 'mermaid'
    || op.kind === 'table'
    || op.kind === 'wiki-embed'
    || op.kind === 'toc'
  );
}

/**
 * 为给定的文档行集合生成 Live Preview 装饰操作列表。
 * 保证返回的每条操作都按安全范围排序且绝不隐藏光标所在行或 IME 组合行。
 */
export function computeLivePreviewOps(
  lines: readonly LineSlice[],
  selections: readonly TextRange[],
  options: LivePreviewOptions,
): LiveDecorationOp[] {
  const ops: LiveDecorationOp[] = [];
  const primaryCursor = selections[0]?.from ?? 0;

  // 聚焦模式范围计算（即使在纯源码模式下也支持淡化非聚焦段/句）
  let focusRange: TextRange | null = null;
  if (options.focusMode !== 'off' && options.fullText !== undefined) {
    const found = findFocusRange(options.fullText, primaryCursor, options.focusMode);
    if (found) {
      focusRange = { from: found.startOffset, to: found.endOffset };
    }
  }

  let fenceState: {
    marker: string;
    lang: string;
    from: number;
    openLineTo: number;
    lines: string[];
  } | null = null;
  let inFrontmatter = false;
  let mathBlockStart: { from: number; lines: string[] } | null = null;
  let activeCalloutType: string | null = null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const trimmed = line.text.trim();

    // 聚焦模式淡化
    if (focusRange && !rangeOverlaps(line.from, line.to, focusRange.from, focusRange.to)) {
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-dimmed' });
    }

    if (!options.livePreview) continue;

    // Frontmatter（文档首行 --- 开始，直到闭合 ---）
    if (line.number === 1 && trimmed === '---') {
      inFrontmatter = true;
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-frontmatter' });
      continue;
    }
    if (inFrontmatter) {
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-frontmatter' });
      if (trimmed === '---' || trimmed === '...') {
        inFrontmatter = false;
      }
      continue;
    }

    // 围栏代码块（支持 ```mermaid 块级实时预览，其余代码块保留代码样式并在起始行渲染语言与一键复制头栏）
    const fenceMatch = CODE_FENCE_RE.exec(line.text);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2].trim().toLowerCase();
      if (!fenceState) {
        fenceState = {
          marker,
          lang: info.split(/\s+/)[0] ?? '',
          from: line.from,
          openLineTo: line.to,
          lines: [],
        };
        ops.push({ kind: 'line', from: line.from, className: 'cm-live-codefence' });
      } else if (fenceState.marker === marker && !info) {
        const blockFrom = fenceState.from;
        const openLineTo = fenceState.openLineTo;
        const blockTo = line.to;
        const lang = fenceState.lang;
        const code = fenceState.lines.join('\n');
        if (lang === 'mermaid' && code.trim() && !isSpanActive(blockFrom, blockTo, selections, options.composing)) {
          ops.push({ kind: 'line', from: line.from, className: 'cm-live-codefence' });
          ops.push({ kind: 'mermaid', from: blockFrom, to: blockTo, code: code.trim() });
        } else {
          const closingActive = isSpanActive(line.from, line.to, selections, options.composing);
          ops.push({
            kind: 'line',
            from: line.from,
            className: closingActive ? 'cm-live-codefence' : 'cm-live-codefence cm-live-codefence-end',
          });
          if (lang !== 'mermaid' && !isSpanActive(blockFrom, openLineTo, selections, options.composing)) {
            ops.push({ kind: 'code-header', from: blockFrom, to: openLineTo, lang, code });
          }
          if (lang !== 'mermaid' && !closingActive) {
            ops.push({ kind: 'hide', from: line.from, to: line.to });
          }
        }
        fenceState = null;
      } else {
        fenceState.lines.push(line.text);
        ops.push({ kind: 'line', from: line.from, className: 'cm-live-codeblock-line' });
      }
      continue;
    }
    if (fenceState) {
      fenceState.lines.push(line.text);
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-codeblock-line' });
      continue;
    }

    // 块级公式 $$ ... $$
    if (trimmed === '$$') {
      if (!mathBlockStart) {
        mathBlockStart = { from: line.from, lines: [] };
      } else {
        const latex = mathBlockStart.lines.join('\n').trim();
        const blockFrom = mathBlockStart.from;
        const blockTo = line.to;
        if (latex && !isSpanActive(blockFrom, blockTo, selections, options.composing)) {
          ops.push({ kind: 'block-math', from: blockFrom, to: blockTo, latex });
        }
        mathBlockStart = null;
      }
      continue;
    }
    if (mathBlockStart) {
      mathBlockStart.lines.push(line.text);
      continue;
    }

    // GFM 管道表格块（表头 + 分隔行 + 连续表格行）
    if (
      line.text.includes('|')
      && idx + 1 < lines.length
      && isTableSeparatorLine(lines[idx + 1].text)
    ) {
      let endIdx = idx + 1;
      while (
        endIdx + 1 < lines.length
        && lines[endIdx + 1].text.trim().length > 0
        && lines[endIdx + 1].text.includes('|')
      ) {
        endIdx += 1;
      }
      const rawTableLines = lines.slice(idx, endIdx + 1).map((item) => item.text);
      const parsed = parseMarkdownTable(rawTableLines);
      if (parsed) {
        const tableFrom = line.from;
        const tableTo = lines[endIdx].to;
        if (!isSpanActive(tableFrom, tableTo, selections, options.composing)) {
          ops.push({ kind: 'table', from: tableFrom, to: tableTo, table: parsed });
        } else {
          // 光标在表格内时，给每行加等宽表格源码提示样式，避免列对齐抖动
          for (let r = idx; r <= endIdx; r += 1) {
            ops.push({ kind: 'line', from: lines[r].from, className: 'cm-live-table-source' });
          }
        }
        idx = endIdx;
        continue;
      }
    }

    const active = options.composing || isLineActive(line, selections);

    // 独立行 [TOC] 自动交互目录
    if (TOC_LINE_RE.test(line.text)) {
      if (!isSpanActive(line.from, line.to, selections, options.composing)) {
        ops.push({ kind: 'toc', from: line.from, to: line.to });
        continue;
      }
    }

    // 独立行 Wiki 嵌入 `![[note]]` / `![[note#heading]]` / `![[note|alias]]`
    const embedMatch = WIKI_EMBED_LINE_RE.exec(line.text);
    if (embedMatch) {
      const inner = embedMatch[1].trim();
      const [pathPart, aliasPart] = inner.split('|');
      const [rawTarget, rawAnchor] = (pathPart ?? '').split('#');
      const target = (rawTarget ?? '').trim();
      const anchor = rawAnchor?.trim() ? rawAnchor.trim() : null;
      const alias = aliasPart?.trim() ?? '';
      if (target && !isSpanActive(line.from, line.to, selections, options.composing)) {
        ops.push({ kind: 'wiki-embed', from: line.from, to: line.to, target, anchor, alias });
        continue;
      }
    }

    // 水平分割线
    if (HR_RE.test(line.text)) {
      if (!active) {
        ops.push({ kind: 'hr', from: line.from, to: line.to });
      }
      continue;
    }

    // ATX 标题
    const headingMatch = HEADING_RE.exec(line.text);
    if (headingMatch) {
      const level = headingMatch[1].length;
      ops.push({ kind: 'line', from: line.from, className: `cm-live-heading cm-live-h${level}` });
      const prefixLen = headingMatch[1].length + headingMatch[2].length;
      if (!active) {
        ops.push({ kind: 'hide', from: line.from, to: line.from + prefixLen });
      }
      collectInlineOps(line, prefixLen, selections, options.composing, ops);
      continue;
    }

    // 非引用行时重置当前 Callout 续行上下文
    if (!BLOCKQUOTE_RE.test(line.text)) {
      activeCalloutType = null;
    }

    // Callout 头部 > [!NOTE]+ 标题
    const calloutMatch = CALLOUT_HEADER_RE.exec(line.text);
    if (calloutMatch) {
      const calloutType = calloutMatch[3].toLowerCase();
      activeCalloutType = calloutType;
      ops.push({
        kind: 'line',
        from: line.from,
        className: `cm-live-quote cm-live-callout cm-live-callout-${calloutType}`,
      });
      if (!active) {
        const quotePrefixLen = calloutMatch[1].length;
        const badgeLen = calloutMatch[2].length;
        ops.push({ kind: 'hide', from: line.from, to: line.from + quotePrefixLen });
        ops.push({
          kind: 'callout-badge',
          from: line.from + quotePrefixLen,
          to: line.from + quotePrefixLen + badgeLen,
          calloutType,
        });
      }
      continue;
    }

    // 普通引用块（或 Callout 续行）
    const quoteMatch = BLOCKQUOTE_RE.exec(line.text);
    if (quoteMatch) {
      const quoteClass = activeCalloutType
        ? `cm-live-quote cm-live-callout-body cm-live-callout-${activeCalloutType}`
        : 'cm-live-quote';
      ops.push({ kind: 'line', from: line.from, className: quoteClass });
      if (!active) {
        ops.push({ kind: 'hide', from: line.from, to: line.from + quoteMatch[1].length });
      }
      collectInlineOps(line, quoteMatch[1].length, selections, options.composing, ops);
      continue;
    }

    // 任务清单 - [ ] / - [x]（合并隐藏 `- ` 列表符号与 `[ ]`，替换为原生复选框）
    const taskMatch = TASK_LIST_RE.exec(line.text);
    if (taskMatch) {
      const checked = taskMatch[3].toLowerCase() === 'x';
      const indentLen = taskMatch[1].length;
      const bulletLen = taskMatch[2].length;
      const replaceFrom = line.from + indentLen;
      const bracketPos = replaceFrom + bulletLen;
      const boxEnd = bracketPos + 3; // `[ ]` or `[x]`
      if (checked) {
        ops.push({ kind: 'line', from: line.from, className: 'cm-live-task-done' });
      }
      if (!active) {
        ops.push({ kind: 'checkbox', from: replaceFrom, to: boxEnd, bracketPos, checked });
      }
      collectInlineOps(line, indentLen + bulletLen + 3 + taskMatch[4].length, selections, options.composing, ops);
      continue;
    }

    // 普通段落：仅扫描行内语法
    collectInlineOps(line, 0, selections, options.composing, ops);
  }

  return ops;
}

/**
 * 将 CodeMirror `Text` 一次性转换为行切片数组。
 *
 * 使用 `iterLines()` 顺序读取并累加偏移，避免 `doc.line(i)` 逐行树查找带来的
 * O(lines · log lines) 开销，长文档（数万行）下显著更快。
 */
export function collectDocLines(doc: Text): LineSlice[] {
  const lines: LineSlice[] = [];
  let offset = 0;
  let number = 0;
  for (const text of doc.iterLines()) {
    number += 1;
    lines.push({ number, from: offset, to: offset + text.length, text });
    offset += text.length + 1;
  }
  return lines;
}

/**
 * 仅扫描跨行块级结构（Mermaid / 块级公式 / 表格 / TOC / Wiki 嵌入），生成块级替换操作。
 *
 * 与 `computeLivePreviewOps` 的块级分支语义完全一致（共享相同状态机与正则），
 * 但跳过所有行内语法解析与标题/引用/任务/行内规则，供 StateField 在整篇文档上
 * 增量缓存使用：只在 `docChanged` 时调用一次，选区变化只重新过滤激活状态。
 */
export function computeLivePreviewBlockOps(
  lines: readonly LineSlice[],
  selections: readonly TextRange[],
  options: Pick<LivePreviewOptions, 'livePreview' | 'composing'>,
): LiveDecorationOp[] {
  const ops: LiveDecorationOp[] = [];
  if (!options.livePreview) return ops;

  let fenceState: {
    marker: string;
    lang: string;
    from: number;
    openLineTo: number;
    lines: string[];
  } | null = null;
  let inFrontmatter = false;
  let mathBlockStart: { from: number; lines: string[] } | null = null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const trimmed = line.text.trim();

    // Frontmatter
    if (line.number === 1 && trimmed === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === '---' || trimmed === '...') {
        inFrontmatter = false;
      }
      continue;
    }

    // 围栏代码块（Mermaid 块级预览）
    const fenceMatch = CODE_FENCE_RE.exec(line.text);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2].trim().toLowerCase();
      if (!fenceState) {
        fenceState = {
          marker,
          lang: info.split(/\s+/)[0] ?? '',
          from: line.from,
          openLineTo: line.to,
          lines: [],
        };
      } else if (fenceState.marker === marker && !info) {
        const blockFrom = fenceState.from;
        const blockTo = line.to;
        const lang = fenceState.lang;
        const code = fenceState.lines.join('\n');
        if (
          lang === 'mermaid'
          && code.trim()
          && !isSpanActive(blockFrom, blockTo, selections, options.composing)
        ) {
          ops.push({ kind: 'mermaid', from: blockFrom, to: blockTo, code: code.trim() });
        }
        fenceState = null;
      } else {
        fenceState.lines.push(line.text);
      }
      continue;
    }
    if (fenceState) {
      fenceState.lines.push(line.text);
      continue;
    }

    // 块级公式 $$ ... $$
    if (trimmed === '$$') {
      if (!mathBlockStart) {
        mathBlockStart = { from: line.from, lines: [] };
      } else {
        const latex = mathBlockStart.lines.join('\n').trim();
        const blockFrom = mathBlockStart.from;
        const blockTo = line.to;
        if (latex && !isSpanActive(blockFrom, blockTo, selections, options.composing)) {
          ops.push({ kind: 'block-math', from: blockFrom, to: blockTo, latex });
        }
        mathBlockStart = null;
      }
      continue;
    }
    if (mathBlockStart) {
      mathBlockStart.lines.push(line.text);
      continue;
    }

    // GFM 管道表格块
    if (
      line.text.includes('|')
      && idx + 1 < lines.length
      && isTableSeparatorLine(lines[idx + 1].text)
    ) {
      let endIdx = idx + 1;
      while (
        endIdx + 1 < lines.length
        && lines[endIdx + 1].text.trim().length > 0
        && lines[endIdx + 1].text.includes('|')
      ) {
        endIdx += 1;
      }
      const rawTableLines = lines.slice(idx, endIdx + 1).map((item) => item.text);
      const parsed = parseMarkdownTable(rawTableLines);
      if (parsed) {
        const tableFrom = line.from;
        const tableTo = lines[endIdx].to;
        if (!isSpanActive(tableFrom, tableTo, selections, options.composing)) {
          ops.push({ kind: 'table', from: tableFrom, to: tableTo, table: parsed });
        }
        idx = endIdx;
        continue;
      }
    }

    // 独立行 [TOC]
    if (TOC_LINE_RE.test(line.text)) {
      if (!isSpanActive(line.from, line.to, selections, options.composing)) {
        ops.push({ kind: 'toc', from: line.from, to: line.to });
      }
      continue;
    }

    // 独立行 Wiki 嵌入
    const embedMatch = WIKI_EMBED_LINE_RE.exec(line.text);
    if (embedMatch) {
      const inner = embedMatch[1].trim();
      const [pathPart, aliasPart] = inner.split('|');
      const [rawTarget, rawAnchor] = (pathPart ?? '').split('#');
      const target = (rawTarget ?? '').trim();
      const anchor = rawAnchor?.trim() ? rawAnchor.trim() : null;
      const alias = aliasPart?.trim() ?? '';
      if (target && !isSpanActive(line.from, line.to, selections, options.composing)) {
        ops.push({ kind: 'wiki-embed', from: line.from, to: line.to, target, anchor, alias });
      }
    }
  }

  return ops;
}
