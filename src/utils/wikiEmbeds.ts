/**
 * wikiEmbeds — Obsidian 风格 Wiki 嵌入（Transclusion `![[...]]`）的纯函数工具。
 *
 * 支持：
 * - `![[笔记]]`（整篇嵌入，自动剥离 Frontmatter）
 * - `![[笔记#标题]]`（嵌入指定标题到同级/更高级标题之间的完整章节）
 * - `![[笔记#^块id]]`（嵌入对应块并隐藏行尾 `^块id` 标记）
 * - `![[image.png]]`（识别为图片资源嵌入）
 *
 * 不依赖 DOM，可直接由 node:test 测试。
 */
import { parseFrontmatter } from './frontmatter.ts';
import { findBlockReferenceLine, findHeadingForWikiAnchor } from './wikiLinks.ts';

export const MAX_WIKI_EMBED_DEPTH = 3;

const IMAGE_EMBED_EXT = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;

export function isImageEmbedTarget(target: string): boolean {
  return IMAGE_EMBED_EXT.test(target.trim());
}

export function normalizeEmbedPathKey(path: string): string {
  const slash = path.replace(/\\/g, '/');
  return /^(?:[a-z]:|\/\/)/i.test(slash) ? slash.toLowerCase() : slash;
}

export function hasEmbedCycle(ancestors: ReadonlySet<string>, candidatePath: string): boolean {
  return ancestors.has(normalizeEmbedPathKey(candidatePath));
}

export interface WikiEmbedSection {
  markdown: string;
  found: boolean;
  line: number;
}

/** 从目标 Markdown 源码中抽取整篇、章节（`#标题`）或块（`#^块id`）内容。 */
export function extractWikiEmbedSection(source: string, anchor: string | null): WikiEmbedSection {
  const parsed = parseFrontmatter(source);
  const body = parsed.exists && parsed.errors.length === 0 ? parsed.body : source;
  const trimmedAnchor = anchor?.trim() ?? '';

  if (!trimmedAnchor) {
    return {
      markdown: body.trim(),
      found: true,
      line: 1,
    };
  }

  const lines = source.split(/\r?\n/);

  if (trimmedAnchor.startsWith('^')) {
    const blockLine = findBlockReferenceLine(source, trimmedAnchor);
    if (blockLine === null) {
      return { markdown: '', found: false, line: 1 };
    }
    const targetIdx = blockLine - 1;
    let start = targetIdx;
    let end = targetIdx;
    const isBlockBoundary = (line: string) =>
      line.trim() === '' || /^\s*(?:#{1,6}\s+|```|~~~|---+\s*$|\*\*\*+\s*$)/.test(line);
    while (start > 0 && !isBlockBoundary(lines[start - 1])) start -= 1;
    while (end + 1 < lines.length && !isBlockBoundary(lines[end + 1])) end += 1;
    const id = trimmedAnchor.slice(1).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blockLines = lines.slice(start, end + 1);
    blockLines[targetIdx - start] = blockLines[targetIdx - start].replace(new RegExp(`\\s*\\^${id}\\s*$`), '');
    return {
      markdown: blockLines.join('\n').trim(),
      found: true,
      line: blockLine,
    };
  }

  const heading = findHeadingForWikiAnchor(source, trimmedAnchor);
  if (!heading) {
    return { markdown: '', found: false, line: 1 };
  }

  const headingIdx = heading.line - 1;
  const headingLine = lines[headingIdx] ?? '';
  const levelMatch = /^\s*(#{1,6})\s+/.exec(headingLine);
  const targetLevel = levelMatch ? levelMatch[1].length : 1;

  let endIdx = lines.length;
  let fence: string | null = null;
  for (let i = headingIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;
    const nextHeading = /^\s*(#{1,6})\s+/.exec(line);
    if (nextHeading && nextHeading[1].length <= targetLevel) {
      endIdx = i;
      break;
    }
  }

  return {
    markdown: lines.slice(headingIdx, endIdx).join('\n').trim(),
    found: true,
    line: heading.line,
  };
}
