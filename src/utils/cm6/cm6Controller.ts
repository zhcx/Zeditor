/**
 * cm6Controller — 将 CodeMirror 6 EditorView 完整适配到 Zeditor 既有的 EditorController 接口。
 *
 * 复用现有工具栏、大纲跳转、AI 伴写 Ghost Text、AI 校对/Diff 审阅装饰与视图位置记忆，
 * 不改动任何上层业务模块。
 */
import { undo, redo } from '@codemirror/commands';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type {
  EditorController,
  EditorDispatchSelection,
  EditorDispatchSpec,
  EditorLine,
  EditorSelectionRange,
} from '../../types/editor.ts';
import type { GhostKeyEvent, ReviewDecoration } from '../reviewModel.ts';

export interface GhostSuggestionState {
  anchor: number;
  text: string;
  revision: string | number;
}

class GhostTextWidget extends WidgetType {
  readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }

  eq(other: GhostTextWidget): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-live-ghost-text';
    span.textContent = this.text;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

export const setCm6GhostEffect = StateEffect.define<GhostSuggestionState | null>();
export const setCm6ReviewEffect = StateEffect.define<ReviewDecoration[]>();

export const cm6InlineReviewField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    let next = decos.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setCm6GhostEffect)) {
        const ghost = effect.value;
        const ranges: Range<Decoration>[] = [];
        if (ghost && ghost.text) {
          const pos = Math.max(0, Math.min(ghost.anchor, tr.state.doc.length));
          ranges.push(Decoration.widget({ widget: new GhostTextWidget(ghost.text), side: 1 }).range(pos));
        }
        next = Decoration.set(ranges, true);
      } else if (effect.is(setCm6ReviewEffect)) {
        const ranges: Range<Decoration>[] = [];
        const docLen = tr.state.doc.length;
        for (const item of effect.value) {
          const from = Math.max(0, Math.min(item.from, docLen));
          const to = Math.max(from, Math.min(item.to, docLen));
          if (from < to) {
            ranges.push(
              Decoration.mark({
                class: `cm-live-review-${item.kind}`,
              }).range(from, to),
            );
          }
        }
        next = Decoration.set(ranges, true);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function clampOffset(docLength: number, offset: number): number {
  return Math.max(0, Math.min(docLength, Math.trunc(offset)));
}

function toEditorLine(view: EditorView, lineNumber: number): EditorLine {
  const safeNum = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
  const line = view.state.doc.line(safeNum);
  return {
    from: line.from,
    to: line.to,
    number: line.number,
    text: line.text,
  };
}

function toSelectionRange(view: EditorView): EditorSelectionRange {
  const main = view.state.selection.main;
  return {
    from: main.from,
    to: main.to,
    empty: main.empty,
  };
}

function resolveDispatchSelection(
  docLength: number,
  sel: EditorDispatchSelection | undefined,
): { anchor: number; head: number } | undefined {
  if (!sel) return undefined;
  const target = sel.main ?? sel;
  const anchor = target.anchor ?? target.from;
  const head = target.head ?? target.to ?? anchor;
  if (anchor === undefined) return undefined;
  return {
    anchor: clampOffset(docLength, anchor),
    head: clampOffset(docLength, head ?? anchor),
  };
}

export interface Cm6ControllerOptions {
  tabId: string | null;
  getRevision: () => number;
  subscribeSelection: (listener: (selection: EditorSelectionRange) => void) => () => void;
  subscribeReviewKeyDown: (listener: (event: GhostKeyEvent) => boolean) => () => void;
}

export function createCm6EditorController(
  view: EditorView,
  options: Cm6ControllerOptions,
): EditorController {
  const applySpec = (spec: EditorDispatchSpec) => {
    const docLen = view.state.doc.length;
    let nextDocLen = docLen;
    let changes: { from: number; to: number; insert: string } | undefined;

    if (spec.changes) {
      const from = clampOffset(docLen, spec.changes.from);
      const to = clampOffset(docLen, spec.changes.to ?? from);
      const insert = spec.changes.insert ?? '';
      changes = { from, to, insert };
      nextDocLen = docLen - (to - from) + insert.length;
    }

    const selection = resolveDispatchSelection(nextDocLen, spec.selection);
    view.dispatch({
      ...(changes ? { changes } : {}),
      ...(selection ? { selection } : {}),
      ...(spec.scrollIntoView ? { scrollIntoView: true } : {}),
    });
  };

  const controller: EditorController = {
    tabId: options.tabId,
    surface: 'wysiwyg',
    scrollDOM: view.scrollDOM,
    getScrollTop: () => view.scrollDOM.scrollTop,
    getScrollHeight: () => view.scrollDOM.scrollHeight,
    getClientHeight: () => view.scrollDOM.clientHeight,
    getTopForLineNumber: (lineNumber: number) => {
      const safeLine = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
      const pos = view.state.doc.line(safeLine).from;
      return view.lineBlockAt(pos).top;
    },
    setScrollTop: (top: number) => {
      view.scrollDOM.scrollTop = Math.max(0, top);
    },
    onScroll: (listener: () => void) => {
      const el = view.scrollDOM;
      el.addEventListener('scroll', listener, { passive: true });
      return () => el.removeEventListener('scroll', listener);
    },
    onSelectionChange: options.subscribeSelection,
    state: {
      get selection() {
        return { main: toSelectionRange(view) };
      },
      sliceDoc: (from: number, to: number) => {
        const len = view.state.doc.length;
        const a = clampOffset(len, from);
        const b = clampOffset(len, to);
        return view.state.doc.sliceString(Math.min(a, b), Math.max(a, b));
      },
      doc: {
        get length() {
          return view.state.doc.length;
        },
        get lines() {
          return view.state.doc.lines;
        },
        lineAt: (offset: number) => {
          const safe = clampOffset(view.state.doc.length, offset);
          const line = view.state.doc.lineAt(safe);
          return { from: line.from, to: line.to, number: line.number, text: line.text };
        },
        line: (lineNumber: number) => toEditorLine(view, lineNumber),
      },
      update: (spec: EditorDispatchSpec) => spec,
    },
    dispatch: applySpec,
    getValue: () => view.state.doc.toString(),
    resetValue: (content: string) => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        selection: { anchor: 0, head: 0 },
      });
    },
    getSelection: () => toSelectionRange(view),
    getText: (from: number, to: number) => {
      const len = view.state.doc.length;
      const a = clampOffset(len, from);
      const b = clampOffset(len, to);
      return view.state.doc.sliceString(Math.min(a, b), Math.max(a, b));
    },
    replaceRange: (from, to, text, selection) => {
      applySpec({
        changes: { from, to, insert: text },
        selection: selection ? { anchor: selection.from, head: selection.to } : { anchor: from + text.length },
      });
    },
    setSelection: (from, to) => {
      applySpec({ selection: { anchor: from, head: to ?? from }, scrollIntoView: true });
    },
    lineAt: (offset: number) => {
      const safe = clampOffset(view.state.doc.length, offset);
      const line = view.state.doc.lineAt(safe);
      return { from: line.from, to: line.to, number: line.number, text: line.text };
    },
    line: (lineNumber: number) => toEditorLine(view, lineNumber),
    coordsAtPos: (offset: number) => {
      const safe = clampOffset(view.state.doc.length, offset);
      const rect = view.coordsAtPos(safe);
      if (!rect) return null;
      return { left: rect.left, bottom: rect.bottom, x: rect.left, y: rect.top };
    },
    focus: () => view.focus(),
    undo: () => {
      undo(view);
    },
    redo: () => {
      redo(view);
    },
    revealOffset: (offset: number) => {
      const safe = clampOffset(view.state.doc.length, offset);
      view.dispatch({
        selection: { anchor: safe, head: safe },
        effects: EditorView.scrollIntoView(safe, { y: 'center' }),
      });
    },
    getRevision: options.getRevision,
    setGhostText: (suggestion) => {
      view.dispatch({ effects: setCm6GhostEffect.of(suggestion) });
    },
    setReviewDecorations: (decorations) => {
      view.dispatch({ effects: setCm6ReviewEffect.of(decorations) });
    },
    onReviewKeyDown: options.subscribeReviewKeyDown,
  };

  return controller;
}
