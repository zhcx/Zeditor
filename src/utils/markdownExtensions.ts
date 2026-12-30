/**
 * markdownExtensions — 现代 Markdown 扩展语法（纯函数 + markdown-it 规则）。
 *
 * 覆盖：
 * - `[TOC]` 自动目录（块级渲染 + 锚点去重，与 addHeadingAnchors 同源）
 * - GitHub / Obsidian 风格 Callouts / Admonitions（含 `+` / `-` 折叠语法）
 * - YAML Frontmatter 折叠属性卡片
 * - 行内高亮 `==text==`、下标 `~sub~`、上标 `^sup^`
 * - 定义列表（`术语\n: 定义`）
 *
 * 不依赖 DOM，可直接由 node:test 加载测试。
 */
import type MarkdownIt from 'markdown-it';
import { parseFrontmatter } from './frontmatter.ts';
import { createHeadingAnchorBase } from './headingAnchors.ts';
import { parseMarkdownHeadings } from './markdownOutline.ts';

export type CalloutTone =
  | 'note'
  | 'abstract'
  | 'info'
  | 'todo'
  | 'tip'
  | 'success'
  | 'question'
  | 'warning'
  | 'failure'
  | 'danger'
  | 'bug'
  | 'example'
  | 'quote';

export interface CalloutHeader {
  rawType: string;
  tone: CalloutTone;
  fold: 'open' | 'closed' | null;
  title: string;
}

const CALLOUT_ALIASES: Record<string, CalloutTone> = {
  note: 'note',
  abstract: 'abstract',
  summary: 'abstract',
  tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip',
  hint: 'tip',
  important: 'tip',
  success: 'success',
  check: 'success',
  done: 'success',
  question: 'question',
  help: 'question',
  faq: 'question',
  warning: 'warning',
  caution: 'warning',
  attention: 'warning',
  failure: 'failure',
  fail: 'failure',
  missing: 'failure',
  danger: 'danger',
  error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote',
  cite: 'quote',
};

const CALLOUT_DEFAULT_TITLES: Record<CalloutTone, string> = {
  note: 'Note',
  abstract: 'Abstract',
  info: 'Info',
  todo: 'Todo',
  tip: 'Tip',
  success: 'Success',
  question: 'Question',
  warning: 'Warning',
  failure: 'Failure',
  danger: 'Danger',
  bug: 'Bug',
  example: 'Example',
  quote: 'Quote',
};

const CALLOUT_HEADER_PATTERN = /^\[!([a-zA-Z][a-zA-Z0-9_-]*)\]([+-])?(?:[ \t]+(.*))?$/;
const TOC_LINE_PATTERN = /^ {0,3}\[TOC\][ \t]*$/i;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseCalloutHeader(line: string): CalloutHeader | null {
  const match = CALLOUT_HEADER_PATTERN.exec(line.trim());
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const tone: CalloutTone = CALLOUT_ALIASES[rawType] ?? 'note';
  const fold = match[2] === '+' ? 'open' : match[2] === '-' ? 'closed' : null;
  const customTitle = (match[3] ?? '').trim();
  const fallback = rawType === 'important' ? 'Important' : rawType === 'caution' ? 'Caution' : CALLOUT_DEFAULT_TITLES[tone];
  return {
    rawType,
    tone,
    fold,
    title: customTitle || fallback,
  };
}

export interface TocHeadingItem {
  level: number;
  text: string;
  id: string;
  line: number;
  numberLabel?: string;
}

/** 按与 addHeadingAnchors 完全一致的去重规则计算文档目录条目。 */
export function buildTocItems(source: string, autoNumberHeadings = false): TocHeadingItem[] {
  const parsed = parseFrontmatter(source);
  const body = parsed.exists && parsed.errors.length === 0 ? parsed.body : source;
  const lineOffset = parsed.exists && parsed.errors.length === 0
    ? source.slice(0, source.length - body.length).split(/\r?\n/).length - 1
    : 0;
  const headings = parseMarkdownHeadings(body);
  const usedIds = new Set<string>();
  const counters = [0, 0, 0, 0, 0, 0];

  return headings.map((heading) => {
    const base = createHeadingAnchorBase(heading.text);
    let id = base;
    let duplicate = 2;
    while (usedIds.has(id)) id = `${base}-${duplicate++}`;
    usedIds.add(id);

    let numberLabel: string | undefined;
    if (autoNumberHeadings) {
      counters[heading.level - 1] += 1;
      for (let deeper = heading.level; deeper < 6; deeper += 1) counters[deeper] = 0;
      numberLabel = counters.slice(0, heading.level).join('.');
    }

    return {
      level: heading.level,
      text: heading.text,
      id,
      line: heading.line + lineOffset,
      numberLabel,
    };
  });
}

export function buildTocInnerHtml(source: string, autoNumberHeadings = false): string {
  const items = buildTocItems(source, autoNumberHeadings);
  if (items.length === 0) {
    return '<div class="zeditor-toc-title">目录</div><p class="zeditor-toc-empty">当前文档暂无标题</p>';
  }
  const minLevel = Math.min(...items.map((item) => item.level));
  const listItems = items.map((item) => {
    const depth = Math.max(0, item.level - minLevel);
    const num = item.numberLabel ? `<span class="zeditor-toc-number">${escapeHtml(item.numberLabel)}</span> ` : '';
    return `<li class="zeditor-toc-item zeditor-toc-depth-${depth}"><a href="#${encodeURIComponent(item.id)}" data-source-line="${item.line}">${num}${escapeHtml(item.text)}</a></li>`;
  }).join('');
  return `<div class="zeditor-toc-title">目录</div><ul class="zeditor-toc-list">${listItems}</ul>`;
}

function formatFrontmatterValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map((item) => String(item)).join(', ');
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function renderFrontmatterCardHtml(data: Record<string, unknown>, sourceLine = 1): string {
  const entries = Object.entries(data);
  const rows = entries.map(([key, value]) => {
    if (Array.isArray(value)) {
      const chips = value.map((item) => `<span class="zeditor-fm-chip">${escapeHtml(String(item))}</span>`).join('');
      return `<div class="zeditor-fm-row"><dt>${escapeHtml(key)}</dt><dd class="zeditor-fm-chips">${chips || '—'}</dd></div>`;
    }
    return `<div class="zeditor-fm-row"><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(formatFrontmatterValue(value))}</dd></div>`;
  }).join('');
  return `<details class="zeditor-frontmatter" data-frontmatter-count="${entries.length}" data-source-line="${sourceLine}"><summary class="zeditor-frontmatter-summary">文档属性（${entries.length}）</summary><dl class="zeditor-frontmatter-list">${rows}</dl></details>`;
}

/** 扫描成对行内边界标记（如 `~sub~` / `^sup^`），不允许未转义空格与重复双标记。 */
function parseSimplePairedInline(
  state: Parameters<MarkdownIt['inline']['ruler']['before']>[2] extends (s: infer S, ...args: never[]) => unknown ? S : never,
  silent: boolean,
  marker: string,
  tag: 'sub' | 'sup',
  forbidAfterOpen?: string,
): boolean {
  const start = state.pos;
  const max = state.posMax;
  if (state.src.charAt(start) !== marker) return false;
  // 跳过重复标记（如 ~~ 删除线）
  if (start + 1 < max && state.src.charAt(start + 1) === marker) return false;
  if (start > 0 && state.src.charAt(start - 1) === marker) return false;
  // `[^1]` 是脚注语法，不作为上标处理
  if (forbidAfterOpen && start > 0 && state.src.charAt(start - 1) === forbidAfterOpen) return false;
  if (start + 2 >= max) return false;

  let pos = start + 1;
  let found = false;
  while (pos < max) {
    const ch = state.src.charAt(pos);
    if (ch === '\\') {
      pos += 2;
      continue;
    }
    if (ch === '\n' || ch === ' ' || ch === '\t') return false;
    if (ch === marker) {
      // 紧跟同类标记说明是双标记，放弃
      if (pos + 1 < max && state.src.charAt(pos + 1) === marker) return false;
      found = true;
      break;
    }
    pos += 1;
  }

  if (!found || pos === start + 1) return false;
  const content = state.src.slice(start + 1, pos).replace(/\\([ \\~^])/g, '$1');
  if (!content) return false;

  if (!silent) {
    const open = state.push(`${tag}_open`, tag, 1);
    open.markup = marker;
    const text = state.push('text', '', 0);
    text.content = content;
    const close = state.push(`${tag}_close`, tag, -1);
    close.markup = marker;
  }

  state.pos = pos + 1;
  return true;
}

/** 注册 Zeditor P0 全部 Markdown 扩展规则。 */
export function registerMarkdownExtensions(md: MarkdownIt): void {
  // 1. YAML Frontmatter 块规则：仅作用于文档首行且解析为非空键值映射，行号自然延续。
  md.block.ruler.before('table', 'zeditor_frontmatter', (state, startLine, endLine, silent) => {
    if (startLine !== 0 || state.blkIndent !== 0 || state.parentType !== 'root') return false;
    const first = state.src.slice(state.bMarks[0] + state.tShift[0], state.eMarks[0]).replace(/\r$/, '');
    if (first.trim() !== '---') return false;

    let closeLine = -1;
    for (let line = 1; line < endLine; line += 1) {
      const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).replace(/\r$/, '');
      if (text.trim() === '---' || text.trim() === '...') {
        closeLine = line;
        break;
      }
    }
    if (closeLine < 1) return false;

    const parsed = parseFrontmatter(state.src);
    if (!parsed.exists || parsed.errors.length > 0 || Object.keys(parsed.data).length === 0) return false;
    if (silent) return true;

    const token = state.push('zeditor_frontmatter', '', 0);
    token.block = true;
    token.map = [0, closeLine + 1];
    token.meta = { data: parsed.data };
    state.line = closeLine + 1;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

  md.renderer.rules.zeditor_frontmatter = (tokens, idx) => {
    const token = tokens[idx];
    const data = (token.meta?.data ?? {}) as Record<string, unknown>;
    return `${renderFrontmatterCardHtml(data, (token.map?.[0] ?? 0) + 1)}\n`;
  };

  // 2. `[TOC]` 块规则：匹配独占一行的 `[TOC]`，渲染完整目录占位/静态目录。
  md.block.ruler.before('paragraph', 'zeditor_toc', (state, startLine, _endLine, silent) => {
    if (state.sCount[startLine] - state.blkIndent >= 4) return false;
    const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
    if (!TOC_LINE_PATTERN.test(line)) return false;
    if (silent) return true;

    const token = state.push('zeditor_toc', 'nav', 0);
    token.block = true;
    token.map = [startLine, startLine + 1];
    state.line = startLine + 1;
    return true;
  }, { alt: ['paragraph', 'blockquote', 'list'] });

  md.renderer.rules.zeditor_toc = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const sourceLine = token.map ? token.map[0] + 1 : 1;
    const fullSource = typeof env?.zeditorFullSource === 'string' ? env.zeditorFullSource : '';
    const inner = fullSource ? buildTocInnerHtml(fullSource, Boolean(env?.autoNumberHeadings)) : '';
    return `<nav class="zeditor-toc" data-zeditor-toc="true" data-source-line="${sourceLine}">${inner}</nav>\n`;
  };

  // 3. 定义列表块规则：`术语` + 紧跟一行或多行 `: 定义`。
  md.block.ruler.before('paragraph', 'zeditor_deflist', (state, startLine, endLine, silent) => {
    if (startLine + 1 >= endLine) return false;
    if (state.sCount[startLine] - state.blkIndent >= 4) return false;
    const isForbiddenTerm = (text: string) => /^(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|```|~~~|\|)/.test(text);
    const termLine = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
    if (!termLine || isForbiddenTerm(termLine)) return false;
    const nextLineText = state.src.slice(state.bMarks[startLine + 1] + state.tShift[startLine + 1], state.eMarks[startLine + 1]);
    if (!/^:[ \t]+\S/.test(nextLineText)) return false;
    if (silent) return true;

    const dlOpen = state.push('dl_open', 'dl', 1);
    dlOpen.map = [startLine, startLine];
    let line = startLine;

    while (line < endLine) {
      const candidateTerm = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim();
      if (!candidateTerm || isForbiddenTerm(candidateTerm) || line + 1 >= endLine) break;
      const firstDef = state.src.slice(state.bMarks[line + 1] + state.tShift[line + 1], state.eMarks[line + 1]);
      if (!/^:[ \t]+\S/.test(firstDef)) break;

      const dtOpen = state.push('dt_open', 'dt', 1);
      dtOpen.map = [line, line + 1];
      const dtInline = state.push('inline', '', 0);
      dtInline.content = candidateTerm;
      dtInline.map = [line, line + 1];
      dtInline.children = [];
      state.push('dt_close', 'dt', -1);

      line += 1;
      while (line < endLine) {
        const defText = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
        const defMatch = /^:[ \t]+(.*)$/.exec(defText);
        if (!defMatch) break;
        const ddOpen = state.push('dd_open', 'dd', 1);
        ddOpen.map = [line, line + 1];
        const ddInline = state.push('inline', '', 0);
        ddInline.content = defMatch[1].trim();
        ddInline.map = [line, line + 1];
        ddInline.children = [];
        state.push('dd_close', 'dd', -1);
        line += 1;
      }

      // 允许连续多组定义列表间有一个空行
      if (line < endLine && state.isEmpty(line) && line + 2 < endLine) {
        const peekDef = state.src.slice(state.bMarks[line + 2] + state.tShift[line + 2], state.eMarks[line + 2]);
        if (/^:[ \t]+\S/.test(peekDef)) {
          line += 1;
          continue;
        }
      }
      break;
    }

    dlOpen.map[1] = line;
    state.push('dl_close', 'dl', -1);
    state.line = line;
    return true;
  }, { alt: ['paragraph'] });

  // 4. Callouts / Admonitions 转换：把 `[!TYPE]` 开头的 blockquote 转为语义化 Callout（支持 `+`/`-` 折叠）。
  md.core.ruler.after('block', 'zeditor_callouts', (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i += 1) {
      const open = tokens[i];
      if (open.type !== 'blockquote_open') continue;

      // 查找匹配的 blockquote_close
      let depth = 1;
      let closeIndex = -1;
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j].type === 'blockquote_open') depth += 1;
        else if (tokens[j].type === 'blockquote_close') {
          depth -= 1;
          if (depth === 0) {
            closeIndex = j;
            break;
          }
        }
      }
      if (closeIndex < 0) continue;

      // 首子节点必须是段落，且段落首行符合 `[!TYPE]`
      const pOpen = tokens[i + 1];
      const inline = tokens[i + 2];
      const pClose = tokens[i + 3];
      if (!pOpen || !inline || !pClose || pOpen.type !== 'paragraph_open' || inline.type !== 'inline' || pClose.type !== 'paragraph_close') {
        continue;
      }

      const newlineIndex = inline.content.indexOf('\n');
      const firstLine = newlineIndex >= 0 ? inline.content.slice(0, newlineIndex) : inline.content;
      const rest = newlineIndex >= 0 ? inline.content.slice(newlineIndex + 1) : '';
      const header = parseCalloutHeader(firstLine);
      if (!header) continue;

      const isFoldable = header.fold !== null;
      const wrapperTag = isFoldable ? 'details' : 'div';
      const titleTag = isFoldable ? 'summary' : 'div';

      open.type = 'zeditor_callout_open';
      open.tag = wrapperTag;
      open.attrSet('class', `zeditor-callout zeditor-callout-${header.tone}`);
      open.attrSet('data-callout', header.tone);
      if (header.fold) {
        open.attrSet('data-callout-fold', header.fold);
        if (header.fold === 'open') open.attrSet('open', '');
      }

      const close = tokens[closeIndex];
      close.type = 'zeditor_callout_close';
      close.tag = wrapperTag;

      const titleOpen = new state.Token('zeditor_callout_title_open', titleTag, 1);
      titleOpen.attrSet('class', 'zeditor-callout-title');
      const titleInline = new state.Token('inline', '', 0);
      titleInline.content = header.title;
      titleInline.children = [];
      const titleClose = new state.Token('zeditor_callout_title_close', titleTag, -1);

      const bodyOpen = new state.Token('zeditor_callout_body_open', 'div', 1);
      bodyOpen.attrSet('class', 'zeditor-callout-body');
      const bodyClose = new state.Token('zeditor_callout_body_close', 'div', -1);

      // 替换首个段落：若首行之后无余文则移除空段落，否则保留余文作为正文首段。
      const replacement: typeof tokens = [titleOpen, titleInline, titleClose, bodyOpen];
      if (rest.trim().length > 0) {
        inline.content = rest;
        replacement.push(pOpen, inline, pClose);
      }

      tokens.splice(closeIndex, 0, bodyClose);
      tokens.splice(i + 1, 3, ...replacement);
      i += replacement.length;
    }
  });

  // 5. 行内高亮：`==text==` → `<mark>text</mark>`
  md.inline.ruler.before('emphasis', 'zeditor_mark', (state, silent) => {
    const start = state.pos;
    const max = state.posMax;
    if (start + 4 > max) return false;
    if (state.src.charCodeAt(start) !== 0x3d || state.src.charCodeAt(start + 1) !== 0x3d) return false;
    // 跳过 `===`（Setext 标题或分割符）
    if (start + 2 < max && state.src.charCodeAt(start + 2) === 0x3d) return false;
    if (start > 0 && state.src.charCodeAt(start - 1) === 0x3d) return false;

    const firstInner = state.src.charAt(start + 2);
    if (!firstInner || firstInner === ' ' || firstInner === '\t' || firstInner === '\n') return false;

    let pos = start + 2;
    let closePos = -1;
    while (pos + 1 < max) {
      const ch = state.src.charAt(pos);
      if (ch === '\\') {
        pos += 2;
        continue;
      }
      if (ch === '\n') break;
      if (ch === '=' && state.src.charAt(pos + 1) === '=') {
        if (pos > start + 2 && state.src.charAt(pos - 1) !== ' ' && state.src.charAt(pos - 1) !== '\t' && state.src.charAt(pos + 2) !== '=') {
          closePos = pos;
          break;
        }
      }
      pos += 1;
    }

    if (closePos < 0) return false;
    if (!silent) {
      const oldMax = state.posMax;
      const open = state.push('mark_open', 'mark', 1);
      open.markup = '==';
      state.pos = start + 2;
      state.posMax = closePos;
      state.md.inline.tokenize(state);
      const close = state.push('mark_close', 'mark', -1);
      close.markup = '==';
      state.posMax = oldMax;
    }
    state.pos = closePos + 2;
    return true;
  });

  // 6. 行内下标 `~sub~` 与上标 `^sup^`
  md.inline.ruler.after('emphasis', 'zeditor_sub', (state, silent) => parseSimplePairedInline(state, silent, '~', 'sub'));
  md.inline.ruler.after('zeditor_sub', 'zeditor_sup', (state, silent) => parseSimplePairedInline(state, silent, '^', 'sup', '['));
}
