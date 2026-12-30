/**
 * focusMode — 聚焦写作模式（段落聚焦 / 句子聚焦）的范围计算纯函数。
 *
 * 用于在源码模式（Monaco 装饰器）与所见即所得模式中淡化非当前关注区域，
 * 复刻 Typora / iA Writer 的 Focus Mode 体验。不依赖 DOM，可直接单测。
 */
export type FocusMode = 'off' | 'paragraph' | 'sentence';

export interface FocusRange {
  startOffset: number;
  endOffset: number;
  startLine: number;
  endLine: number;
}

const SENTENCE_END_PUNCTUATION = new Set(['。', '！', '？', '.', '!', '?', '；']);

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  const limit = Math.max(0, Math.min(offset, text.length));
  for (let i = 0; i < limit; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isSentenceTerminator(text: string, index: number): boolean {
  const ch = text[index];
  if (!SENTENCE_END_PUNCTUATION.has(ch)) return false;
  // 英文句号 `.` 只有后面是空白、换行或文本结尾才算句末（避免切开 `v0.7.6` 或 `example.com`）。
  if (ch === '.') {
    const next = text[index + 1];
    return next === undefined || next === ' ' || next === '\t' || next === '\n' || next === '\r';
  }
  return true;
}

/** 计算光标所在段落（由空行分隔）或所在句子的起止字符偏移与 1 起行号。 */
export function findFocusRange(source: string, caretOffset: number, mode: FocusMode): FocusRange | null {
  if (mode === 'off' || source.length === 0) return null;
  const safeCaret = Math.max(0, Math.min(caretOffset, source.length));

  // 1. 先切分出当前所在段落区间（前后以空行界定）
  const lines = source.split(/\r?\n/);
  const lineStarts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < lines.length; i += 1) {
    lineStarts.push(cursor);
    cursor += lines[i].length;
    if (source[cursor] === '\r' && source[cursor + 1] === '\n') cursor += 2;
    else if (source[cursor] === '\n') cursor += 1;
  }

  let currentLineIdx = 0;
  for (let i = 0; i < lineStarts.length; i += 1) {
    if (lineStarts[i] <= safeCaret) currentLineIdx = i;
    else break;
  }

  // 若光标正好停在空行，直接聚焦该行本身
  if (lines[currentLineIdx].trim() === '') {
    const startOffset = lineStarts[currentLineIdx];
    const endOffset = startOffset + lines[currentLineIdx].length;
    return {
      startOffset,
      endOffset,
      startLine: currentLineIdx + 1,
      endLine: currentLineIdx + 1,
    };
  }

  let startLineIdx = currentLineIdx;
  while (startLineIdx > 0 && lines[startLineIdx - 1].trim() !== '') startLineIdx -= 1;
  let endLineIdx = currentLineIdx;
  while (endLineIdx + 1 < lines.length && lines[endLineIdx + 1].trim() !== '') endLineIdx += 1;

  const paraStart = lineStarts[startLineIdx];
  const paraEnd = lineStarts[endLineIdx] + lines[endLineIdx].length;

  if (mode === 'paragraph') {
    return {
      startOffset: paraStart,
      endOffset: paraEnd,
      startLine: startLineIdx + 1,
      endLine: endLineIdx + 1,
    };
  }

  // 2. 句子聚焦：在当前段落内向左右寻找最近的句末标点
  let sentStart = paraStart;
  for (let i = safeCaret - 1; i >= paraStart; i -= 1) {
    if (isSentenceTerminator(source, i)) {
      sentStart = i + 1;
      while (sentStart < safeCaret && (source[sentStart] === ' ' || source[sentStart] === '\t')) {
        sentStart += 1;
      }
      break;
    }
  }

  let sentEnd = paraEnd;
  for (let i = safeCaret; i < paraEnd; i += 1) {
    if (isSentenceTerminator(source, i)) {
      sentEnd = i + 1;
      break;
    }
  }

  return {
    startOffset: sentStart,
    endOffset: sentEnd,
    startLine: lineNumberAt(source, sentStart),
    endLine: lineNumberAt(source, sentEnd),
  };
}

export function nextFocusMode(current: FocusMode | undefined): FocusMode {
  if (!current || current === 'off') return 'paragraph';
  if (current === 'paragraph') return 'sentence';
  return 'off';
}

export function focusModeLabel(mode: FocusMode | undefined): string {
  if (mode === 'paragraph') return '段落聚焦';
  if (mode === 'sentence') return '句子聚焦';
  return '聚焦模式';
}
