/**
 * cm6VimBridge — 复用零依赖自研 vimEngine.ts 的 CodeMirror 6 键位适配层。
 *
 * 与 Monaco 共用同一套 Vim 状态机与 Ex 命令语义，保证两种内核下 Vim 体验 100% 一致，
 * 且在 IME 输入法组合态自动放行。
 */
import { undo, redo } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { EditorView } from '@codemirror/view';
import {
  createVimState,
  formatVimStatus,
  stepVimState,
  type VimEffect,
  type VimState,
} from '../vimEngine.ts';

export interface Cm6VimCallbacks {
  onStatusChange: (status: string, mode: VimState['mode']) => void;
  onExCommand: (command: Extract<VimEffect, { type: 'ex-command' }>) => void;
}

function lineColToOffset(view: EditorView, lineNumber: number, col: number): number {
  const safeLine = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
  const line = view.state.doc.line(safeLine);
  const offsetInLine = Math.max(0, Math.min(line.length, col - 1));
  return line.from + offsetInLine;
}

export function createCm6VimExtension(callbacks: Cm6VimCallbacks) {
  let state = createVimState();
  callbacks.onStatusChange(formatVimStatus(state), state.mode);

  const applyEffect = (view: EditorView, effect: VimEffect) => {
    switch (effect.type) {
      case 'move': {
        const pos = lineColToOffset(view, effect.line, effect.column);
        view.dispatch({
          selection: { anchor: pos, head: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'nearest' }),
        });
        break;
      }
      case 'select': {
        if (effect.linewise) {
          const startLine = Math.min(effect.anchor.line, effect.head.line);
          const endLine = Math.max(effect.anchor.line, effect.head.line);
          const from = view.state.doc.line(Math.max(1, startLine)).from;
          const to = view.state.doc.line(Math.min(view.state.doc.lines, endLine)).to;
          view.dispatch({
            selection: { anchor: from, head: to },
            effects: EditorView.scrollIntoView(to, { y: 'nearest' }),
          });
        } else {
          const anchor = lineColToOffset(view, effect.anchor.line, effect.anchor.column);
          const head = lineColToOffset(view, effect.head.line, effect.head.column);
          view.dispatch({
            selection: { anchor, head },
            effects: EditorView.scrollIntoView(head, { y: 'nearest' }),
          });
        }
        break;
      }
      case 'clear-selection': {
        const head = view.state.selection.main.head;
        view.dispatch({ selection: { anchor: head, head } });
        break;
      }
      case 'edit': {
        if (view.state.readOnly) break;
        const from = lineColToOffset(view, effect.startLine, effect.startCol);
        const to = lineColToOffset(view, effect.endLine, effect.endCol);
        view.dispatch({
          changes: { from, to, insert: effect.text },
        });
        const nextPos = lineColToOffset(view, effect.nextCursor.line, effect.nextCursor.column);
        view.dispatch({
          selection: { anchor: nextPos, head: nextPos },
          effects: EditorView.scrollIntoView(nextPos, { y: 'nearest' }),
        });
        break;
      }
      case 'undo':
        undo(view);
        break;
      case 'redo':
        redo(view);
        break;
      case 'find':
        openSearchPanel(view);
        break;
      case 'half-page': {
        const headLine = view.state.doc.lineAt(view.state.selection.main.head).number;
        const nextLine = Math.max(1, Math.min(view.state.doc.lines, headLine + effect.direction * 14));
        const pos = view.state.doc.line(nextLine).from;
        view.dispatch({
          selection: { anchor: pos, head: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        break;
      }
      case 'ex-command':
        callbacks.onExCommand(effect);
        break;
    }
  };

  return EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.isComposing || event.keyCode === 229 || view.composing) return false;
      const lines = view.state.doc.toString().split('\n');
      const head = view.state.selection.main.head;
      const lineInfo = view.state.doc.lineAt(head);
      const col = head - lineInfo.from + 1;

      const result = stepVimState(state, lines, { line: lineInfo.number, column: col }, {
        key: event.key,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      });

      if (!result.consumed) return false;
      event.preventDefault();
      state = result.state;
      for (const effect of result.effects) {
        applyEffect(view, effect);
      }
      callbacks.onStatusChange(formatVimStatus(state), state.mode);
      return true;
    },
  });
}
