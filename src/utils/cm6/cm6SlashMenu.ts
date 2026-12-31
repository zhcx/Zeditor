/**
 * cm6SlashMenu — CodeMirror 6 实验版的「/」斜杠命令菜单（自绘 Tooltip）。
 *
 * 交互模型（参考 Raycast / Linear / Notion / Obsidian 的最佳实践）：
 * - 编辑器内输入 `/` 或 `/关键词` 时，在光标附近弹出双栏命令面板；
 * - 左栏为分组命令列表（最近使用 / 搜索匹配 / 标题 / 列表 / 块级 / 提示块 / 媒体 / 插入），
 *   支持中文、英文、拼音关键词与模糊匹配，命中片段高亮；
 * - 右栏为当前高亮命令的「效果预览」、语法、说明与标签；
 * - ↑/↓ 选择、PageUp/PageDown 翻页、Enter/Tab 插入、Esc 关闭；
 * - 鼠标悬停同步高亮（不抢焦点），点击插入（mousedown preventDefault 保持编辑焦点）。
 *
 * 实现上状态保存在 StateField 中，通过 showTooltip facet 驱动 TooltipView，
 * 避免在编辑器 DOM 内手写绝对定位浮层，从而自动跟随光标滚动与视口位置。
 */
import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  showTooltip,
  type Tooltip,
  type TooltipView,
  type ViewUpdate,
} from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import {
  buildSlashMenuSections,
  buildSlashReplacement,
  loadRecentSlashCommands,
  matchSlashCommandTrigger,
  rememberSlashCommand,
  splitHighlightSegments,
  CM6_SLASH_GROUP_LABELS,
  type Cm6SlashCommand,
  type Cm6SlashMenuSection,
} from './cm6SlashCommands';
import { resolveListEnter } from './cm6ListEditing';
import { buildSlashPreviewElement, createSlashIconElement, createSlashUiIcon } from './cm6SlashMenuPreview';

/* -------------------------------------------------------------------------- */
/* 菜单状态                                                                    */
/* -------------------------------------------------------------------------- */

export interface Cm6SlashMenuState {
  /** `/` 在文档中的偏移量（替换起点 / Tooltip 锚点） */
  from: number;
  /** 光标所在偏移量（替换终点） */
  to: number;
  /** 光标所在行的起始偏移量 */
  lineFrom: number;
  /** 触发后的查询关键词（不含 `/`） */
  query: string;
  /** 分组后的分区 */
  sections: Cm6SlashMenuSection[];
  /** 扁平化后的全部命令，activeIndex 指向此数组 */
  items: Cm6SlashCommand[];
  /** 当前高亮项下标 */
  activeIndex: number;
}

interface SlashMenuFieldValue {
  menu: Cm6SlashMenuState | null;
  /** 被 Esc 关闭的触发位；同一位置继续输入不重新弹出，直到删除或更换触发位 */
  suppressedFrom: number | null;
  recentIds: string[];
}

const slashMenuSetActiveEffect = StateEffect.define<{ index: number; scroll: boolean }>();
const slashMenuDismissEffect = StateEffect.define<{ from: number | null }>();
const slashMenuRememberEffect = StateEffect.define<string[]>();

const SUPPRESSED_NODE_RE = /Code|HTML|URL|Comment|Autolink|Link|Image|ProcessingInstruction/;
const CODE_LIKE_NODE_RE = /Code|HTML|Comment|ProcessingInstruction/;
const CM6_SLASH_PAGE_STEP = 5;

interface SyntaxNodeLike {
  name: string;
  parent: SyntaxNodeLike | null;
}

function wrapIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}

function isSlashSuppressed(state: EditorState, pos: number): boolean {
  let node: SyntaxNodeLike | null = syntaxTree(state).resolveInner(Math.min(pos + 1, state.doc.length), 1);
  while (node) {
    if (SUPPRESSED_NODE_RE.test(node.name)) return true;
    node = node.parent;
  }
  return false;
}

function isInsideCodeLike(state: EditorState, pos: number): boolean {
  let node: SyntaxNodeLike | null = syntaxTree(state).resolveInner(Math.min(pos + 1, state.doc.length), 1);
  while (node) {
    if (CODE_LIKE_NODE_RE.test(node.name)) return true;
    node = node.parent;
  }
  return false;
}

function computeSlashMenu(state: EditorState, recentIds: readonly string[]): Cm6SlashMenuState | null {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const pos = sel.head;
  const line = state.doc.lineAt(pos);
  const before = state.doc.sliceString(line.from, pos);
  const match = matchSlashCommandTrigger(before);
  if (!match) return null;
  const from = line.from + match.triggerOffsetInLine;
  if (isSlashSuppressed(state, from)) return null;
  const sections = buildSlashMenuSections(match.query, recentIds);
  const items = sections.flatMap((section) => section.items);
  return { from, to: pos, lineFrom: line.from, query: match.query, sections, items, activeIndex: 0 };
}

const slashMenuField = StateField.define<SlashMenuFieldValue>({
  create() {
    return { menu: null, suppressedFrom: null, recentIds: loadRecentSlashCommands() };
  },
  update(value, tr) {
    let next: Cm6SlashMenuState | null;
    let suppressedFrom = value.suppressedFrom;
    let recentIds = value.recentIds;

    for (const effect of tr.effects) {
      if (effect.is(slashMenuRememberEffect)) recentIds = effect.value;
    }

    if (tr.docChanged || tr.selection) {
      next = computeSlashMenu(tr.state, recentIds);
      if (next && suppressedFrom !== null) {
        if (next.from === suppressedFrom) {
          // 仍停留在被关闭的同一触发位：保持关闭
          next = null;
        } else {
          suppressedFrom = null;
        }
      } else if (!next) {
        suppressedFrom = null;
      }
    } else {
      next = value.menu;
    }

    for (const effect of tr.effects) {
      if (effect.is(slashMenuSetActiveEffect)) {
        if (next && next.items.length > 0) {
          next = { ...next, activeIndex: wrapIndex(effect.value.index, next.items.length) };
        }
      } else if (effect.is(slashMenuDismissEffect)) {
        suppressedFrom = effect.value.from ?? next?.from ?? suppressedFrom;
        next = null;
      }
    }

    return { menu: next, suppressedFrom, recentIds };
  },
  provide: (field) =>
    showTooltip.compute([field], (state): Tooltip | null => {
      const menu = state.field(field).menu;
      if (!menu) return null;
      return {
        pos: menu.from,
        end: menu.from,
        above: false,
        strictSide: false,
        arrow: false,
        create: createSlashMenuTooltip,
      };
    }),
});

/* -------------------------------------------------------------------------- */
/* 状态读取与命令执行                                                           */
/* -------------------------------------------------------------------------- */

function readSlashMenu(view: EditorView): Cm6SlashMenuState | null {
  return view.state.field(slashMenuField, false)?.menu ?? null;
}

function readRecentIds(view: EditorView): string[] {
  return view.state.field(slashMenuField, false)?.recentIds ?? [];
}

function dismissSlashMenu(view: EditorView): void {
  const menu = readSlashMenu(view);
  if (!menu) return;
  view.dispatch({ effects: slashMenuDismissEffect.of({ from: menu.from }) });
}

function applySlashCommand(view: EditorView, command: Cm6SlashCommand): void {
  const state = view.state;
  if (!readSlashMenu(view)) return;
  const sel = state.selection.main;
  if (!sel.empty) return;
  const line = state.doc.lineAt(sel.head);
  const lineBefore = state.doc.sliceString(line.from, sel.head);
  const trigger = matchSlashCommandTrigger(lineBefore);
  const menu = readSlashMenu(view);
  const slashFrom = trigger ? line.from + trigger.triggerOffsetInLine : (menu?.from ?? sel.head);
  const replacement = buildSlashReplacement(lineBefore, line.from, slashFrom, sel.head, command);
  const recentIds = rememberSlashCommand(command.id, readRecentIds(view));
  view.dispatch({
    changes: { from: replacement.from, to: replacement.to, insert: replacement.insert },
    selection: { anchor: replacement.cursor },
    effects: slashMenuRememberEffect.of(recentIds),
    scrollIntoView: true,
    userEvent: 'input',
  });
}

/* -------------------------------------------------------------------------- */
/* 键盘交互                                                                     */
/* -------------------------------------------------------------------------- */

function moveSlashActive(view: EditorView, delta: number): boolean {
  const menu = readSlashMenu(view);
  if (!menu || menu.items.length === 0) return false;
  const next = wrapIndex(menu.activeIndex + delta, menu.items.length);
  view.dispatch({ effects: slashMenuSetActiveEffect.of({ index: next, scroll: true }) });
  return true;
}

function jumpSlashActive(view: EditorView, delta: number): boolean {
  const menu = readSlashMenu(view);
  if (!menu || menu.items.length === 0) return false;
  const next = Math.min(menu.items.length - 1, Math.max(0, menu.activeIndex + delta));
  view.dispatch({ effects: slashMenuSetActiveEffect.of({ index: next, scroll: true }) });
  return true;
}

function acceptSlashActive(view: EditorView): boolean {
  const menu = readSlashMenu(view);
  if (!menu) return false;
  if (menu.items.length === 0) return true;
  const command = menu.items[menu.activeIndex];
  if (command) applySlashCommand(view, command);
  return true;
}

/**
 * 列表自动续写 / 退出（Enter 在未使用 `/` 菜单、且不在代码块内时生效）：
 * - `- item` / `1. item` / `- [ ] task` / `> quote` 回车后自动续写对应前缀；
 * - 空列表项再回车则清除前缀退出列表；
 * - 有序列表自动递增（如 `2. ` → `3. `）。
 */
function handleListEnter(view: EditorView): boolean {
  if (view.composing) return false;
  if (readSlashMenu(view)) return false;
  const state = view.state;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  const lineText = state.doc.sliceString(line.from, line.to);
  const cursorInLine = sel.head - line.from;
  if (isInsideCodeLike(state, sel.head)) return false;
  const resolution = resolveListEnter(lineText, cursorInLine);
  if (!resolution) return false;
  if (resolution.kind === 'continue') {
    view.dispatch({
      changes: { from: line.from + resolution.from, to: line.from + resolution.to, insert: resolution.insert },
      selection: { anchor: line.from + resolution.caret },
      scrollIntoView: true,
      userEvent: 'input',
    });
    return true;
  }
  view.dispatch({
    changes: { from: line.from + resolution.from, to: line.from + resolution.to, insert: resolution.insert },
    selection: { anchor: line.from + resolution.caret },
    scrollIntoView: true,
    userEvent: 'delete',
  });
  return true;
}

const slashMenuKeymap = Prec.highest(
  keymap.of([
      { key: 'ArrowDown', run: (view) => (readSlashMenu(view) ? moveSlashActive(view, 1) : false) },
      { key: 'ArrowUp', run: (view) => (readSlashMenu(view) ? moveSlashActive(view, -1) : false) },
      { key: 'PageDown', run: (view) => (readSlashMenu(view) ? jumpSlashActive(view, CM6_SLASH_PAGE_STEP) : false) },
      { key: 'PageUp', run: (view) => (readSlashMenu(view) ? jumpSlashActive(view, -CM6_SLASH_PAGE_STEP) : false) },
      {
        key: 'Enter',
        run: (view) => {
          if (view.composing) return false;
          if (!readSlashMenu(view)) return false;
          return acceptSlashActive(view);
        },
      },
      {
        key: 'Tab',
        run: (view) => {
          if (!readSlashMenu(view)) return false;
          return acceptSlashActive(view);
        },
      },
      {
        key: 'Escape',
        run: (view) => {
          if (!readSlashMenu(view)) return false;
          dismissSlashMenu(view);
          return true;
        },
      },
  ]),
);

/* -------------------------------------------------------------------------- */
/* TooltipView                                                                 */
/* -------------------------------------------------------------------------- */

function el(doc: Document, tag: string, className?: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createKeyHint(doc: Document, keys: readonly string[], label: string): HTMLElement {
  const hint = el(doc, 'span', 'cm6-slash-keyhint');
  for (const key of keys) hint.append(el(doc, 'kbd', 'cm6-slash-kbd', key));
  hint.append(el(doc, 'span', 'cm6-slash-keyhint-label', label));
  return hint;
}

class SlashMenuTooltipView implements TooltipView {
  readonly dom: HTMLElement;
  readonly resize = false;

  private readonly view: EditorView;
  private readonly doc: Document;
  private readonly listEl: HTMLElement;
  private readonly previewEl: HTMLElement;
  private readonly previewStageEl: HTMLElement;
  private readonly previewMetaEl: HTMLElement;
  private readonly queryEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private lastFrom = -1;
  private lastQuery: string | null = null;
  private mounted = false;

  constructor(view: EditorView) {
    this.view = view;
    const doc = view.dom.ownerDocument;
    this.doc = doc;

    this.dom = doc.createElement('div');
    this.dom.className = 'cm6-slash-panel';
    this.dom.setAttribute('role', 'dialog');
    this.dom.setAttribute('aria-label', '插入内容');

    /* 顶栏：品牌标识 + 查询回显 + 结果计数 */
    const top = el(doc, 'div', 'cm6-slash-top');
    const badge = el(doc, 'span', 'cm6-slash-top-badge');
    badge.append(createSlashUiIcon('sparkle', doc));
    this.queryEl = el(doc, 'span', 'cm6-slash-top-query');
    this.countEl = el(doc, 'span', 'cm6-slash-top-count');
    top.append(
      badge,
      el(doc, 'span', 'cm6-slash-top-title', '插入内容'),
      el(doc, 'span', 'cm6-slash-top-divider'),
      this.queryEl,
      this.countEl,
    );

    /* 主体：左列表 + 右预览 */
    const body = el(doc, 'div', 'cm6-slash-body');
    const listCol = el(doc, 'div', 'cm6-slash-list-col');
    this.listEl = el(doc, 'div', 'cm6-slash-list');
    this.listEl.setAttribute('role', 'listbox');
    this.listEl.setAttribute('aria-label', '斜杠命令');
    listCol.append(this.listEl);

    this.previewEl = el(doc, 'aside', 'cm6-slash-preview');
    this.previewEl.setAttribute('aria-hidden', 'true');
    this.previewStageEl = el(doc, 'div', 'cm6-slash-preview-stage');
    this.previewMetaEl = el(doc, 'div', 'cm6-slash-preview-meta');
    this.previewEl.append(
      el(doc, 'div', 'cm6-slash-preview-label', '效果预览'),
      this.previewStageEl,
      this.previewMetaEl,
    );
    body.append(listCol, this.previewEl);

    /* 底栏：快捷键提示 */
    const footer = el(doc, 'div', 'cm6-slash-footer');
    const footerLeft = el(doc, 'div', 'cm6-slash-footer-left');
    footerLeft.append(
      createKeyHint(doc, ['↑', '↓'], '选择'),
      createKeyHint(doc, ['↵'], '插入'),
      createKeyHint(doc, ['Tab'], '补全'),
      createKeyHint(doc, ['Esc'], '关闭'),
    );
    const footerRight = el(doc, 'div', 'cm6-slash-footer-right');
    footerRight.append(el(doc, 'span', 'cm6-slash-footer-tip', '支持中文 / 英文 / 拼音筛选'));
    footer.append(footerLeft, footerRight);

    this.dom.append(top, body, footer);

    this.dom.addEventListener('mousedown', this.handleMouseDown);
    this.dom.addEventListener('mousemove', this.handleMouseMove);

    const initialMenu = readSlashMenu(view);
    if (initialMenu) this.render(initialMenu, false);
  }

  mount(): void {
    this.mounted = true;
  }

  update(update: ViewUpdate): void {
    const menu = readSlashMenu(update.view);
    if (!menu) return; // 菜单即将被销毁
    let scroll = false;
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (effect.is(slashMenuSetActiveEffect) && effect.value.scroll) scroll = true;
      }
    }
    this.render(menu, scroll);
  }

  destroy(): void {
    this.dom.removeEventListener('mousedown', this.handleMouseDown);
    this.dom.removeEventListener('mousemove', this.handleMouseMove);
  }

  private readonly handleMouseDown = (event: MouseEvent): void => {
    // 阻止焦点离开编辑器，同时避免浏览器在预览区触发文本选择
    event.preventDefault();
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target.closest('.cm6-slash-item') : null;
    if (!target || !this.dom.contains(target)) return;
    const index = Number((target as HTMLElement).dataset.slashIndex);
    const menu = readSlashMenu(this.view);
    if (!menu || !Number.isFinite(index)) return;
    const command = menu.items[index];
    if (command) applySlashCommand(this.view, command);
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (event.buttons !== 0) return;
    const target = event.target instanceof Element ? event.target.closest('.cm6-slash-item') : null;
    if (!target || !this.dom.contains(target)) return;
    const index = Number((target as HTMLElement).dataset.slashIndex);
    const menu = readSlashMenu(this.view);
    if (!menu || !Number.isFinite(index) || menu.activeIndex === index || !menu.items[index]) return;
    this.view.dispatch({ effects: slashMenuSetActiveEffect.of({ index, scroll: false }) });
  };

  private render(menu: Cm6SlashMenuState, scrollActive: boolean): void {
    const doc = this.doc;
    const queryChanged = this.lastFrom !== menu.from || this.lastQuery !== menu.query;
    this.lastFrom = menu.from;
    this.lastQuery = menu.query;

    /* 顶栏 */
    const hasQuery = menu.query.length > 0;
    this.queryEl.replaceChildren();
    this.queryEl.classList.toggle('is-placeholder', !hasQuery);
    if (hasQuery) {
      this.queryEl.append(
        el(doc, 'span', 'cm6-slash-top-slash', '/'),
        el(doc, 'span', 'cm6-slash-top-query-text', menu.query),
      );
    } else {
      this.queryEl.textContent = '输入关键词筛选…';
    }
    const totalCount = hasQuery ? menu.items.length : new Set(menu.items.map((cmd) => cmd.id)).size;
    this.countEl.textContent = hasQuery ? `${totalCount} 个结果` : `${totalCount} 个命令`;

    this.dom.classList.toggle('is-empty', menu.items.length === 0);

    /* 左栏列表 */
    const previousScrollTop = queryChanged ? 0 : this.listEl.scrollTop;
    this.listEl.replaceChildren();
    if (menu.items.length === 0) {
      this.listEl.removeAttribute('aria-activedescendant');
      const empty = el(doc, 'div', 'cm6-slash-empty');
      const emptyIcon = el(doc, 'span', 'cm6-slash-empty-icon');
      emptyIcon.append(createSlashUiIcon('search', doc));
      empty.append(
        emptyIcon,
        el(doc, 'div', 'cm6-slash-empty-title', `没有找到与“${menu.query}”匹配的命令`),
        el(doc, 'div', 'cm6-slash-empty-hint', '试试输入 表格、标题、mermaid、日期，或按退格修改关键词'),
      );
      this.listEl.append(empty);
      this.listEl.scrollTop = 0;
    } else {
      let flatIndex = 0;
      for (const section of menu.sections) {
        const sectionEl = el(doc, 'div', 'cm6-slash-section');
        sectionEl.dataset.section = section.id;
        const group = el(doc, 'div', 'cm6-slash-section-items');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', section.label);
        for (const command of section.items) {
          const index = flatIndex;
          flatIndex += 1;
          group.append(this.buildItem(command, index, menu.query, index === menu.activeIndex));
        }
        sectionEl.append(el(doc, 'div', 'cm6-slash-section-label', section.label), group);
        this.listEl.append(sectionEl);
      }
      this.listEl.scrollTop = previousScrollTop;
      const activeEl = this.listEl.querySelector<HTMLElement>('.cm6-slash-item.is-active');
      if (activeEl) this.listEl.setAttribute('aria-activedescendant', activeEl.id);
      else this.listEl.removeAttribute('aria-activedescendant');
      this.renderPreview(menu.items[menu.activeIndex]);
      if (scrollActive || queryChanged) this.scheduleActiveVisible();
    }

    /* 右栏预览（空状态时由 is-empty 样式整体隐藏预览） */
    if (menu.items.length === 0) {
      this.previewStageEl.replaceChildren();
      this.previewMetaEl.replaceChildren();
    }

    // 预览内容高度可能变化：请求一次重测，让 CodeMirror 重新定位/量高浮层
    if (this.mounted) {
      this.view.requestMeasure();
    }
  }

  private buildItem(command: Cm6SlashCommand, index: number, query: string, active: boolean): HTMLElement {
    const doc = this.doc;
    const item = el(doc, 'div', `cm6-slash-item${active ? ' is-active' : ''}`);
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', active ? 'true' : 'false');
    item.id = `cm6-slash-opt-${index}`;
    item.dataset.slashIndex = String(index);
    item.dataset.tone = command.tone;
    item.dataset.commandId = command.id;

    const icon = el(doc, 'span', 'cm6-slash-item-icon');
    icon.dataset.tone = command.tone;
    icon.append(createSlashIconElement(command.icon, doc));

    const copy = el(doc, 'span', 'cm6-slash-item-copy');
    const label = el(doc, 'span', 'cm6-slash-item-label');
    for (const segment of splitHighlightSegments(command.label, query)) {
      if (!segment.match) {
        label.append(doc.createTextNode(segment.text));
        continue;
      }
      label.append(el(doc, 'mark', 'cm6-slash-hl', segment.text));
    }
    copy.append(label);

    const detail = el(doc, 'span', 'cm6-slash-item-detail', command.detail);
    item.append(icon, copy, detail);
    return item;
  }

  private renderPreview(command: Cm6SlashCommand | undefined): void {
    const doc = this.doc;
    this.previewStageEl.replaceChildren();
    this.previewMetaEl.replaceChildren();
    if (!command) {
      delete this.previewEl.dataset.tone;
      return;
    }
    this.previewEl.dataset.tone = command.tone;
    this.previewStageEl.dataset.tone = command.tone;
    this.previewStageEl.append(buildSlashPreviewElement(command.preview, doc));

    const heading = el(doc, 'div', 'cm6-slash-preview-heading');
    heading.append(
      el(doc, 'span', 'cm6-slash-preview-name', command.label),
      el(doc, 'code', 'cm6-slash-preview-syntax', command.detail),
    );
    const desc = el(doc, 'p', 'cm6-slash-preview-desc', command.description);
    const tags = el(doc, 'div', 'cm6-slash-preview-tags');
    const groupTag = el(doc, 'span', 'cm6-slash-tag', CM6_SLASH_GROUP_LABELS[command.group] ?? command.group);
    groupTag.dataset.tone = command.tone;
    const placementTag = el(
      doc,
      'span',
      'cm6-slash-tag is-neutral',
      command.placement === 'block' ? '块级插入' : '行内插入',
    );
    tags.append(groupTag, placementTag);
    this.previewMetaEl.append(heading, desc, tags);
  }

  /** 让当前高亮项保持在列表可视区域内（跳过顶部吸顶的分组标题）。 */
  private scheduleActiveVisible(): void {
    if (!this.mounted) return;
    this.view.requestMeasure({
      read: () => {
        if (!this.listEl.isConnected) return null;
        const active = this.listEl.querySelector<HTMLElement>('.cm6-slash-item.is-active');
        if (!active) return null;
        const containerRect = this.listEl.getBoundingClientRect();
        const activeRect = active.getBoundingClientRect();
        if (containerRect.height === 0 || activeRect.height === 0) return null;
        const stickyTop = 34;
        if (activeRect.top < containerRect.top + stickyTop) return activeRect.top - (containerRect.top + stickyTop);
        if (activeRect.bottom > containerRect.bottom - 6) return activeRect.bottom - (containerRect.bottom - 6);
        return null;
      },
      write: (delta) => {
        if (typeof delta === 'number' && delta !== 0) this.listEl.scrollTop += delta;
      },
    });
  }
}

/** 稳定的 tooltip 工厂：TooltipViewManager 依赖函数引用相等来复用实例。 */
function createSlashMenuTooltip(view: EditorView): TooltipView {
  return new SlashMenuTooltipView(view);
}

/* -------------------------------------------------------------------------- */
/* 对外扩展                                                                     */
/* -------------------------------------------------------------------------- */

/** 斜杠命令菜单（StateField + Tooltip + 键盘操作 + 失焦关闭）。 */
export function cm6SlashMenuExtension(): Extension {
  return [
    slashMenuField,
    slashMenuKeymap,
    EditorView.domEventHandlers({
      blur(_event, view) {
        if (readSlashMenu(view)) dismissSlashMenu(view);
        return false;
      },
    }),
  ];
}

/** 列表自动续写 / 退出（Markdown 有序、无序、任务列表、引用）。 */
export function cm6ListEnterExtension(): Extension {
  return Prec.high(
    keymap.of([
      { key: 'Enter', run: handleListEnter },
    ]),
  );
}
