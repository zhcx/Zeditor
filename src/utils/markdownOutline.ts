export interface MarkdownHeading {
  level: number;
  text: string;
  line: number;
}

interface DocumentWithContent {
  id: string;
  content: string;
}

/**
 * Setext 下划线（`---` / `===`）能否给这一行定级。
 *
 * 列表项、引用、缩进代码、引用定义、围栏、分隔线都会把下一行吞进自己的结构里，
 * 此时那行 `---` 不是下划线（而是分隔线、表格分隔行或普通文本），文本行也就不是标题。
 * 不加这个判断，大纲会把 `- 丙\n---` 这类内容当 H2 列出来，与正文渲染结果对不上。
 */
function isSetextHeadingText(line: string, underline: string): boolean {
  if (/^(?: {4,}|\t)/.test(line)) return false;
  if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[\t ]/.test(line)) return false;
  if (/^ {0,3}>/.test(line)) return false;
  if (/^ {0,3}\[[^\]]*\]:/.test(line)) return false;
  if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) return false;
  // 文本行本身就是分隔线时不会再被下一行定级。
  if (/^ {0,3}(?:(?:-[\t ]*){3,}|(?:\*[\t ]*){3,}|(?:_[\t ]*){3,})$/.test(line)) return false;
  // 表格行后面跟 `---` 是表格分隔行（构成表格），跟 `===` 才是下划线。
  if (underline === '-' && /^ {0,3}\|/.test(line)) return false;
  return true;
}

export function createOutlineDetectionKey(documentId: string | null, hasHeadings: boolean): string {
  return `${documentId ?? 'unbound'}:${hasHeadings ? 'headings' : 'empty'}`;
}

export function shouldAutoRevealOutline(
  previousDetectionKey: string | null,
  currentDetectionKey: string,
  hasHeadings: boolean,
  outlineVisible: boolean,
): boolean {
  return previousDetectionKey !== currentDetectionKey && hasHeadings && !outlineVisible;
}

export function selectActiveDocumentContent(
  documents: DocumentWithContent[],
  activeDocumentId: string | null,
  fallbackContent: string,
): string {
  return documents.find((document) => document.id === activeDocumentId)?.content ?? fallbackContent;
}

export function parseMarkdownHeadings(content: string): MarkdownHeading[] {
  const lines = content.split(/\r?\n/);
  const headings: MarkdownHeading[] = [];
  let fence: { marker: '`' | '~'; length: number } | null = null;
  let startIndex = 0;

  // 跳过文档顶部的 YAML Frontmatter（`---\nkey: val\n---`），避免闭合 `---` 把末行属性误判为 Setext H2。
  if (lines.length >= 3 && lines[0].replace(/^\uFEFF/, '').trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed === '---' || trimmed === '...') {
        const inner = lines.slice(1, i);
        const looksLikeYaml = inner.some((item) => /^[A-Za-z0-9_.-]+\s*:/.test(item.trim()));
        if (looksLikeYaml) startIndex = i + 1;
        break;
      }
      if (/^#{1,6}\s+/.test(trimmed)) break;
    }
  }

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = index === 0 ? lines[index].replace(/^\uFEFF/, '') : lines[index];
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~';
      const rest = line.slice(fenceMatch[0].length);
      if (!fence) {
        // 反引号围栏的信息串不能包含反引号，否则它是普通文本。
        if (marker !== '`' || !rest.includes('`')) fence = { marker, length: fenceMatch[1].length };
      } else if (fence.marker === marker && fenceMatch[1].length >= fence.length && /^[\t ]*$/.test(rest)) {
        fence = null;
      }
      continue;
    }
    if (fence) continue;

    const atxMatch = line.match(/^ {0,3}(#{1,6})(?:[\t ]+|$)(.*)$/);
    if (atxMatch) {
      const text = atxMatch[2].replace(/[\t ]+#+[\t ]*$/, '').trim();
      if (text) headings.push({ level: atxMatch[1].length, text, line: index + 1 });
      continue;
    }

    const nextLine = lines[index + 1];
    const setextMatch = nextLine?.match(/^ {0,3}(=+|-+)[\t ]*$/);
    const text = line.trim();
    // Setext 下划线只能给「普通段落」定级。列表项、引用、表格行、缩进代码后面的 `---`
    // 在解析器里是分隔线（或继续留在列表/表格里），不是下划线；不加这个判断，
    // 大纲会把 `- 丙` 这类列表项当成 H2 列出来，与正文渲染结果不一致。
    if (text && setextMatch && isSetextHeadingText(line, setextMatch[1][0])) {
      headings.push({ level: setextMatch[1][0] === '=' ? 1 : 2, text, line: index + 1 });
      index += 1;
    }
  }

  return headings;
}

/**
 * Scrollspy：按当前源行定位所属章节的标题行。
 *
 * `headings` 必须按行号升序（`parseMarkdownHeadings` 的输出顺序）。取最后一个 `line <= currentLine`
 * 的标题；当前行在第一个标题之前（如文档顶部仍是前言）时返回 `null`，不高亮任何章节。
 */
export function resolveActiveHeading(headings: MarkdownHeading[], currentLine: number): number | null {
  let active: number | null = null;
  for (const heading of headings) {
    if (heading.line <= currentLine) active = heading.line;
    else break;
  }
  return active;
}

/**
 * 大纲层级折叠：计算「可折叠」的标题行集合——下一个标题层级更深（即有子标题）的标题。
 * 只有这些标题会在大纲里获得折叠箭头。
 */
export function findCollapsibleHeadingLines(headings: MarkdownHeading[]): Set<number> {
  const collapsible = new Set<number>();
  for (let index = 0; index < headings.length - 1; index += 1) {
    if (headings[index + 1].level > headings[index].level) collapsible.add(headings[index].line);
  }
  return collapsible;
}

/**
 * 按折叠标题行集合过滤大纲列表：隐藏被折叠标题内部层级更深的子标题，直到遇到层级
 * 小于等于该折叠标题的标题（离开子树）为止。被折叠标题自身保持可见。
 */
export function filterCollapsedHeadings(headings: MarkdownHeading[], collapsedLines: Set<number>): MarkdownHeading[] {
  if (collapsedLines.size === 0) return headings;
  const visible: MarkdownHeading[] = [];
  let collapsedLevel: number | null = null;
  for (const heading of headings) {
    if (collapsedLevel !== null) {
      if (heading.level > collapsedLevel) continue;
      collapsedLevel = null;
    }
    visible.push(heading);
    if (collapsedLines.has(heading.line)) collapsedLevel = heading.level;
  }
  return visible;
}
