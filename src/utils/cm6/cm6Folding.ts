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

/**
 * 单趟扫描整篇文档，一次性计算每一行（0-indexed）的折叠范围。
 *
 * 语义与逐行调用 `computeMarkdownFoldRange(lines, i)` 完全一致，但复杂度由
 * O(行数²) 降为 O(行数)，供 `foldService` 在整篇文档上缓存复用：
 * `foldGutter` 每次视口变化都会为可视行逐行调用 `foldService`，若每行都重扫全文，
 * 长文档滚动会出现数百毫秒级卡顿。
 */
export function computeAllMarkdownFoldRanges(
  lines: readonly LineSlice[],
): (FoldRange | null)[] {
  const ranges: (FoldRange | null)[] = new Array(lines.length).fill(null);
  if (lines.length === 0) return ranges;

  const firstTrimmed = lines[0].text.trim();

  // 1. YAML Frontmatter（仅文档首行 ---）
  if (firstTrimmed === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const t = lines[i].text.trim();
      if (t === '---' || t === '...') {
        ranges[0] = { from: lines[0].to, to: lines[i].to };
        break;
      }
    }
  }

  // 标题折叠扫描态：Frontmatter 与围栏代码块（与原逐行扫描的「只看前序行」口径一致）
  let hfInFrontmatter = firstTrimmed === '---';
  let hfFenceChar: string | null = null;

  // 围栏折叠状态：记录当前未闭合围栏的起始行
  let fenceOpenChar: string | null = null;
  let fenceOpenIndex = -1;

  // 块级公式状态：所有 `$$` 行参与配对（与原逐行扫描不区分围栏/正文的口径一致）
  let mathOpenIndex = -1;

  // 标题栈：遇到同级或更高级标题时闭合
  const headingStack: { index: number; level: number }[] = [];
  const closeHeading = (openIndex: number, endIndex: number) => {
    let end = endIndex;
    while (end > openIndex && lines[end].text.trim() === '') {
      end -= 1;
    }
    if (end > openIndex) {
      ranges[openIndex] = { from: lines[openIndex].to, to: lines[end].to };
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.text.trim();

    // 1) 标题折叠：基于前序行状态判断该标题是否处于 Frontmatter / 围栏代码块内
    const headingMatch = HEADING_LEVEL_RE.exec(line.text);
    if (headingMatch && !hfInFrontmatter && hfFenceChar === null) {
      const level = headingMatch[1].length;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        const popped = headingStack.pop();
        if (popped) closeHeading(popped.index, i - 1);
      }
      headingStack.push({ index: i, level });
    }

    // 2) 更新标题扫描的 Frontmatter / 围栏状态（对应原逐行扫描循环）
    if (hfInFrontmatter) {
      if (i > 0 && (trimmed === '---' || trimmed === '...')) {
        hfInFrontmatter = false;
      }
    } else {
      const hfFenceMatch = FENCE_RE.exec(line.text);
      if (hfFenceMatch) {
        if (!hfFenceChar) {
          hfFenceChar = hfFenceMatch[1][0];
        } else if (hfFenceChar === hfFenceMatch[1][0] && !hfFenceMatch[2].trim()) {
          hfFenceChar = null;
        }
      }
    }

    // 3) 围栏代码块折叠：起始围栏在遇到同字符且无 info 的闭合围栏时生成范围
    const fenceMatch = FENCE_RE.exec(line.text);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      if (fenceOpenChar === null) {
        fenceOpenChar = markerChar;
        fenceOpenIndex = i;
      } else if (fenceOpenChar === markerChar && !fenceMatch[2].trim()) {
        if (fenceOpenIndex >= 0) {
          ranges[fenceOpenIndex] = { from: lines[fenceOpenIndex].to, to: line.to };
        }
        fenceOpenChar = null;
        fenceOpenIndex = -1;
      }
    }

    // 4) 块级公式折叠：首个 `$$` 与后续首个 `$$` 配对
    if (trimmed === '$$') {
      if (mathOpenIndex < 0) {
        mathOpenIndex = i;
      } else {
        ranges[mathOpenIndex] = { from: lines[mathOpenIndex].to, to: line.to };
        mathOpenIndex = -1;
      }
    }
  }

  // 剩余未闭合标题延伸到文末
  for (const open of headingStack) {
    closeHeading(open.index, lines.length - 1);
  }

  return ranges;
}
