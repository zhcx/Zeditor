/**
 * mathBlock — WYSIWYG 块级公式（`$$...$$` / `\[...\]`）识别、抽取与回写纯函数。
 *
 * 不依赖 DOM，可直接由 node:test 测试。
 */

export type MathDelimiterStyle = 'dollar' | 'bracket';

export interface ParsedMathBlock {
  tex: string;
  style: MathDelimiterStyle;
}

const DOLLAR_BLOCK = /^\s*\$\$([\s\S]*?)\$\$\s*$/;
const BRACKET_BLOCK = /^\s*\\\[([\s\S]*?)\\\]\s*$/;

export function parseMathBlockSource(source: string): ParsedMathBlock | null {
  const dollar = DOLLAR_BLOCK.exec(source);
  if (dollar) {
    return { tex: dollar[1].trim(), style: 'dollar' };
  }
  const bracket = BRACKET_BLOCK.exec(source);
  if (bracket) {
    return { tex: bracket[1].trim(), style: 'bracket' };
  }
  return null;
}

export function isMathBlockSource(source: string): boolean {
  return parseMathBlockSource(source) !== null;
}

export function formatMathBlockSource(tex: string, style: MathDelimiterStyle = 'dollar'): string {
  const body = tex.trim();
  if (style === 'bracket') {
    return body ? `\\[\n${body}\n\\]` : '\\[\n\n\\]';
  }
  return body ? `$$\n${body}\n$$` : '$$\n\n$$';
}

/** 计算拖拽排序的目标索引（保持与 moveBlock(from, to) 语义一致）。 */
export function computeDropMoveIndex(
  from: number,
  targetIndex: number,
  position: 'before' | 'after',
  count: number,
): number | null {
  if (from < 0 || from >= count || targetIndex < 0 || targetIndex >= count) return null;
  let destination = position === 'before' ? targetIndex : targetIndex + 1;
  if (from < destination) destination -= 1;
  destination = Math.max(0, Math.min(count - 1, destination));
  return destination === from ? null : destination;
}
