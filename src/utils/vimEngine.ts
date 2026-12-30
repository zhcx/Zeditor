/**
 * vimEngine — 零外部依赖的轻量 Vim 状态机（纯逻辑内核）。
 *
 * 支持：
 * - 模式：normal / insert / visual / visual-line / command
 * - 计数前缀：3j / 5w / 2dd / 4x / 10G
 * - 光标移动：h j k l、w b e、0 ^ $、gg G、{ }、Ctrl+d Ctrl+u
 * - 编辑与模式切换：i I a A o O、v V、x、dd yy p P cc dw cw d$ D C、u、Ctrl+r、/
 * - Ex 命令：:w、:q、:wq / :x、:<行号>、:ro / :noro、:focus
 *
 * 不依赖 DOM / Monaco，可直接由 node:test 完整覆盖测试。
 */

export type VimMode = 'normal' | 'insert' | 'visual' | 'visual-line' | 'command';

export interface VimCursor {
  /** 1-indexed 行号 */
  line: number;
  /** 1-indexed 列号 */
  column: number;
}

export interface VimState {
  mode: VimMode;
  /** 等待中的按键前缀（如 `g`、`d`、`c`、`y`）。 */
  pendingOperator: string;
  /** 计数前缀数字串（如 `12`）。 */
  countBuffer: string;
  /** Ex 命令行内容（不含前导 `:`）。 */
  commandBuffer: string;
  /** 内部寄存器（支持行级与字符级粘贴）。 */
  register: { text: string; linewise: boolean };
  /** Visual 模式锚点。 */
  visualAnchor: VimCursor | null;
  /** 状态栏提示信息。 */
  message: string;
}

export type VimEffect =
  | { type: 'move'; line: number; column: number }
  | { type: 'select'; anchor: VimCursor; head: VimCursor; linewise?: boolean }
  | { type: 'clear-selection' }
  | { type: 'edit'; startLine: number; startCol: number; endLine: number; endCol: number; text: string; nextCursor: VimCursor }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'find' }
  | { type: 'half-page'; direction: 1 | -1 }
  | { type: 'ex-command'; command: 'save' | 'close' | 'save-close' | 'toggle-readonly' | 'focus-mode'; value?: boolean };

export interface VimKeyInput {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

export interface VimStepResult {
  state: VimState;
  consumed: boolean;
  effects: VimEffect[];
}

export function createVimState(): VimState {
  return {
    mode: 'normal',
    pendingOperator: '',
    countBuffer: '',
    commandBuffer: '',
    register: { text: '', linewise: false },
    visualAnchor: null,
    message: '',
  };
}

export function formatVimStatus(state: VimState): string {
  if (state.mode === 'command') return `:${state.commandBuffer}`;
  const label = state.mode === 'normal'
    ? 'NORMAL'
    : state.mode === 'insert'
      ? 'INSERT'
      : state.mode === 'visual-line'
        ? 'V-LINE'
        : 'VISUAL';
  const pending = `${state.countBuffer}${state.pendingOperator}`;
  if (state.message) return `${label} · ${state.message}`;
  return pending ? `${label}  ${pending}` : label;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lineText(lines: readonly string[], line: number): string {
  return lines[clamp(line - 1, 0, Math.max(0, lines.length - 1))] ?? '';
}

function maxNormalCol(lines: readonly string[], line: number): number {
  return Math.max(1, lineText(lines, line).length);
}

function charClass(ch: string): number {
  if (!ch || /\s/.test(ch)) return 0;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) return 2;
  if (/[A-Za-z0-9_]/.test(ch)) return 1;
  return 3;
}

function moveWordForward(lines: readonly string[], cursor: VimCursor): VimCursor {
  const text = lineText(lines, cursor.line);
  let col = cursor.column - 1;
  if (col >= text.length) {
    if (cursor.line < lines.length) return { line: cursor.line + 1, column: 1 };
    return cursor;
  }
  const startCls = charClass(text[col]);
  if (startCls === 2) {
    col += 1;
  } else {
    while (col < text.length && charClass(text[col]) === startCls) col += 1;
  }
  while (col < text.length && charClass(text[col]) === 0) col += 1;
  if (col >= text.length && cursor.line < lines.length) {
    const nextLine = lineText(lines, cursor.line + 1);
    const firstNonSpace = nextLine.search(/\S/);
    return { line: cursor.line + 1, column: firstNonSpace >= 0 ? firstNonSpace + 1 : 1 };
  }
  return { line: cursor.line, column: clamp(col + 1, 1, Math.max(1, text.length)) };
}

function moveWordBackward(lines: readonly string[], cursor: VimCursor): VimCursor {
  let line = cursor.line;
  let col = cursor.column - 1;
  if (col <= 0) {
    if (line <= 1) return { line: 1, column: 1 };
    line -= 1;
    const prev = lineText(lines, line);
    return { line, column: Math.max(1, prev.length) };
  }
  const text = lineText(lines, line);
  col -= 1;
  while (col > 0 && charClass(text[col]) === 0) col -= 1;
  const cls = charClass(text[col]);
  if (cls !== 2) {
    while (col > 0 && charClass(text[col - 1]) === cls) col -= 1;
  }
  return { line, column: col + 1 };
}

function moveWordEnd(lines: readonly string[], cursor: VimCursor): VimCursor {
  const text = lineText(lines, cursor.line);
  let col = cursor.column - 1;
  if (col + 1 >= text.length) {
    if (cursor.line < lines.length) {
      const next = lineText(lines, cursor.line + 1);
      const first = next.search(/\S/);
      if (first < 0) return { line: cursor.line + 1, column: 1 };
      let end = first;
      const cls = charClass(next[end]);
      if (cls !== 2) while (end + 1 < next.length && charClass(next[end + 1]) === cls) end += 1;
      return { line: cursor.line + 1, column: end + 1 };
    }
    return cursor;
  }
  col += 1;
  while (col < text.length && charClass(text[col]) === 0) col += 1;
  const cls = charClass(text[col]);
  if (cls !== 2) while (col + 1 < text.length && charClass(text[col + 1]) === cls) col += 1;
  return { line: cursor.line, column: clamp(col + 1, 1, Math.max(1, text.length)) };
}

function moveParagraph(lines: readonly string[], cursor: VimCursor, direction: 1 | -1): VimCursor {
  let idx = cursor.line - 1 + direction;
  while (idx >= 0 && idx < lines.length && lines[idx].trim() === '') idx += direction;
  while (idx >= 0 && idx < lines.length && lines[idx].trim() !== '') idx += direction;
  const targetLine = clamp(idx + 1, 1, lines.length);
  return { line: targetLine, column: 1 };
}

function computeMotion(lines: readonly string[], cursor: VimCursor, key: string, count: number): VimCursor | null {
  let next = { ...cursor };
  const repeat = Math.max(1, count);
  switch (key) {
    case 'h':
    case 'ArrowLeft':
      return { line: next.line, column: Math.max(1, next.column - repeat) };
    case 'l':
    case 'ArrowRight':
      return { line: next.line, column: Math.min(maxNormalCol(lines, next.line), next.column + repeat) };
    case 'j':
    case 'ArrowDown': {
      const targetLine = clamp(next.line + repeat, 1, lines.length);
      return { line: targetLine, column: Math.min(next.column, maxNormalCol(lines, targetLine)) };
    }
    case 'k':
    case 'ArrowUp': {
      const targetLine = clamp(next.line - repeat, 1, lines.length);
      return { line: targetLine, column: Math.min(next.column, maxNormalCol(lines, targetLine)) };
    }
    case '0':
      return { line: next.line, column: 1 };
    case '^': {
      const idx = lineText(lines, next.line).search(/\S/);
      return { line: next.line, column: idx >= 0 ? idx + 1 : 1 };
    }
    case '$':
      return { line: next.line, column: maxNormalCol(lines, next.line) };
    case 'w':
      for (let i = 0; i < repeat; i += 1) next = moveWordForward(lines, next);
      return next;
    case 'b':
      for (let i = 0; i < repeat; i += 1) next = moveWordBackward(lines, next);
      return next;
    case 'e':
      for (let i = 0; i < repeat; i += 1) next = moveWordEnd(lines, next);
      return next;
    case '{':
      for (let i = 0; i < repeat; i += 1) next = moveParagraph(lines, next, -1);
      return next;
    case '}':
      for (let i = 0; i < repeat; i += 1) next = moveParagraph(lines, next, 1);
      return next;
    case 'G':
      return { line: count > 0 ? clamp(count, 1, lines.length) : lines.length, column: 1 };
    default:
      return null;
  }
}

function orderedRange(a: VimCursor, b: VimCursor): [VimCursor, VimCursor] {
  if (a.line < b.line || (a.line === b.line && a.column <= b.column)) return [a, b];
  return [b, a];
}

function extractText(lines: readonly string[], start: VimCursor, end: VimCursor, linewise: boolean): string {
  if (linewise) {
    return lines.slice(start.line - 1, end.line).join('\n');
  }
  if (start.line === end.line) {
    return lineText(lines, start.line).slice(start.column - 1, end.column);
  }
  const middle = lines.slice(start.line, end.line - 1);
  return [
    lineText(lines, start.line).slice(start.column - 1),
    ...middle,
    lineText(lines, end.line).slice(0, end.column),
  ].join('\n');
}

function deleteLinesEffect(lines: readonly string[], startLine: number, count: number): { effect: VimEffect; yanked: string } {
  const fromLine = clamp(startLine, 1, lines.length);
  const toLine = clamp(fromLine + Math.max(1, count) - 1, fromLine, lines.length);
  const yanked = lines.slice(fromLine - 1, toLine).join('\n');

  if (lines.length === 1 || (fromLine === 1 && toLine === lines.length)) {
    return {
      yanked,
      effect: {
        type: 'edit',
        startLine: 1,
        startCol: 1,
        endLine: lines.length,
        endCol: lineText(lines, lines.length).length + 1,
        text: '',
        nextCursor: { line: 1, column: 1 },
      },
    };
  }
  if (toLine < lines.length) {
    return {
      yanked,
      effect: {
        type: 'edit',
        startLine: fromLine,
        startCol: 1,
        endLine: toLine + 1,
        endCol: 1,
        text: '',
        nextCursor: { line: fromLine, column: 1 },
      },
    };
  }
  const prevLen = lineText(lines, fromLine - 1).length;
  return {
    yanked,
    effect: {
      type: 'edit',
      startLine: fromLine - 1,
      startCol: prevLen + 1,
      endLine: toLine,
      endCol: lineText(lines, toLine).length + 1,
      text: '',
      nextCursor: { line: fromLine - 1, column: 1 },
    },
  };
}

function executeExCommand(raw: string, state: VimState, lines: readonly string[]): VimStepResult {
  const cmd = raw.trim();
  const base: VimState = { ...state, mode: 'normal', commandBuffer: '', pendingOperator: '', countBuffer: '', message: '' };
  if (!cmd) return { state: base, consumed: true, effects: [] };
  if (/^\d+$/.test(cmd)) {
    const line = clamp(Number(cmd), 1, lines.length);
    return { state: base, consumed: true, effects: [{ type: 'move', line, column: 1 }] };
  }
  if (cmd === 'w' || cmd === 'write') {
    return { state: { ...base, message: '已保存' }, consumed: true, effects: [{ type: 'ex-command', command: 'save' }] };
  }
  if (cmd === 'q' || cmd === 'quit') {
    return { state: base, consumed: true, effects: [{ type: 'ex-command', command: 'close' }] };
  }
  if (cmd === 'wq' || cmd === 'x') {
    return { state: base, consumed: true, effects: [{ type: 'ex-command', command: 'save-close' }] };
  }
  if (cmd === 'ro' || cmd === 'set ro' || cmd === 'set readonly') {
    return { state: { ...base, message: '切换只读' }, consumed: true, effects: [{ type: 'ex-command', command: 'toggle-readonly', value: true }] };
  }
  if (cmd === 'noro' || cmd === 'set noro' || cmd === 'set noreadonly') {
    return { state: { ...base, message: '解锁编辑' }, consumed: true, effects: [{ type: 'ex-command', command: 'toggle-readonly', value: false }] };
  }
  if (cmd === 'focus') {
    return { state: { ...base, message: '切换聚焦' }, consumed: true, effects: [{ type: 'ex-command', command: 'focus-mode' }] };
  }
  return { state: { ...base, message: `未知命令 :${cmd}` }, consumed: true, effects: [] };
}

/** 一步状态转移：输入当前状态、文档行数组、光标与按键，输出新状态与需要编辑器执行的副作用。 */
export function stepVimState(
  state: VimState,
  lines: readonly string[],
  cursor: VimCursor,
  input: VimKeyInput,
): VimStepResult {
  const safeLines = lines.length > 0 ? lines : [''];
  const key = input.key;

  // 系统级快捷键（Ctrl+S/P/N/W/C/V 等）除 Vim 专用 Ctrl+d/u/r 外一律放行给应用层
  if ((input.ctrlKey || input.metaKey) && !['d', 'u', 'r', '['].includes(key.toLowerCase())) {
    return { state, consumed: false, effects: [] };
  }
  if (input.altKey) {
    return { state, consumed: false, effects: [] };
  }

  // ── 1. INSERT MODE ────────────────────────────────────────────────
  if (state.mode === 'insert') {
    if (key === 'Escape' || (input.ctrlKey && key === '[')) {
      const nextCol = Math.max(1, cursor.column - 1);
      return {
        state: { ...state, mode: 'normal', pendingOperator: '', countBuffer: '', message: '' },
        consumed: true,
        effects: [{ type: 'move', line: cursor.line, column: nextCol }],
      };
    }
    return { state, consumed: false, effects: [] };
  }

  // ── 2. EX COMMAND MODE (`:`) ──────────────────────────────────────
  if (state.mode === 'command') {
    if (key === 'Escape') {
      return { state: { ...state, mode: 'normal', commandBuffer: '', message: '' }, consumed: true, effects: [] };
    }
    if (key === 'Enter') {
      return executeExCommand(state.commandBuffer, state, safeLines);
    }
    if (key === 'Backspace') {
      if (state.commandBuffer.length === 0) {
        return { state: { ...state, mode: 'normal', commandBuffer: '' }, consumed: true, effects: [] };
      }
      return { state: { ...state, commandBuffer: state.commandBuffer.slice(0, -1) }, consumed: true, effects: [] };
    }
    if (key.length === 1) {
      return { state: { ...state, commandBuffer: state.commandBuffer + key }, consumed: true, effects: [] };
    }
    return { state, consumed: true, effects: [] };
  }

  // 忽略孤立修饰键
  if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') {
    return { state, consumed: false, effects: [] };
  }

  // ── 3. VISUAL / VISUAL-LINE MODE ──────────────────────────────────
  if (state.mode === 'visual' || state.mode === 'visual-line') {
    const anchor = state.visualAnchor ?? cursor;
    const isLinewise = state.mode === 'visual-line';

    if (key === 'Escape') {
      return {
        state: { ...state, mode: 'normal', visualAnchor: null, countBuffer: '', pendingOperator: '', message: '' },
        consumed: true,
        effects: [{ type: 'clear-selection' }],
      };
    }

    if (key === 'd' || key === 'x' || key === 'c' || key === 'y') {
      const [start, end] = orderedRange(anchor, cursor);
      const yanked = extractText(safeLines, start, end, isLinewise);
      const nextReg = { text: yanked, linewise: isLinewise };

      if (key === 'y') {
        return {
          state: { ...state, mode: 'normal', visualAnchor: null, register: nextReg, message: '已复制' },
          consumed: true,
          effects: [{ type: 'clear-selection' }, { type: 'move', line: start.line, column: start.column }],
        };
      }

      const nextMode: VimMode = key === 'c' ? 'insert' : 'normal';
      if (isLinewise) {
        const del = deleteLinesEffect(safeLines, start.line, end.line - start.line + 1);
        return {
          state: { ...state, mode: nextMode, visualAnchor: null, register: { text: del.yanked, linewise: true }, message: '' },
          consumed: true,
          effects: [del.effect],
        };
      }
      return {
        state: { ...state, mode: nextMode, visualAnchor: null, register: nextReg, message: '' },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: start.line,
          startCol: start.column,
          endLine: end.line,
          endCol: Math.min(lineText(safeLines, end.line).length + 1, end.column + 1),
          text: '',
          nextCursor: start,
        }],
      };
    }

    const motion = computeMotion(safeLines, cursor, key, Number(state.countBuffer) || 0);
    if (motion) {
      return {
        state: { ...state, countBuffer: '' },
        consumed: true,
        effects: [{ type: 'select', anchor, head: motion, linewise: isLinewise }],
      };
    }
    return { state, consumed: true, effects: [] };
  }

  // ── 4. NORMAL MODE ────────────────────────────────────────────────
  const resetTransient = { pendingOperator: '', countBuffer: '', message: '' };
  const parsedCount = state.countBuffer ? Number(state.countBuffer) : 0;
  const repeat = Math.max(1, parsedCount);

  if (key === 'Escape') {
    return { state: { ...state, ...resetTransient }, consumed: true, effects: [] };
  }

  // 计数前缀数字（`0` 只有在已有数字时才属于计数，否则是行首移动）
  if (/^[1-9]$/.test(key) || (key === '0' && state.countBuffer.length > 0)) {
    return {
      state: { ...state, countBuffer: (state.countBuffer + key).slice(0, 4), message: '' },
      consumed: true,
      effects: [],
    };
  }

  // Ctrl+d / Ctrl+u / Ctrl+r
  if (input.ctrlKey) {
    const lower = key.toLowerCase();
    if (lower === 'd') return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'half-page', direction: 1 }] };
    if (lower === 'u') return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'half-page', direction: -1 }] };
    if (lower === 'r') return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'redo' }] };
    return { state, consumed: false, effects: [] };
  }

  // 等待双键操作符：`gg`, `dd`, `yy`, `cc`, `dw`, `cw`, `d$`, `c$`
  if (state.pendingOperator) {
    const op = state.pendingOperator;
    if (op === 'g' && key === 'g') {
      const targetLine = parsedCount > 0 ? clamp(parsedCount, 1, safeLines.length) : 1;
      return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'move', line: targetLine, column: 1 }] };
    }
    if (op === 'd' && key === 'd') {
      const del = deleteLinesEffect(safeLines, cursor.line, repeat);
      return {
        state: { ...state, ...resetTransient, register: { text: del.yanked, linewise: true } },
        consumed: true,
        effects: [del.effect],
      };
    }
    if (op === 'y' && key === 'y') {
      const toLine = clamp(cursor.line + repeat - 1, cursor.line, safeLines.length);
      const yanked = safeLines.slice(cursor.line - 1, toLine).join('\n');
      return {
        state: { ...state, ...resetTransient, register: { text: yanked, linewise: true }, message: `已复制 ${toLine - cursor.line + 1} 行` },
        consumed: true,
        effects: [],
      };
    }
    if (op === 'c' && key === 'c') {
      const current = lineText(safeLines, cursor.line);
      const indent = /^([ \t]*)/.exec(current)?.[1] ?? '';
      return {
        state: { ...state, ...resetTransient, mode: 'insert', register: { text: current, linewise: true } },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: 1,
          endLine: cursor.line,
          endCol: current.length + 1,
          text: indent,
          nextCursor: { line: cursor.line, column: indent.length + 1 },
        }],
      };
    }
    if ((op === 'd' || op === 'c') && (key === 'w' || key === '$')) {
      const current = lineText(safeLines, cursor.line);
      const target = key === '$'
        ? { line: cursor.line, column: current.length + 1 }
        : moveWordForward(safeLines, cursor);
      const endLine = target.line === cursor.line ? cursor.line : cursor.line;
      const endCol = target.line === cursor.line ? target.column : current.length + 1;
      const removed = current.slice(cursor.column - 1, endCol - 1);
      return {
        state: {
          ...state,
          ...resetTransient,
          mode: op === 'c' ? 'insert' : 'normal',
          register: { text: removed, linewise: false },
        },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: cursor.column,
          endLine,
          endCol,
          text: '',
          nextCursor: { line: cursor.line, column: cursor.column },
        }],
      };
    }
    return { state: { ...state, ...resetTransient }, consumed: true, effects: [] };
  }

  // 进入待定操作符
  if (key === 'g' || key === 'd' || key === 'y' || key === 'c') {
    return { state: { ...state, pendingOperator: key, message: '' }, consumed: true, effects: [] };
  }

  // 模式切换与快捷编辑
  switch (key) {
    case ':':
      return { state: { ...state, ...resetTransient, mode: 'command', commandBuffer: '' }, consumed: true, effects: [] };
    case '/':
      return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'find' }] };
    case 'i':
      return { state: { ...state, ...resetTransient, mode: 'insert' }, consumed: true, effects: [] };
    case 'I': {
      const idx = lineText(safeLines, cursor.line).search(/\S/);
      return {
        state: { ...state, ...resetTransient, mode: 'insert' },
        consumed: true,
        effects: [{ type: 'move', line: cursor.line, column: idx >= 0 ? idx + 1 : 1 }],
      };
    }
    case 'a': {
      const len = lineText(safeLines, cursor.line).length;
      return {
        state: { ...state, ...resetTransient, mode: 'insert' },
        consumed: true,
        effects: [{ type: 'move', line: cursor.line, column: Math.min(len + 1, cursor.column + 1) }],
      };
    }
    case 'A':
      return {
        state: { ...state, ...resetTransient, mode: 'insert' },
        consumed: true,
        effects: [{ type: 'move', line: cursor.line, column: lineText(safeLines, cursor.line).length + 1 }],
      };
    case 'o': {
      const len = lineText(safeLines, cursor.line).length;
      return {
        state: { ...state, ...resetTransient, mode: 'insert' },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: len + 1,
          endLine: cursor.line,
          endCol: len + 1,
          text: '\n',
          nextCursor: { line: cursor.line + 1, column: 1 },
        }],
      };
    }
    case 'O':
      return {
        state: { ...state, ...resetTransient, mode: 'insert' },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: 1,
          endLine: cursor.line,
          endCol: 1,
          text: '\n',
          nextCursor: { line: cursor.line, column: 1 },
        }],
      };
    case 'v':
      return {
        state: { ...state, ...resetTransient, mode: 'visual', visualAnchor: cursor },
        consumed: true,
        effects: [{ type: 'select', anchor: cursor, head: cursor, linewise: false }],
      };
    case 'V':
      return {
        state: { ...state, ...resetTransient, mode: 'visual-line', visualAnchor: cursor },
        consumed: true,
        effects: [{ type: 'select', anchor: cursor, head: cursor, linewise: true }],
      };
    case 'x': {
      const current = lineText(safeLines, cursor.line);
      if (current.length === 0) return { state: { ...state, ...resetTransient }, consumed: true, effects: [] };
      const endCol = Math.min(current.length + 1, cursor.column + repeat);
      const removed = current.slice(cursor.column - 1, endCol - 1);
      return {
        state: { ...state, ...resetTransient, register: { text: removed, linewise: false } },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: cursor.column,
          endLine: cursor.line,
          endCol,
          text: '',
          nextCursor: { line: cursor.line, column: clamp(cursor.column, 1, Math.max(1, current.length - removed.length)) },
        }],
      };
    }
    case 'D':
    case 'C': {
      const current = lineText(safeLines, cursor.line);
      const removed = current.slice(cursor.column - 1);
      return {
        state: {
          ...state,
          ...resetTransient,
          mode: key === 'C' ? 'insert' : 'normal',
          register: { text: removed, linewise: false },
        },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: cursor.column,
          endLine: cursor.line,
          endCol: current.length + 1,
          text: '',
          nextCursor: { line: cursor.line, column: key === 'C' ? cursor.column : Math.max(1, cursor.column - 1) },
        }],
      };
    }
    case 'p':
    case 'P': {
      if (!state.register.text) return { state: { ...state, ...resetTransient }, consumed: true, effects: [] };
      if (state.register.linewise) {
        if (key === 'p') {
          const len = lineText(safeLines, cursor.line).length;
          return {
            state: { ...state, ...resetTransient },
            consumed: true,
            effects: [{
              type: 'edit',
              startLine: cursor.line,
              startCol: len + 1,
              endLine: cursor.line,
              endCol: len + 1,
              text: `\n${state.register.text}`,
              nextCursor: { line: cursor.line + 1, column: 1 },
            }],
          };
        }
        return {
          state: { ...state, ...resetTransient },
          consumed: true,
          effects: [{
            type: 'edit',
            startLine: cursor.line,
            startCol: 1,
            endLine: cursor.line,
            endCol: 1,
            text: `${state.register.text}\n`,
            nextCursor: { line: cursor.line, column: 1 },
          }],
        };
      }
      const len = lineText(safeLines, cursor.line).length;
      const insertCol = key === 'p' ? Math.min(len + 1, cursor.column + 1) : cursor.column;
      return {
        state: { ...state, ...resetTransient },
        consumed: true,
        effects: [{
          type: 'edit',
          startLine: cursor.line,
          startCol: insertCol,
          endLine: cursor.line,
          endCol: insertCol,
          text: state.register.text,
          nextCursor: { line: cursor.line, column: insertCol + state.register.text.length - 1 },
        }],
      };
    }
    case 'u':
      return { state: { ...state, ...resetTransient }, consumed: true, effects: [{ type: 'undo' }] };
    default:
      break;
  }

  // 光标移动
  const motion = computeMotion(safeLines, cursor, key, parsedCount);
  if (motion) {
    return {
      state: { ...state, ...resetTransient },
      consumed: true,
      effects: [{ type: 'move', line: motion.line, column: motion.column }],
    };
  }

  // Normal 模式下未识别的打印字符消耗掉，避免意外插入正文
  return { state: { ...state, ...resetTransient }, consumed: key.length === 1, effects: [] };
}
