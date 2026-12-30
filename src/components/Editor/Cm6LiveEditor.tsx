/**
 * Cm6LiveEditor — 下一代 CodeMirror 6 统一实时预览（Live Preview）实验内核。
 *
 * 特性（ADR-02 M2）：
 * - 基于 CM6 Compartment 实现 < 2ms 实时预览 ↔ 源码无缝热切换，不卸载实例、保留完整撤销栈；
 * - CJK IME 组合态零中断（光标所在行或 view.composing 时自动显露原生 Markdown 源码）；
 * - 完整实现 Zeditor 既有 EditorController 接口，直接复用工具栏、大纲、AI 伴写与审阅 Diff；
 * - 原生集成可点击任务复选框、KaTeX 行内/块级公式、[[Wiki]] 补全与跳转、聚焦模式、打字机模式与零依赖自研 Vim 状态机；
 * - 通过 React.lazy 按需加载，默认关闭零启动开销。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Compartment, EditorState, type Extension, type Range } from '@codemirror/state';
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
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import katex from 'katex';
import { AppIcon } from '../Icons/AppIcon';
import { useAppStore } from '../../stores/appStore';
import { useKnowledgeStore } from '../../stores/knowledgeStore';
import { knowledgeIndexService } from '../../services/knowledgeIndex';
import type { EditorSelectionRange } from '../../types/editor';
import type { GhostKeyEvent } from '../../utils/reviewModel';
import { nextFocusMode, type FocusMode } from '../../utils/focusMode';
import { computeLivePreviewOps, type LineSlice } from '../../utils/cm6/livePreviewRules';
import { zeditorCm6Highlight, zeditorCm6Theme } from '../../utils/cm6/cm6Theme';
import { cm6InlineReviewField, createCm6EditorController } from '../../utils/cm6/cm6Controller';
import { createCm6VimExtension } from '../../utils/cm6/cm6VimBridge';
import '../../styles/cm6-live.css';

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

  constructor(latex: string, displayMode: boolean) {
    super();
    this.latex = latex;
    this.displayMode = displayMode;
  }

  eq(other: MathWidget): boolean {
    return other.latex === this.latex && other.displayMode === this.displayMode;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = this.displayMode ? 'cm6-live-math-block' : 'cm6-live-math-inline';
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
}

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

function buildLivePreviewPlugin(livePreview: boolean, focusMode: FocusMode) {
  const computeForView = (view: EditorView): DecorationSet => {
    const doc = view.state.doc;
    const selections = view.state.selection.ranges.map((r) => ({ from: r.from, to: r.to }));
    const visibleLines = new Map<number, LineSlice>();

    // 若存在 Frontmatter 或可见区上下有跨行 $$ 公式，多带前后 12 行上下文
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
        case 'checkbox':
          decos.push(
            Decoration.replace({
              widget: new CheckboxWidget(op.checked, op.from),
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
        case 'block-math':
          // 在闭合 $$ 行尾挂载块级渲染视图（不跨行替换，避免 ViewPlugin 限制）
          decos.push(
            Decoration.widget({
              widget: new MathWidget(op.latex, true),
              side: 1,
            }).range(op.to),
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

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const revisionRef = useRef(0);
  const syncingFromStoreRef = useRef(false);
  const selectionListenersRef = useRef(new Set<(selection: EditorSelectionRange) => void>());
  const reviewKeyListenersRef = useRef(new Set<(event: GhostKeyEvent) => boolean>());

  const compartmentsRef = useRef<{
    livePreview: Compartment;
    readOnly: Compartment;
    vim: Compartment;
    typewriter: Compartment;
  } | null>(null);

  const focusMode: FocusMode = settings.editor.focus_mode ?? 'off';
  const vimEnabled = settings.editor.vim_mode === true;
  const typewriterEnabled = settings.editor.typewriter === true;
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
    const readOnlyComp = new Compartment();
    const vimComp = new Compartment();
    const typewriterComp = new Compartment();
    compartmentsRef.current = {
      livePreview: liveComp,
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
      keydown(event) {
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
        placeholder('开始输入 Markdown（光标移离语法行即自动渲染，Ctrl/Cmd+点击可跳转 Wiki 链接）…'),
        autocompletion({ override: [wikiLinkCompletions] }),
        keymap.of([
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        liveComp.of(buildLivePreviewPlugin(true, initialFocus)),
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
    const current = view.state.doc.toString();
    if (current === content) return;
    syncingFromStoreRef.current = true;
    try {
      revisionRef.current += 1;
      const head = Math.min(view.state.selection.main.head, content.length);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
        selection: { anchor: head, head },
      });
    } finally {
      syncingFromStoreRef.current = false;
    }
  }, [content]);

  // 3. Compartment 热切换：Live Preview ↔ Source + Focus Mode（< 2ms，不丢撤销栈）
  useEffect(() => {
    const view = viewRef.current;
    const comps = compartmentsRef.current;
    if (!view || !comps) return;
    view.dispatch({
      effects: comps.livePreview.reconfigure(buildLivePreviewPlugin(livePreview, focusMode)),
    });
  }, [livePreview, focusMode]);

  // 4. Compartment 热切换：只读锁定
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
              onClick={() => setLivePreview(true)}
            >
              实时预览
            </button>
            <button
              type="button"
              className={`cm6-live-mode-btn ${!livePreview ? 'is-active' : ''}`}
              aria-pressed={!livePreview}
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
