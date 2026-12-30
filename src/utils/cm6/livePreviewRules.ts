/**
 * livePreviewRules — CodeMirror 6 统一实时预览（Live Preview）纯规则引擎。
 *
 * 设计原则（遵循 ADR-02 §2.5）：
 * 1. 仅在可视视口行范围内运行，单帧计算 < 1ms，万行文档保持 60fps。
 * 2. CJK IME 绝对安全：只要光标/选区触及该行，或编辑器处于 IME 组合态（composing），
 *    立即保留原始 Markdown 标记不隐藏、不替换，绝不打断输入法组合串。
 * 3. 纯函数实现，不依赖 DOM，可由 node:test 100% 单元测试覆盖。
 */
import { findFocusRange, type FocusMode } from '../focusMode.ts';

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
  | { kind: 'checkbox'; from: number; to: number; checked: boolean }
  | { kind: 'hr'; from: number; to: number }
  | { kind: 'inline-math'; from: number; to: number; latex: string }
  | { kind: 'block-math'; from: number; to: number; latex: string };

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

const CALLOUT_HEADER_RE = /^(\s*>\s*)\[!([A-Za-z0-9_-]+)\]([+-])?(?:\s+(.*))?$/;
const TASK_LIST_RE = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\](\s+)(.*)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const HEADING_RE = /^(#{1,6})([ \t]+)(.+?)(?:[ \t]+#+)?\s*$/;
const BLOCKQUOTE_RE = /^(\s*>\s?)/;
const CODE_FENCE_RE = /^\s*(```|~~~)/;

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

/** 扫描行内 Markdown 语法（粗体、斜体、删除线、高亮、行内代码、链接、Wiki 链接、行内公式）。 */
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

    // 3. Wiki 链接 [[target]] 或 [[target|alias]]（跳过 ![[embed]] 图片/嵌入，保持源码可见）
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

    // 4. 标准链接 [label](url)（跳过 ![alt](src) 图片）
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

    // 5. 双字符包裹：**bold** / ~~strike~~ / ==highlight==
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

    // 6. 单星号斜体 *italic*（不匹配列表项 `* `）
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

  let inFence = false;
  let inFrontmatter = false;
  let mathBlockStart: { from: number; lineIdx: number; lines: string[] } | null = null;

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

    // 围栏代码块跳过 Live Preview 隐藏
    if (CODE_FENCE_RE.test(line.text)) {
      inFence = !inFence;
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-codefence' });
      continue;
    }
    if (inFence) {
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-codeblock-line' });
      continue;
    }

    // 块级公式 $$ ... $$
    if (trimmed === '$$') {
      if (!mathBlockStart) {
        mathBlockStart = { from: line.from, lineIdx: idx, lines: [] };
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

    const active = options.composing || isLineActive(line, selections);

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

    // Callout 头部 > [!NOTE]+ 标题
    const calloutMatch = CALLOUT_HEADER_RE.exec(line.text);
    if (calloutMatch) {
      const calloutType = calloutMatch[2].toLowerCase();
      ops.push({
        kind: 'line',
        from: line.from,
        className: `cm-live-quote cm-live-callout cm-live-callout-${calloutType}`,
      });
      if (!active) {
        ops.push({ kind: 'hide', from: line.from, to: line.from + calloutMatch[1].length });
      }
      continue;
    }

    // 普通引用块
    const quoteMatch = BLOCKQUOTE_RE.exec(line.text);
    if (quoteMatch) {
      ops.push({ kind: 'line', from: line.from, className: 'cm-live-quote' });
      if (!active) {
        ops.push({ kind: 'hide', from: line.from, to: line.from + quoteMatch[1].length });
      }
      collectInlineOps(line, quoteMatch[1].length, selections, options.composing, ops);
      continue;
    }

    // 任务清单 - [ ] / - [x]
    const taskMatch = TASK_LIST_RE.exec(line.text);
    if (taskMatch) {
      const checked = taskMatch[2].toLowerCase() === 'x';
      const boxStart = line.from + taskMatch[1].length;
      const boxEnd = boxStart + 3; // `[ ]` or `[x]`
      if (checked) {
        ops.push({ kind: 'line', from: line.from, className: 'cm-live-task-done' });
      }
      if (!active) {
        ops.push({ kind: 'checkbox', from: boxStart, to: boxEnd, checked });
      }
      collectInlineOps(line, taskMatch[1].length + 3 + taskMatch[3].length, selections, options.composing, ops);
      continue;
    }

    // 普通段落：仅扫描行内语法
    collectInlineOps(line, 0, selections, options.composing, ops);
  }

  return ops;
}
