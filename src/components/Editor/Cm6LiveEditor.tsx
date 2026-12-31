/**
 * Cm6LiveEditor — 下一代 CodeMirror 6 统一实时预览（Live Preview）实验内核。
 *
 * 特性（ADR-02 M2 + M3）：
 * - 基于 CM6 Compartment 实现 < 2ms 实时预览 ↔ 源码无缝热切换（支持 Ctrl/Cmd+Shift+E），不卸载实例、保留完整撤销栈；
 * - CJK IME 组合态零中断（光标所在行或 view.composing 时自动显露原生 Markdown 源码）；
 * - ViewPlugin（视口行级/行内装饰：标题、粗斜体、高亮、删除线、Wiki 双链、行内公式、内联图片、任务复选框）
 *   + StateField（跨行块级无缝替换：GFM 表格带 +行/+列/对齐快捷条、KaTeX 块级公式、Mermaid 流程图）；
 * - 完整实现 Zeditor 既有 EditorController 接口，直接复用工具栏、大纲、AI 伴写与审阅 Diff；
 * - 复用零依赖自研 vimEngine.ts 状态机；通过 React.lazy 按需加载，默认关闭零启动开销。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Compartment, EditorState, StateField, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  keymap,
  placeholder,
  showTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  moveLineDown,
  moveLineUp,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  bracketMatching,
  codeFolding,
  foldGutter,
  foldKeymap,
  foldService,
  indentOnInput,
} from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import katex from 'katex';
import { AppIcon } from '../Icons/AppIcon';
import { useAppStore } from '../../stores/appStore';
import { useKnowledgeStore } from '../../stores/knowledgeStore';
import { knowledgeIndexService } from '../../services/knowledgeIndex';
import type { EditorSelectionRange } from '../../types/editor';
import type { GhostKeyEvent } from '../../utils/reviewModel';
import { nextFocusMode, type FocusMode } from '../../utils/focusMode';
import { sanitizeRenderedHtml } from '../../utils/safeHtml';
import { extractWikiEmbedSection, isImageEmbedTarget } from '../../utils/wikiEmbeds';
import { writeClipboardText } from '../../utils/clipboard';
import { parseMarkdownHeadings, type MarkdownHeading } from '../../utils/markdownOutline';
import {
  collectDocLines,
  computeLivePreviewBlockOps,
  computeLivePreviewOps,
  isBlockReplaceOp,
  type LiveDecorationOp,
  type LineSlice,
} from '../../utils/cm6/livePreviewRules';
import {
  appendTableColumn,
  appendTableRow,
  formatMarkdownTable,
  type ParsedMarkdownTable,
} from '../../utils/cm6/tableHelpers';
import { computeAllMarkdownFoldRanges, type FoldRange } from '../../utils/cm6/cm6Folding';
import { cm6ListEnterExtension, cm6SlashMenuExtension } from '../../utils/cm6/cm6SlashMenu';
import {
  computeInlineWrapEdit,
  computeSmartUrlPasteEditForSelection,
  type TextEditPlan,
} from '../../utils/cm6/markdownCommands';
import {
  CM6_BUBBLE_ACTIONS,
  computeLinkWrapEdit,
  shouldShowSelectionBubble,
} from '../../utils/cm6/selectionBubble';
import { resolveCm6ImageSrc } from '../../utils/cm6/imageResolver';
import { zeditorCm6Highlight, zeditorCm6Theme } from '../../utils/cm6/cm6Theme';
import { cm6InlineReviewField, createCm6EditorController } from '../../utils/cm6/cm6Controller';
import { createCm6VimExtension } from '../../utils/cm6/cm6VimBridge';
import { isNativeMenuActive } from '../../utils/platform';
import '../../styles/cm6-live.css';
import '../../styles/cm6-slash.css';

// Mermaid SVG 渲染缓存（按 theme + code 缓存，避免光标在其他行移动时重复渲染图表）
const mermaidSvgCache = new Map<string, string>();
const MAX_MERMAID_CACHE = 40;
let mermaidRenderSeq = 0;

/**
 * macOS 原生应用菜单已接管 ⌘Z / ⌘⇧Z（edit.undo/edit.redo → 统一文稿历史）。
 * 此时 CodeMirror 的 historyKeymap 只吞掉按键、不再二次执行，与 Editor.tsx /
 * WysiwygEditor.tsx 的守卫保持一致，避免一次 ⌘Z 撤销两遍。
 * 「编辑 → 查找」的 ⌘F 同理，走原生菜单派发的 zeditor-editor-find，不再让
 * searchKeymap 额外打开 CM6 自带的搜索面板。
 */
const guardedHistoryKeymap = historyKeymap.map(binding => ({
  ...binding,
  run: (view: EditorView) => (isNativeMenuActive() ? true : binding.run?.(view) ?? false),
}));
const guardedSearchKeymap = searchKeymap.map(binding =>
  binding.key === 'Mod-f'
    ? { ...binding, run: (view: EditorView) => (isNativeMenuActive() ? true : binding.run?.(view) ?? false) }
    : binding,
);

function isDarkDocumentTheme(): boolean {
  const theme = document.documentElement.dataset.theme ?? '';
  return theme === 'dark' || theme.endsWith('-dark');
}

class CalloutBadgeWidget extends WidgetType {
  readonly calloutType: string;

  constructor(calloutType: string) {
    super();
    this.calloutType = calloutType;
  }

  eq(other: CalloutBadgeWidget): boolean {
    return other.calloutType === this.calloutType;
  }

  toDOM(): HTMLElement {
    const badge = document.createElement('span');
    badge.className = `cm6-live-callout-badge cm6-live-callout-badge-${this.calloutType}`;
    badge.textContent = this.calloutType.toUpperCase();
    return badge;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  readonly pos: number;

  constructor(checked: boolean, pos: number) {
    super();
    this.checked = checked;
    this.pos = pos;
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm6-live-checkbox';
    input.setAttribute('aria-label', this.checked ? '取消完成任务' : '标记完成任务');
    input.addEventListener('mousedown', (event) => {
      event.preventDefault();
      if (view.state.readOnly) return;
      const replacement = this.checked ? '[ ]' : '[x]';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: replacement },
      });
    });
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const hr = document.createElement('span');
    hr.className = 'cm6-live-hr';
    hr.setAttribute('role', 'separator');
    return hr;
  }
}

class MathWidget extends WidgetType {
  readonly latex: string;
  readonly displayMode: boolean;
  readonly blockFrom: number;

  constructor(latex: string, displayMode: boolean, blockFrom = 0) {
    super();
    this.latex = latex;
    this.displayMode = displayMode;
    this.blockFrom = blockFrom;
  }

  eq(other: MathWidget): boolean {
    return other.latex === this.latex && other.displayMode === this.displayMode && other.blockFrom === this.blockFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.displayMode ? 'div' : 'span');
    el.className = this.displayMode ? 'cm6-live-math-block' : 'cm6-live-math-inline';
    if (this.displayMode) {
      el.title = '点击展开 LaTeX 源码编辑';
      el.addEventListener('mousedown', (event) => {
        event.preventDefault();
        const pos = Math.min(this.blockFrom, view.state.doc.length);
        view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
        view.focus();
      });
    }
    try {
      katex.render(this.latex, el, {
        displayMode: this.displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      el.textContent = this.latex;
    }
    return el;
  }

  ignoreEvent(): boolean {
    return this.displayMode;
  }
}

class ImageWidget extends WidgetType {
  readonly alt: string;
  readonly src: string;
  readonly from: number;

  constructor(alt: string, src: string, from: number) {
    super();
    this.alt = alt;
    this.src = src;
    this.from = from;
  }

  eq(other: ImageWidget): boolean {
    return other.alt === this.alt && other.src === this.src && other.from === this.from;
  }

  toDOM(view: EditorView): HTMLElement {
    const fig = document.createElement('span');
    fig.className = 'cm6-live-image-figure';
    fig.title = '点击编辑图片语法';

    const img = document.createElement('img');
    img.className = 'cm6-live-image';
    const activePath = useAppStore.getState().currentFile;
    const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    img.src = resolveCm6ImageSrc(this.src, activePath, isTauri ? convertFileSrc : undefined);
    img.alt = this.alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      img.style.display = 'none';
      const fallback = document.createElement('span');
      fallback.className = 'cm6-live-image-fallback';
      fallback.textContent = `[图片无法加载：${this.alt || this.src}]`;
      fig.appendChild(fallback);
    });
    fig.appendChild(img);

    if (this.alt) {
      const cap = document.createElement('span');
      cap.className = 'cm6-live-image-caption';
      cap.textContent = this.alt;
      fig.appendChild(cap);
    }

    fig.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });
    return fig;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class TableWidget extends WidgetType {
  readonly table: ParsedMarkdownTable;
  readonly from: number;
  readonly to: number;
  readonly signature: string;

  constructor(table: ParsedMarkdownTable, from: number, to: number) {
    super();
    this.table = table;
    this.from = from;
    this.to = to;
    this.signature = JSON.stringify(table);
  }

  eq(other: TableWidget): boolean {
    return other.signature === this.signature && other.from === this.from && other.to === this.to;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm6-live-table-wrap';

    const actions = document.createElement('div');
    actions.className = 'cm6-live-block-actions';

    const dispatchTable = (nextTable: ParsedMarkdownTable) => {
      if (view.state.readOnly) return;
      const formatted = formatMarkdownTable(nextTable);
      const safeFrom = Math.min(this.from, view.state.doc.length);
      const safeTo = Math.min(this.to, view.state.doc.length);
      view.dispatch({
        changes: { from: safeFrom, to: safeTo, insert: formatted },
      });
    };

    const addBtn = (label: string, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm6-live-block-btn';
      btn.textContent = label;
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      });
      actions.appendChild(btn);
    };

    addBtn('+ 行', () => dispatchTable(appendTableRow(this.table)));
    addBtn('+ 列', () => dispatchTable(appendTableColumn(this.table)));
    addBtn('对齐', () => dispatchTable(this.table));
    addBtn('编辑源码', () => {
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });

    wrap.appendChild(actions);

    const scroller = document.createElement('div');
    scroller.className = 'cm6-live-table-scroll';
    const tableEl = document.createElement('table');
    tableEl.className = 'cm6-live-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    this.table.header.forEach((cell, colIdx) => {
      const th = document.createElement('th');
      const align = this.table.alignments[colIdx];
      if (align) th.style.textAlign = align;
      th.textContent = cell;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    tableEl.appendChild(thead);

    const tbody = document.createElement('tbody');
    this.table.rows.forEach((row) => {
      const tr = document.createElement('tr');
      row.forEach((cell, colIdx) => {
        const td = document.createElement('td');
        const align = this.table.alignments[colIdx];
        if (align) td.style.textAlign = align;
        td.textContent = cell || '\u00A0';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);

    tableEl.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });

    scroller.appendChild(tableEl);
    wrap.appendChild(scroller);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class MermaidWidget extends WidgetType {
  readonly code: string;
  readonly from: number;
  readonly themeKey: 'dark' | 'default';

  constructor(code: string, from: number, themeKey: 'dark' | 'default') {
    super();
    this.code = code;
    this.from = from;
    this.themeKey = themeKey;
  }

  eq(other: MermaidWidget): boolean {
    return other.code === this.code && other.from === this.from && other.themeKey === this.themeKey;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm6-live-mermaid-wrap';

    const header = document.createElement('div');
    header.className = 'cm6-live-block-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm6-live-block-btn';
    editBtn.textContent = 'Mermaid · 编辑源码';
    editBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });
    header.appendChild(editBtn);
    wrap.appendChild(header);

    const canvas = document.createElement('div');
    canvas.className = 'cm6-live-mermaid-canvas';
    canvas.textContent = '正在渲染 Mermaid 图表…';
    wrap.appendChild(canvas);

    const themeKey = this.themeKey;
    const cacheKey = `${themeKey}\u0000${this.code}`;
    const cached = mermaidSvgCache.get(cacheKey);
    if (cached) {
      canvas.innerHTML = cached;
    } else {
      const renderId = `cm6-mermaid-${++mermaidRenderSeq}`;
      void import('mermaid')
        .then(async (mod) => {
          const mermaid = mod.default;
          mermaid.initialize({
            startOnLoad: false,
            theme: themeKey,
            securityLevel: 'strict',
            htmlLabels: false,
            flowchart: { htmlLabels: false },
          });
          const { svg } = await mermaid.render(renderId, this.code);
          const safeSvg = sanitizeRenderedHtml(svg, { allowSvgStyle: true });
          if (mermaidSvgCache.size >= MAX_MERMAID_CACHE) {
            const firstKey = mermaidSvgCache.keys().next().value;
            if (firstKey !== undefined) mermaidSvgCache.delete(firstKey);
          }
          mermaidSvgCache.set(cacheKey, safeSvg);
          if (canvas.isConnected) {
            canvas.innerHTML = safeSvg;
          }
        })
        .catch(() => {
          if (canvas.isConnected) {
            canvas.className = 'cm6-live-mermaid-error';
            canvas.textContent = 'Mermaid 语法暂未完整（点击上方“编辑源码”继续修改）';
          }
        });
    }

    canvas.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function normalizeTitleKey(raw: string): string {
  return raw.trim().replace(/\.(?:md|markdown)$/i, '').toLowerCase();
}

function resolveOpenOrIndexedWikiSource(
  target: string,
  getLiveActiveDocText?: () => string,
): {
  title: string;
  tabId?: string;
  path?: string;
  source?: string;
} | null {
  const needle = normalizeTitleKey(target);
  if (!needle) return null;

  // 1. 优先匹配已打开标签页（若命中当前活动标签页，优先使用 CM6 实时文档快照，避免 store 滞后）
  const appState = useAppStore.getState();
  for (const tab of appState.tabs) {
    const titleKey = normalizeTitleKey(tab.title);
    const fileStem = tab.path ? normalizeTitleKey(tab.path.split(/[\\/]/).pop() ?? '') : '';
    if (titleKey === needle || (fileStem && fileStem === needle)) {
      const liveSource = tab.id === appState.activeTabId && getLiveActiveDocText !== undefined
        ? getLiveActiveDocText()
        : tab.content;
      return { title: tab.title, tabId: tab.id, path: tab.path ?? undefined, source: liveSource };
    }
  }

  // 2. 回退匹配知识库索引
  const match = knowledgeIndexService.suggest(target)[0];
  if (match) {
    return { title: match.title, path: match.path, source: match.searchText };
  }
  return null;
}

class WikiEmbedWidget extends WidgetType {
  readonly target: string;
  readonly anchor: string | null;
  readonly alias: string;
  readonly from: number;
  readonly resolvedExcerpt: string | null;
  readonly resolvedFound: boolean;
  readonly resolvedTabId: string | undefined;
  readonly resolvedPath: string | undefined;

  constructor(
    target: string,
    anchor: string | null,
    alias: string,
    from: number,
    getLiveDocText?: () => string,
  ) {
    super();
    this.target = target;
    this.anchor = anchor;
    this.alias = alias;
    this.from = from;
    const resolved = !isImageEmbedTarget(target)
      ? resolveOpenOrIndexedWikiSource(target, getLiveDocText)
      : null;
    this.resolvedTabId = resolved?.tabId;
    this.resolvedPath = resolved?.path;
    if (resolved?.source !== undefined) {
      const section = extractWikiEmbedSection(resolved.source, anchor);
      this.resolvedFound = section.found && Boolean(section.markdown);
      this.resolvedExcerpt = section.found && section.markdown
        ? (section.markdown.length > 600 ? `${section.markdown.slice(0, 600).trimEnd()}\n…` : section.markdown)
        : null;
    } else {
      this.resolvedFound = false;
      this.resolvedExcerpt = null;
    }
  }

  eq(other: WikiEmbedWidget): boolean {
    return (
      other.target === this.target
      && other.anchor === this.anchor
      && other.alias === this.alias
      && other.from === this.from
      && other.resolvedFound === this.resolvedFound
      && other.resolvedExcerpt === this.resolvedExcerpt
      && other.resolvedTabId === this.resolvedTabId
      && other.resolvedPath === this.resolvedPath
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm6-live-embed-wrap';

    const header = document.createElement('div');
    header.className = 'cm6-live-embed-header';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'cm6-live-embed-title';
    const label = this.alias || `${this.target}${this.anchor ? `#${this.anchor}` : ''}`;
    titleSpan.textContent = `嵌入：${label}`;
    header.appendChild(titleSpan);

    const actions = document.createElement('div');
    actions.className = 'cm6-live-embed-actions';

    if (this.resolvedTabId || this.resolvedPath) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'cm6-live-block-btn';
      openBtn.textContent = '打开原笔记';
      openBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.resolvedTabId) {
          useAppStore.getState().setActiveTab(this.resolvedTabId);
        } else if (this.resolvedPath) {
          void useAppStore.getState().openFile(this.resolvedPath);
        }
      });
      actions.appendChild(openBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm6-live-block-btn';
    editBtn.textContent = '编辑源码';
    editBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });
    actions.appendChild(editBtn);
    header.appendChild(actions);
    wrap.appendChild(header);

    const body = document.createElement('div');
    body.className = 'cm6-live-embed-body';
    wrap.appendChild(body);

    const renderPreviewText = (rawMarkdown: string) => {
      const section = extractWikiEmbedSection(rawMarkdown, this.anchor);
      if (!section.found || !section.markdown) {
        body.className = 'cm6-live-embed-empty';
        body.textContent = this.anchor
          ? `未在「${this.target}」中找到锚点 #${this.anchor}`
          : `「${this.target}」暂无正文内容`;
        return;
      }
      const excerpt = section.markdown.length > 600
        ? `${section.markdown.slice(0, 600).trimEnd()}\n…`
        : section.markdown;
      body.className = 'cm6-live-embed-body';
      body.textContent = excerpt;
    };

    if (isImageEmbedTarget(this.target)) {
      body.className = 'cm6-live-embed-empty';
      body.textContent = `图片嵌入：${this.target}`;
    } else if (!this.resolvedTabId && !this.resolvedPath) {
      body.className = 'cm6-live-embed-empty';
      body.textContent = `未找到目标笔记「${this.target}」（打开知识库或新建同名标签页后自动展开）`;
    } else if (this.resolvedFound && this.resolvedExcerpt) {
      body.textContent = this.resolvedExcerpt;
    } else if (!this.resolvedTabId && this.resolvedPath && '__TAURI_INTERNALS__' in window) {
      body.textContent = '正在加载嵌入内容…';
      void invoke<{ content: string }>('read_text_document', { path: this.resolvedPath })
        .then((doc) => {
          if (body.isConnected) renderPreviewText(doc.content);
        })
        .catch(() => {
          if (body.isConnected) {
            body.className = 'cm6-live-embed-empty';
            body.textContent = `无法读取目标笔记「${this.target}」`;
          }
        });
    } else {
      body.className = 'cm6-live-embed-empty';
      body.textContent = this.anchor
        ? `未在「${this.target}」中找到锚点 #${this.anchor}`
        : `「${this.target}」暂无正文内容`;
    }

    body.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CodeFenceHeaderWidget extends WidgetType {
  readonly lang: string;
  readonly code: string;
  readonly from: number;

  constructor(lang: string, code: string, from: number) {
    super();
    this.lang = lang;
    this.code = code;
    this.from = from;
  }

  eq(other: CodeFenceHeaderWidget): boolean {
    return other.lang === this.lang && other.code === this.code && other.from === this.from;
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('span');
    bar.className = 'cm6-live-code-header';

    const langBadge = document.createElement('span');
    langBadge.className = 'cm6-live-code-lang';
    langBadge.textContent = this.lang ? this.lang.toUpperCase() : 'CODE';
    langBadge.title = '点击编辑代码块语言标记';
    langBadge.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });
    bar.appendChild(langBadge);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cm6-live-block-btn';
    copyBtn.textContent = '复制代码';
    copyBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void writeClipboardText(this.code).then(() => {
        if (!copyBtn.isConnected) return;
        copyBtn.textContent = '已复制 ✓';
        window.setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.textContent = '复制代码';
        }, 1500);
      });
    });
    bar.appendChild(copyBtn);
    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class TocWidget extends WidgetType {
  readonly headings: readonly MarkdownHeading[];
  readonly from: number;
  readonly signature: string;

  constructor(headings: readonly MarkdownHeading[], from: number) {
    super();
    this.headings = headings;
    this.from = from;
    this.signature = headings.map((h) => `${h.level}:${h.line}:${h.text}`).join('|');
  }

  eq(other: TocWidget): boolean {
    return other.signature === this.signature && other.from === this.from;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm6-live-toc-wrap';

    const header = document.createElement('div');
    header.className = 'cm6-live-embed-header';

    const title = document.createElement('span');
    title.className = 'cm6-live-embed-title';
    title.textContent = `目录（${this.headings.length} 节）`;
    header.appendChild(title);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm6-live-block-btn';
    editBtn.textContent = '编辑 [TOC]';
    editBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = Math.min(this.from, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
      view.focus();
    });
    header.appendChild(editBtn);
    wrap.appendChild(header);

    if (this.headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cm6-live-embed-empty';
      empty.textContent = '当前文档暂无标题，输入 # 标题后将自动生成交互目录。';
      wrap.appendChild(empty);
      return wrap;
    }

    const minLevel = Math.min(...this.headings.map((h) => h.level));
    const list = document.createElement('ul');
    list.className = 'cm6-live-toc-list';

    for (const heading of this.headings) {
      const li = document.createElement('li');
      li.className = 'cm6-live-toc-item';
      li.style.paddingLeft = `${Math.max(0, heading.level - minLevel) * 16}px`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm6-live-toc-link';
      btn.textContent = heading.text;
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        const safeLine = Math.max(1, Math.min(view.state.doc.lines, heading.line));
        const pos = view.state.doc.line(safeLine).from;
        view.dispatch({
          selection: { anchor: pos, head: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        view.focus();
      });
      li.appendChild(btn);
      list.appendChild(li);
    }

    wrap.appendChild(list);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const INLINE_EDIT_WINDOW_MARGIN = 4;

/**
 * 在选区前后各取少量上下文字符计算行内包裹/链接编辑计划，
 * 避免为了取选中文本或相邻标记而把整篇长文档复制成字符串。
 */
function computeInlineEditInWindow(
  doc: EditorState['doc'],
  from: number,
  to: number,
  marker: string | null,
): TextEditPlan {
  const winFrom = Math.max(0, from - INLINE_EDIT_WINDOW_MARGIN);
  const winTo = Math.min(doc.length, to + INLINE_EDIT_WINDOW_MARGIN);
  const windowText = doc.sliceString(winFrom, winTo);
  const relFrom = from - winFrom;
  const relTo = to - winFrom;
  const plan = marker === null
    ? computeLinkWrapEdit(windowText, relFrom, relTo)
    : computeInlineWrapEdit(windowText, relFrom, relTo, marker);
  if (winFrom === 0) return plan;
  return {
    from: plan.from + winFrom,
    to: plan.to + winFrom,
    insert: plan.insert,
    selectionFrom: plan.selectionFrom + winFrom,
    selectionTo: plan.selectionTo + winFrom,
  };
}

function createSelectionBubbleTooltip(state: EditorState): Tooltip | null {
  const main = state.selection.main;
  if (state.readOnly || main.from >= main.to || main.to - main.from > 300) {
    return null;
  }
  // 只切出选区文本，避免在每次光标移动/编辑时对整篇长文档执行 toString()
  const selected = state.doc.sliceString(main.from, main.to);
  if (!shouldShowSelectionBubble(0, selected.length, selected, false)) {
    return null;
  }
  return {
    pos: main.from,
    end: main.to,
    above: true,
    strictSide: false,
    arrow: false,
    create(view) {
      const dom = document.createElement('div');
      dom.className = 'cm6-live-bubble-toolbar';
      dom.setAttribute('role', 'toolbar');
      dom.setAttribute('aria-label', '快捷格式工具栏');

      for (const action of CM6_BUBBLE_ACTIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cm6-live-bubble-btn cm6-live-bubble-btn-${action.id}`;
        btn.textContent = action.label;
        btn.title = action.title;
        btn.addEventListener('mousedown', (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (view.state.readOnly) return;
          const sel = view.state.selection.main;
          const plan = computeInlineEditInWindow(
            view.state.doc,
            sel.from,
            sel.to,
            action.kind === 'link' ? null : (action.marker ?? '**'),
          );
          view.dispatch({
            changes: { from: plan.from, to: plan.to, insert: plan.insert },
            selection: { anchor: plan.selectionFrom, head: plan.selectionTo },
            scrollIntoView: true,
          });
          view.focus();
        });
        dom.appendChild(btn);
      }

      return { dom };
    },
  };
}

const cm6SelectionBubbleField = StateField.define<Tooltip | null>({
  create: createSelectionBubbleTooltip,
  update(tooltip, tr) {
    if (tr.docChanged || tr.selection) {
      return createSelectionBubbleTooltip(tr.state);
    }
    return tooltip;
  },
  provide: (field) => showTooltip.from(field),
});

function wikiLinkCompletions(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(/\[\[[^\]\r\n]*/);
  if (!match) return null;
  const query = match.text.slice(2).trim();
  const activePath = useAppStore.getState().currentFile ?? undefined;
  const notes = knowledgeIndexService.suggest(query, activePath).slice(0, 20);
  if (notes.length === 0) return null;
  return {
    from: match.from + 2,
    options: notes.map((note) => ({
      label: note.title,
      detail: note.tags.slice(0, 2).map((tag) => `#${tag}`).join(' '),
      apply: `${note.title}]]`,
    })),
  };
}

function buildMarkdownFoldExtension(enabled: boolean): Extension {
  if (!enabled) return [];
  // foldGutter 在每次视口变化/文档变更后会为每个可视行调用 foldService。
  // 按不可变 Text 实例缓存整篇文档全部行的折叠范围，使单次视口滚动只做 O(1) 查询，
  // 文档变化后 Text 引用改变自动重新计算一次（O(行数) 单趟扫描）。
  const foldRangeCache = new WeakMap<EditorState['doc'], readonly (FoldRange | null)[]>();
  const markdownFoldService = foldService.of((state, lineStart) => {
    const doc = state.doc;
    let ranges = foldRangeCache.get(doc);
    if (!ranges) {
      ranges = computeAllMarkdownFoldRanges(collectDocLines(doc));
      foldRangeCache.set(doc, ranges);
    }
    return ranges[doc.lineAt(lineStart).number - 1] ?? null;
  });

  return [
    markdownFoldService,
    codeFolding({ placeholderText: '… 已折叠' }),
    foldGutter({
      markerDOM(open) {
        const span = document.createElement('span');
        span.className = `cm6-live-fold-marker ${open ? 'is-open' : 'is-closed'}`;
        span.textContent = open ? '▾' : '▸';
        span.title = open ? '折叠此区块' : '展开此区块';
        return span;
      },
    }),
  ];
}

function makeInlineWrapCommand(marker: string) {
  return (view: EditorView): boolean => {
    if (view.state.readOnly) return false;
    const main = view.state.selection.main;
    const plan = computeInlineEditInWindow(view.state.doc, main.from, main.to, marker);
    view.dispatch({
      changes: { from: plan.from, to: plan.to, insert: plan.insert },
      selection: { anchor: plan.selectionFrom, head: plan.selectionTo },
      scrollIntoView: true,
    });
    return true;
  };
}

function isRangeActiveInSelections(
  from: number,
  to: number,
  selections: readonly { from: number; to: number }[],
): boolean {
  for (const sel of selections) {
    if (from <= sel.to && sel.from <= to) return true;
  }
  return false;
}

type LiveBlockOp = Extract<
  LiveDecorationOp,
  { kind: 'block-math' | 'table' | 'mermaid' | 'wiki-embed' | 'toc' }
>;

interface LiveBlockFieldValue {
  decos: DecorationSet;
  blocks: readonly LiveBlockOp[];
}

/**
 * 跨行块级实时预览（Table / Mermaid / Block KaTeX / Wiki Embed）由 CM6 StateField 承载，支持真正的多行块级替换。
 *
 * 性能要点（长文档优化）：
 * - 文档变更时才用轻量块级扫描器重算块列表（跳过我行内解析与标题/引用/任务等全部行内规则）；
 * - 选区变化只在已有块列表中比较「激活状态」是否变化，未变化直接复用旧 StateField 值；
 * - 全文 `doc.toString()` 按需延迟获取（仅 TOC 与 Wiki 嵌入需要），不随编辑/滚动无谓复制。
 */
function buildLiveBlockField(livePreview: boolean, themeKey: 'dark' | 'default') {
  const scanBlocks = (state: EditorState): LiveBlockOp[] => {
    if (!livePreview) return [];
    return computeLivePreviewBlockOps(collectDocLines(state.doc), [], {
      livePreview: true,
      composing: false,
    }) as LiveBlockOp[];
  };

  const buildDecos = (
    state: EditorState,
    blocks: readonly LiveBlockOp[],
    selections: readonly { from: number; to: number }[],
  ): DecorationSet => {
    if (blocks.length === 0) return Decoration.none;
    let docText: string | undefined;
    const getDocText = () => {
      if (docText === undefined) docText = state.doc.toString();
      return docText;
    };
    const decos: Range<Decoration>[] = [];
    for (const op of blocks) {
      if (isRangeActiveInSelections(op.from, op.to, selections)) continue;
      if (op.kind === 'block-math') {
        decos.push(
          Decoration.replace({
            widget: new MathWidget(op.latex, true, op.from),
            block: true,
          }).range(op.from, op.to),
        );
      } else if (op.kind === 'table') {
        decos.push(
          Decoration.replace({
            widget: new TableWidget(op.table, op.from, op.to),
            block: true,
          }).range(op.from, op.to),
        );
      } else if (op.kind === 'mermaid') {
        decos.push(
          Decoration.replace({
            widget: new MermaidWidget(op.code, op.from, themeKey),
            block: true,
          }).range(op.from, op.to),
        );
      } else if (op.kind === 'wiki-embed') {
        decos.push(
          Decoration.replace({
            widget: new WikiEmbedWidget(op.target, op.anchor, op.alias, op.from, getDocText),
            block: true,
          }).range(op.from, op.to),
        );
      } else if (op.kind === 'toc') {
        const headings = parseMarkdownHeadings(getDocText());
        decos.push(
          Decoration.replace({
            widget: new TocWidget(headings, op.from),
            block: true,
          }).range(op.from, op.to),
        );
      }
    }
    return Decoration.set(decos, true);
  };

  return StateField.define<LiveBlockFieldValue>({
    create(state) {
      const blocks = scanBlocks(state);
      return {
        blocks,
        decos: buildDecos(
          state,
          blocks,
          state.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
        ),
      };
    },
    update(value, tr) {
      if (tr.docChanged) {
        const blocks = scanBlocks(tr.state);
        return {
          blocks,
          decos: buildDecos(
            tr.state,
            blocks,
            tr.state.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
          ),
        };
      }
      if (tr.selection && value.blocks.length > 0) {
        let activeChanged = false;
        for (const op of value.blocks) {
          const wasActive = isRangeActiveInSelections(op.from, op.to, tr.startState.selection.ranges);
          const nowActive = isRangeActiveInSelections(op.from, op.to, tr.state.selection.ranges);
          if (wasActive !== nowActive) {
            activeChanged = true;
            break;
          }
        }
        if (!activeChanged) return value;
        return {
          blocks: value.blocks,
          decos: buildDecos(
            tr.state,
            value.blocks,
            tr.state.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
          ),
        };
      }
      return value;
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decos),
  });
}

/** 视口级单行/行内实时预览（标题、粗斜体、高亮、链接、图片、任务框、行内公式、Focus Mode）。 */
function buildLivePreviewPlugin(livePreview: boolean, focusMode: FocusMode) {
  const computeForView = (view: EditorView): DecorationSet => {
    const doc = view.state.doc;
    const selections = view.state.selection.ranges.map((r) => ({ from: r.from, to: r.to }));
    const visibleLines = new Map<number, LineSlice>();

    for (const range of view.visibleRanges) {
      const startLine = Math.max(1, doc.lineAt(range.from).number - 12);
      const endLine = Math.min(doc.lines, doc.lineAt(range.to).number + 12);
      for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
        if (visibleLines.has(lineNo)) continue;
        const line = doc.line(lineNo);
        visibleLines.set(lineNo, {
          number: line.number,
          from: line.from,
          to: line.to,
          text: line.text,
        });
      }
    }

    const sortedLines = Array.from(visibleLines.values()).sort((a, b) => a.number - b.number);
    const fullText = focusMode !== 'off' ? doc.toString() : undefined;
    const ops = computeLivePreviewOps(sortedLines, selections, {
      livePreview,
      composing: view.composing,
      focusMode,
      fullText,
    });

    const decos: Range<Decoration>[] = [];
    for (const op of ops) {
      if (isBlockReplaceOp(op)) continue;
      switch (op.kind) {
        case 'line':
          decos.push(Decoration.line({ class: op.className }).range(op.from));
          break;
        case 'hide':
          if (op.from < op.to) {
            decos.push(Decoration.replace({}).range(op.from, op.to));
          }
          break;
        case 'mark':
          if (op.from < op.to) {
            decos.push(
              Decoration.mark({
                class: op.className,
                ...(op.attrs ? { attributes: op.attrs } : {}),
              }).range(op.from, op.to),
            );
          }
          break;
        case 'callout-badge':
          decos.push(
            Decoration.replace({
              widget: new CalloutBadgeWidget(op.calloutType),
            }).range(op.from, op.to),
          );
          break;
        case 'checkbox':
          decos.push(
            Decoration.replace({
              widget: new CheckboxWidget(op.checked, op.bracketPos),
            }).range(op.from, op.to),
          );
          break;
        case 'hr':
          decos.push(
            Decoration.replace({
              widget: new HrWidget(),
            }).range(op.from, op.to),
          );
          break;
        case 'inline-math':
          decos.push(
            Decoration.replace({
              widget: new MathWidget(op.latex, false),
            }).range(op.from, op.to),
          );
          break;
        case 'image':
          decos.push(
            Decoration.replace({
              widget: new ImageWidget(op.alt, op.src, op.from),
            }).range(op.from, op.to),
          );
          break;
        case 'code-header':
          decos.push(
            Decoration.replace({
              widget: new CodeFenceHeaderWidget(op.lang, op.code, op.from),
            }).range(op.from, op.to),
          );
          break;
      }
    }

    return Decoration.set(decos, true);
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = computeForView(view);
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged
          || update.selectionSet
          || update.viewportChanged
          || update.focusChanged
          || update.transactions.some((tr) => tr.isUserEvent('input'))
        ) {
          this.decorations = computeForView(update.view);
        }
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
    },
  );
}

export function Cm6LiveEditor() {
  const activeTabId = useAppStore((state) => state.activeTabId);
  const content = useAppStore((state) => state.content);
  const settings = useAppStore((state) => state.settings);
  const isReadOnly = useAppStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.readOnly === true);

  const [livePreview, setLivePreview] = useState(true);
  const [vimStatus, setVimStatus] = useState('');
  const [mermaidTheme, setMermaidTheme] = useState<'dark' | 'default'>(() => (isDarkDocumentTheme() ? 'dark' : 'default'));

  // 监听文档根元素 data-theme 变化，切明暗主题时自动用对应配色重绘 Mermaid
  useEffect(() => {
    const syncTheme = () => {
      setMermaidTheme(isDarkDocumentTheme() ? 'dark' : 'default');
    };
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const revisionRef = useRef(0);
  const syncingFromStoreRef = useRef(false);
  // 记录最近一次由编辑器自身推送到 store 的文本，避免外部同步副作用对长文档重复 toString() 比对
  const lastPushedContentRef = useRef<string | null>(null);
  const selectionListenersRef = useRef(new Set<(selection: EditorSelectionRange) => void>());
  const reviewKeyListenersRef = useRef(new Set<(event: GhostKeyEvent) => boolean>());

  const compartmentsRef = useRef<{
    livePreview: Compartment;
    liveBlocks: Compartment;
    folding: Compartment;
    readOnly: Compartment;
    vim: Compartment;
    typewriter: Compartment;
  } | null>(null);

  const focusMode: FocusMode = settings.editor.focus_mode ?? 'off';
  const vimEnabled = settings.editor.vim_mode === true;
  const typewriterEnabled = settings.editor.typewriter === true;
  const foldingEnabled = settings.editor.fold_headings !== false;
  const readableLineLength = settings.editor.readable_line_length !== false;
  const lineWidthPercent = typeof settings.editor.line_width === 'number' && settings.editor.line_width >= 40 && settings.editor.line_width <= 100
    ? settings.editor.line_width
    : 80;

  const shellStyle = useMemo<CSSProperties>(() => ({
    '--cm6-content-max-width': readableLineLength ? `${lineWidthPercent}%` : '100%',
  } as CSSProperties), [readableLineLength, lineWidthPercent]);

  // 1. 挂载唯一 CM6 实例（仅在切换标签页时重建，Live/Source 切换全程零卸载）
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const liveComp = new Compartment();
    const liveBlocksComp = new Compartment();
    const foldingComp = new Compartment();
    const readOnlyComp = new Compartment();
    const vimComp = new Compartment();
    const typewriterComp = new Compartment();
    compartmentsRef.current = {
      livePreview: liveComp,
      liveBlocks: liveBlocksComp,
      folding: foldingComp,
      readOnly: readOnlyComp,
      vim: vimComp,
      typewriter: typewriterComp,
    };

    const initialDoc = useAppStore.getState().content;

    const openWikiOrExternal = EditorView.domEventHandlers({
      mousedown(event) {
        const target = event.target as HTMLElement | null;
        if (!target) return false;

        const wikiEl = target.closest<HTMLElement>('[data-wiki-target]');
        if (wikiEl && (event.ctrlKey || event.metaKey || event.altKey)) {
          const rawTarget = wikiEl.getAttribute('data-wiki-target') ?? '';
          if (rawTarget) {
            event.preventDefault();
            const match = knowledgeIndexService.suggest(rawTarget)[0];
            if (match?.path) {
              void useAppStore.getState().openFile(match.path);
            }
            return true;
          }
        }

        const linkEl = target.closest<HTMLElement>('[data-href]');
        if (linkEl && (event.ctrlKey || event.metaKey)) {
          const href = linkEl.getAttribute('data-href') ?? '';
          if (/^https?:\/\//i.test(href)) {
            event.preventDefault();
            window.open(href, '_blank', 'noopener,noreferrer');
            return true;
          }
        }
        return false;
      },
      paste(event, view) {
        if (view.state.readOnly) return false;
        const main = view.state.selection.main;
        if (main.empty) return false;
        const pasted = event.clipboardData?.getData('text/plain') ?? '';
        const selected = view.state.doc.sliceString(main.from, main.to);
        const plan = computeSmartUrlPasteEditForSelection(selected, main.from, main.to, pasted);
        if (!plan) return false;
        event.preventDefault();
        view.dispatch({
          changes: { from: plan.from, to: plan.to, insert: plan.insert },
          selection: { anchor: plan.selectionFrom, head: plan.selectionTo },
          scrollIntoView: true,
        });
        return true;
      },
      keydown(event) {
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'e') {
          event.preventDefault();
          setLivePreview((prev) => !prev);
          return true;
        }
        if (reviewKeyListenersRef.current.size === 0) return false;
        const payload: GhostKeyEvent = {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          isComposing: event.isComposing,
        };
        for (const listener of reviewKeyListenersRef.current) {
          if (listener(payload)) {
            event.preventDefault();
            return true;
          }
        }
        return false;
      },
    });

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !syncingFromStoreRef.current) {
        revisionRef.current += 1;
        const nextText = update.state.doc.toString();
        lastPushedContentRef.current = nextText;
        useAppStore.getState().setContent(nextText);
      }
      if (update.selectionSet || update.docChanged) {
        const main = update.state.selection.main;
        const payload: EditorSelectionRange = {
          from: main.from,
          to: main.to,
          empty: main.empty,
        };
        for (const listener of selectionListenersRef.current) {
          listener(payload);
        }
      }
    });

    const initialReadOnly = useAppStore.getState().tabs.find((t) => t.id === activeTabId)?.readOnly === true;
    const initialSettings = useAppStore.getState().settings.editor;
    const initialFocus: FocusMode = initialSettings.focus_mode ?? 'off';

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        bracketMatching(),
        indentOnInput(),
        EditorView.lineWrapping,
        markdown(),
        zeditorCm6Theme,
        zeditorCm6Highlight,
        cm6InlineReviewField,
        cm6SelectionBubbleField,
        placeholder('开始输入 Markdown（输入 / 唤起斜杠命令，Ctrl/Cmd+Shift+E 热切换源码）…'),
        autocompletion({
          override: [wikiLinkCompletions],
          icons: false,
        }),
        keymap.of([
          { key: 'Mod-b', run: makeInlineWrapCommand('**') },
          { key: 'Mod-i', run: makeInlineWrapCommand('*') },
          { key: 'Mod-e', run: makeInlineWrapCommand('`') },
          { key: 'Mod-Shift-h', run: makeInlineWrapCommand('==') },
          { key: 'Mod-Shift-x', run: makeInlineWrapCommand('~~') },
          { key: 'Alt-ArrowUp', run: moveLineUp },
          { key: 'Alt-ArrowDown', run: moveLineDown },
          indentWithTab,
          ...foldKeymap,
          ...defaultKeymap,
          ...guardedHistoryKeymap,
          ...guardedSearchKeymap,
        ]),
        cm6ListEnterExtension(),
        cm6SlashMenuExtension(),
        liveComp.of(buildLivePreviewPlugin(true, initialFocus)),
        liveBlocksComp.of(buildLiveBlockField(true, isDarkDocumentTheme() ? 'dark' : 'default')),
        foldingComp.of(buildMarkdownFoldExtension(initialSettings.fold_headings !== false)),
        readOnlyComp.of([
          EditorState.readOnly.of(initialReadOnly),
          EditorView.editable.of(!initialReadOnly),
        ]),
        vimComp.of([]),
        typewriterComp.of([]),
        openWikiOrExternal,
        updateListener,
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    const controller = createCm6EditorController(view, {
      tabId: activeTabId,
      getRevision: () => revisionRef.current,
      subscribeSelection: (listener) => {
        selectionListenersRef.current.add(listener);
        return () => {
          selectionListenersRef.current.delete(listener);
        };
      },
      subscribeReviewKeyDown: (listener) => {
        reviewKeyListenersRef.current.add(listener);
        return () => {
          reviewKeyListenersRef.current.delete(listener);
        };
      },
    });
    useAppStore.getState().setEditorView(controller);

    return () => {
      if (useAppStore.getState().editorView === controller) {
        useAppStore.getState().setEditorView(null);
      }
      view.destroy();
      viewRef.current = null;
      compartmentsRef.current = null;
    };
  }, [activeTabId]);

  // 2. 外部修改（保存重载、AI 替换、撤销等）同步回 CM6 文档
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (content === lastPushedContentRef.current) return;
    const current = view.state.doc.toString();
    if (current === content) {
      lastPushedContentRef.current = content;
      return;
    }
    syncingFromStoreRef.current = true;
    try {
      revisionRef.current += 1;
      const head = Math.min(view.state.selection.main.head, content.length);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
        selection: { anchor: head, head },
      });
      lastPushedContentRef.current = content;
    } finally {
      syncingFromStoreRef.current = false;
    }
  }, [content]);

  // 3. Compartment 热切换：Live Preview ↔ Source + Focus Mode + 主题同步（< 2ms，不丢撤销栈）
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: comps.livePreview.reconfigure(buildLivePreviewPlugin(livePreview, focusMode)),
    });
  }, [livePreview, focusMode]);

  // 3.1 Compartment 热切换：块级实时预览（仅随 Live Preview 开关与 Mermaid 主题变化重建，Focus Mode 不触发）
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: comps.liveBlocks.reconfigure(buildLiveBlockField(livePreview, mermaidTheme)),
    });
  }, [livePreview, mermaidTheme]);

  // 4. Compartment 热切换：标题与代码块折叠
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: comps.folding.reconfigure(buildMarkdownFoldExtension(foldingEnabled)),
    });
  }, [foldingEnabled]);

  // 5. Compartment 热切换：只读锁定
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: comps.readOnly.reconfigure([
        EditorState.readOnly.of(isReadOnly),
        EditorView.editable.of(!isReadOnly),
      ]),
    });
  }, [isReadOnly]);

  // 5. Compartment 热切换：打字机居中滚动
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    const ext: Extension = typewriterEnabled
      ? EditorView.updateListener.of((update) => {
        if (update.selectionSet && !update.view.composing) {
          const head = update.state.selection.main.head;
          update.view.dispatch({
            effects: EditorView.scrollIntoView(head, { y: 'center' }),
          });
        }
      })
      : [];
    view.dispatch({
      effects: comps.typewriter.reconfigure(ext),
    });
  }, [typewriterEnabled]);

  // 6. Compartment 热切换：零依赖自研 Vim 状态机
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    if (!vimEnabled) {
      view.dispatch({ effects: comps.vim.reconfigure([]) });
      return;
    }
    const vimExt = createCm6VimExtension({
      onStatusChange: (status) => setVimStatus(status),
      onExCommand: (effect) => {
        const store = useAppStore.getState();
        switch (effect.command) {
          case 'save':
            if (store.currentFile) void store.saveFile(store.currentFile);
            break;
          case 'close':
            if (store.activeTabId) store.closeTab(store.activeTabId);
            break;
          case 'save-close':
            if (store.currentFile) {
              void store.saveFile(store.currentFile).then(() => {
                if (store.activeTabId) store.closeTab(store.activeTabId);
              });
            }
            break;
          case 'toggle-readonly':
            if (store.activeTabId) {
              const currentRo = store.tabs.find((t) => t.id === store.activeTabId)?.readOnly === true;
              const desired = effect.value ?? !currentRo;
              if (desired !== currentRo) store.toggleTabReadOnly(store.activeTabId);
            }
            break;
          case 'focus-mode': {
            const latest = store.settings;
            const next = nextFocusMode(latest.editor.focus_mode);
            void store.saveSettings({
              ...latest,
              editor: { ...latest.editor, focus_mode: next },
            });
            break;
          }
        }
      },
    });
    view.dispatch({ effects: comps.vim.reconfigure(vimExt) });
  }, [vimEnabled, isReadOnly]);

  const kbNotesCount = useKnowledgeStore((state) => {
    void state.revision;
    return knowledgeIndexService.all().length;
  });

  return (
    <div className="cm6-live-shell" style={shellStyle} data-cm6-mode={livePreview ? 'live' : 'source'}>
      <div className="cm6-live-header" role="toolbar" aria-label="CodeMirror 6 实时预览控制条">
        <div className="cm6-live-header-left">
          <span className="cm6-live-badge">
            <AppIcon name="sparkles" size={12} />
            <span>CM6 统一内核（实验）</span>
          </span>
          {isReadOnly && (
            <span className="cm6-live-vim-pill">
              <AppIcon name="lock" size={11} /> 只读
            </span>
          )}
          {vimEnabled && vimStatus && (
            <span className="cm6-live-vim-pill" title="内置轻量 Vim 状态">{vimStatus}</span>
          )}
        </div>
        <div className="cm6-live-header-right">
          {kbNotesCount > 0 && (
            <span title="支持输入 [[ 触发知识库双链补全，Ctrl/Cmd+点击跳转">
              [[ 双链就绪（{kbNotesCount}）
            </span>
          )}
          <div className="cm6-live-mode-switch" role="group" aria-label="实时预览与源码热切换">
            <button
              type="button"
              className={`cm6-live-mode-btn ${livePreview ? 'is-active' : ''}`}
              aria-pressed={livePreview}
              title="实时预览模式 (Ctrl/Cmd+Shift+E)"
              onClick={() => setLivePreview(true)}
            >
              实时预览
            </button>
            <button
              type="button"
              className={`cm6-live-mode-btn ${!livePreview ? 'is-active' : ''}`}
              aria-pressed={!livePreview}
              title="纯源码视图 (Ctrl/Cmd+Shift+E)"
              onClick={() => setLivePreview(false)}
            >
              源码视图
            </button>
          </div>
        </div>
      </div>
      <div className="cm6-live-host" ref={hostRef} />
    </div>
  );
}
