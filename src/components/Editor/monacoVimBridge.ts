/**
 * monacoVimBridge — 轻量自研 Vim 状态机与 Monaco 编辑器的薄适配层。
 *
 * 仅在用户开启「轻量 Vim 键位模式」时按需动态导入，默认关闭零开销。
 */
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import {
  createVimState,
  formatVimStatus,
  stepVimState,
  type VimEffect,
  type VimState,
} from '../../utils/vimEngine';

export interface VimBridgeCallbacks {
  onStatusChange: (status: string, mode: VimState['mode']) => void;
  onExCommand: (command: Extract<VimEffect, { type: 'ex-command' }>) => void;
}

export function attachMonacoVim(
  editor: monaco.editor.IStandaloneCodeEditor,
  callbacks: VimBridgeCallbacks,
): () => void {
  let state = createVimState();

  const syncCursorStyle = (mode: VimState['mode']) => {
    editor.updateOptions({
      cursorStyle: mode === 'insert' ? 'line' : 'block',
    });
  };

  const emitStatus = () => {
    syncCursorStyle(state.mode);
    callbacks.onStatusChange(formatVimStatus(state), state.mode);
  };

  emitStatus();

  const applyEffect = (effect: VimEffect) => {
    const model = editor.getModel();
    if (!model) return;
    switch (effect.type) {
      case 'move':
        editor.setPosition({ lineNumber: effect.line, column: effect.column });
        editor.revealPositionInCenterIfOutsideViewport({ lineNumber: effect.line, column: effect.column });
        break;
      case 'select': {
        if (effect.linewise) {
          const startLine = Math.min(effect.anchor.line, effect.head.line);
          const endLine = Math.max(effect.anchor.line, effect.head.line);
          editor.setSelection(new monaco.Selection(
            startLine,
            1,
            endLine,
            model.getLineMaxColumn(endLine),
          ));
        } else {
          editor.setSelection(new monaco.Selection(
            effect.anchor.line,
            effect.anchor.column,
            effect.head.line,
            effect.head.column,
          ));
        }
        editor.revealPositionInCenterIfOutsideViewport({ lineNumber: effect.head.line, column: effect.head.column });
        break;
      }
      case 'clear-selection': {
        const pos = editor.getPosition();
        if (pos) editor.setSelection(new monaco.Selection(pos.lineNumber, pos.column, pos.lineNumber, pos.column));
        break;
      }
      case 'edit': {
        if (editor.getOption(monaco.editor.EditorOption.readOnly)) break;
        editor.executeEdits('zeditor-vim', [{
          range: new monaco.Range(effect.startLine, effect.startCol, effect.endLine, effect.endCol),
          text: effect.text,
          forceMoveMarkers: true,
        }]);
        editor.setPosition({ lineNumber: effect.nextCursor.line, column: effect.nextCursor.column });
        editor.revealPositionInCenterIfOutsideViewport({
          lineNumber: effect.nextCursor.line,
          column: effect.nextCursor.column,
        });
        break;
      }
      case 'undo':
        editor.trigger('zeditor-vim', 'undo', null);
        break;
      case 'redo':
        editor.trigger('zeditor-vim', 'redo', null);
        break;
      case 'find':
        editor.trigger('zeditor-vim', 'actions.find', null);
        break;
      case 'half-page': {
        const visible = editor.getVisibleRanges()[0];
        const span = visible ? Math.max(5, Math.floor((visible.endLineNumber - visible.startLineNumber) / 2)) : 12;
        const pos = editor.getPosition();
        if (!pos) break;
        const nextLine = Math.max(1, Math.min(model.getLineCount(), pos.lineNumber + effect.direction * span));
        editor.setPosition({ lineNumber: nextLine, column: 1 });
        editor.revealLineInCenter(nextLine);
        break;
      }
      case 'ex-command':
        callbacks.onExCommand(effect);
        break;
    }
  };

  const disposable = editor.onKeyDown((event) => {
    // 输入法组合态不拦截，保证中文/日文输入顺畅
    if (event.browserEvent.isComposing || event.browserEvent.keyCode === 229) return;
    const model = editor.getModel();
    const pos = editor.getPosition();
    if (!model || !pos) return;

    const lines = model.getLinesContent();
    const result = stepVimState(state, lines, { line: pos.lineNumber, column: pos.column }, {
      key: event.browserEvent.key,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
    });

    if (!result.consumed) return;
    event.preventDefault();
    event.stopPropagation();
    state = result.state;
    for (const effect of result.effects) applyEffect(effect);
    emitStatus();
  });

  return () => {
    disposable.dispose();
    editor.updateOptions({ cursorStyle: 'line' });
    callbacks.onStatusChange('', 'insert');
  };
}
