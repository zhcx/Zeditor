/**
 * cm6Folding — Markdown 标题层级、围栏代码块、块级公式与 Frontmatter 折叠范围计算纯函数。
 * 供 CodeMirror 6 foldService + foldGutter 使用，不依赖 DOM，可直接单测。
 */
import type { LineSlice } from './livePreviewRules.ts';

const HEADING_LEVEL_RE = /^(#{1,6})(?:[ \t]+|$)/;
const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;

export interface FoldRange {
  from: number;
  to: number;
}

/**
 * 计算指定行（0-indexed）可折叠的字符区间 `[from, to]`。
 * 返回 `null` 表示该行不可折叠。
 */
export function computeMarkdownFoldRange(
  lines: readonly LineSlice[],
  lineIndex: number,
): FoldRange | null {
  const line = lines[lineIndex];
  if (!line) return null;
  const trimmed = line.text.trim();

  // 1. YAML Frontmatter（仅文档首行 `---`）
  if (lineIndex === 0 && trimmed === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const t = lines[i].text.trim();
      if (t === '---' || t === '...') {
        return i > 0 ? { from: line.to, to: lines[i].to } : null;
      }
    }
    return null;
  }

  // 2. 围栏代码块（``` 或 ~~~）
  const fenceOpen = FENCE_RE.exec(line.text);
  if (fenceOpen) {
    // 若该行本身是某个围栏的闭合行，则不可再次向下折叠
    let openFence: string | null = null;
    for (let i = 0; i < lineIndex; i += 1) {
      const m = FENCE_RE.exec(lines[i].text);
      if (!m) continue;
      if (!openFence) openFence = m[1][0];
      else if (openFence === m[1][0] && !m[2].trim()) openFence = null;
    }
    if (openFence !== null) return null;

    const markerChar = fenceOpen[1][0];
    for (let i = lineIndex + 1; i < lines.length; i += 1) {
      const m = FENCE_RE.exec(lines[i].text);
      if (m && m[1][0] === markerChar && !m[2].trim()) {
        return { from: line.to, to: lines[i].to };
      }
    }
    return null;
  }

  // 3. 块级数学公式 $$ ... $$
  if (trimmed === '$$') {
    let openMath = false;
    for (let i = 0; i < lineIndex; i += 1) {
      if (lines[i].text.trim() === '$$') openMath = !openMath;
    }
    if (openMath) return null;
    for (let i = lineIndex + 1; i < lines.length; i += 1) {
      if (lines[i].text.trim() === '$$') {
        return { from: line.to, to: lines[i].to };
      }
    }
    return null;
  }

  // 4. ATX 标题层级折叠（跳过代码块内部的 `#` 注释）
  const headingMatch = HEADING_LEVEL_RE.exec(line.text);
  if (!headingMatch) return null;

  // 确认当前标题行不在围栏代码块或 Frontmatter 内部
  let inFence: string | null = null;
  let inFrontmatter = lines[0]?.text.trim() === '---';
  for (let i = 0; i < lineIndex; i += 1) {
    const t = lines[i].text.trim();
    if (inFrontmatter) {
      if (i > 0 && (t === '---' || t === '...')) inFrontmatter = false;
      continue;
    }
    const m = FENCE_RE.exec(lines[i].text);
    if (m) {
      if (!inFence) inFence = m[1][0];
      else if (inFence === m[1][0] && !m[2].trim()) inFence = null;
    }
  }
  if (inFrontmatter || inFence !== null) return null;

  const targetLevel = headingMatch[1].length;
  let endIndex = lines.length - 1;
  let scanFence: string | null = null;

  for (let i = lineIndex + 1; i < lines.length; i += 1) {
    const m = FENCE_RE.exec(lines[i].text);
    if (m) {
      if (!scanFence) scanFence = m[1][0];
      else if (scanFence === m[1][0] && !m[2].trim()) scanFence = null;
      continue;
    }
    if (scanFence !== null) continue;

    const nextHeading = HEADING_LEVEL_RE.exec(lines[i].text);
    if (nextHeading && nextHeading[1].length <= targetLevel) {
      endIndex = i - 1;
      break;
    }
  }

  // 去掉章节末尾空行，保持折叠后与下一标题间呼吸感
  while (endIndex > lineIndex && lines[endIndex].text.trim() === '') {
    endIndex -= 1;
  }

  if (endIndex <= lineIndex) return null;
  return { from: line.to, to: lines[endIndex].to };
}
