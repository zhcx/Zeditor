/**
 * knowledgeRag — 零外部依赖的本地知识库 RAG 检索引擎（中英混合分词 + 章节切块 + BM25 排序 + 溯源提示词）。
 *
 * 不依赖 DOM 或外部向量服务，可直接由 node:test 测试。
 */
import { parseFrontmatter } from './frontmatter.ts';
import type { NoteMetadata } from './metadataIndex.ts';

export interface RagPassage {
  path: string;
  title: string;
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
  tags: string[];
}

export interface RagCitation {
  index: number;
  path: string;
  title: string;
  heading: string;
  startLine: number;
  endLine: number;
  snippet: string;
  score: number;
}

const MAX_PASSAGE_CHARS = 900;

/** 中英混合分词：英文/数字词元小写归一化，中文连续片段按双字 bigram（单字保留）切分。 */
export function tokenizeForRag(input: string): string[] {
  const tokens: string[] = [];
  const lower = input.toLocaleLowerCase();

  for (const match of lower.matchAll(/[a-z0-9_.-]{2,}/g)) {
    tokens.push(match[0]);
  }
  for (const match of lower.matchAll(/[\p{Script=Han}]+/gu)) {
    const seg = match[0];
    if (seg.length === 1) {
      tokens.push(seg);
    } else {
      for (let i = 0; i < seg.length - 1; i += 1) {
        tokens.push(seg.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

/** 按 Markdown 标题切分文档为带精确起止行号的语义段落块（自动剥离 Frontmatter 并保留行号偏移）。 */
export function chunkMarkdownByHeadings(
  path: string,
  title: string,
  source: string,
  tags: readonly string[] = [],
): RagPassage[] {
  const parsed = parseFrontmatter(source);
  const body = parsed.exists && parsed.errors.length === 0 ? parsed.body : source;
  const lineOffset = parsed.exists && parsed.errors.length === 0
    ? source.slice(0, source.length - body.length).split(/\r?\n/).length - 1
    : 0;

  const lines = body.split(/\r?\n/);
  const passages: RagPassage[] = [];

  let currentHeading = title;
  let chunkStart = 1 + lineOffset;
  let buffer: string[] = [];
  let fence: string | null = null;

  const flush = (endLine: number) => {
    const joined = buffer.join('\n').trim();
    if (!joined) return;
    if (joined.length <= MAX_PASSAGE_CHARS) {
      passages.push({
        path,
        title,
        heading: currentHeading,
        startLine: chunkStart,
        endLine,
        text: joined,
        tags: [...tags],
      });
      return;
    }
    // 过长章节按空行拆成子块，保持行号近似对齐
    const subParts = joined.split(/\n{2,}/);
    let subBuffer = '';
    let subLine = chunkStart;
    for (const part of subParts) {
      if (subBuffer && subBuffer.length + part.length + 2 > MAX_PASSAGE_CHARS) {
        const span = subBuffer.split('\n').length;
        passages.push({
          path,
          title,
          heading: currentHeading,
          startLine: subLine,
          endLine: Math.min(endLine, subLine + span - 1),
          text: subBuffer.trim(),
          tags: [...tags],
        });
        subLine = Math.min(endLine, subLine + span + 1);
        subBuffer = part;
      } else {
        subBuffer = subBuffer ? `${subBuffer}\n\n${part}` : part;
      }
    }
    if (subBuffer.trim()) {
      passages.push({
        path,
        title,
        heading: currentHeading,
        startLine: subLine,
        endLine,
        text: subBuffer.trim(),
        tags: [...tags],
      });
    }
  };

  lines.forEach((line, index) => {
    const absLine = index + 1 + lineOffset;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      buffer.push(line);
      return;
    }
    if (!fence) {
      const headingMatch = /^\s*#{1,6}\s+(.+?)\s*#*$/.exec(line);
      if (headingMatch) {
        flush(Math.max(chunkStart, absLine - 1));
        currentHeading = headingMatch[1].trim();
        chunkStart = absLine;
        buffer = [line];
        return;
      }
    }
    buffer.push(line);
  });

  flush(lines.length + lineOffset);
  return passages;
}

/** 在内存中快速初筛最相关的候选笔记（避免对数千篇笔记全量读盘）。 */
export function rankCandidateNotes(
  query: string,
  notes: readonly NoteMetadata[],
  limit = 12,
): NoteMetadata[] {
  const queryTokens = Array.from(new Set(tokenizeForRag(query)));
  if (queryTokens.length === 0 || notes.length === 0) return [];

  const scored = notes.map((note) => {
    const titleLower = note.title.toLocaleLowerCase();
    const headingText = note.headings.map((h) => h.text).join(' ').toLocaleLowerCase();
    const tagText = note.tags.join(' ').toLocaleLowerCase();
    const bodyLower = note.searchText.toLocaleLowerCase();

    let score = 0;
    for (const token of queryTokens) {
      if (titleLower.includes(token)) score += 6;
      if (headingText.includes(token)) score += 4;
      if (tagText.includes(token)) score += 3;
      if (bodyLower.includes(token)) score += 1.5;
    }
    return { note, score };
  });

  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.note);
}

/** BM25 段落排序，返回带编号与摘要的引用列表。 */
export function rankRagPassages(
  query: string,
  passages: readonly RagPassage[],
  topK = 5,
): RagCitation[] {
  const queryTokens = Array.from(new Set(tokenizeForRag(query)));
  if (queryTokens.length === 0 || passages.length === 0) return [];

  const docs = passages.map((passage) => {
    const bodyTokens = tokenizeForRag(passage.text);
    const metaTokens = tokenizeForRag(`${passage.title} ${passage.heading} ${passage.tags.join(' ')}`);
    const tf = new Map<string, number>();
    for (const token of bodyTokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    for (const token of metaTokens) tf.set(token, (tf.get(token) ?? 0) + 2.5);
    return { passage, tf, length: Math.max(1, bodyTokens.length + metaTokens.length) };
  });

  const N = docs.length;
  const avgLen = docs.reduce((sum, doc) => sum + doc.length, 0) / N;
  const df = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const doc of docs) if (doc.tf.has(token)) count += 1;
    df.set(token, count);
  }

  const k1 = 1.5;
  const b = 0.75;

  const ranked = docs
    .map((doc) => {
      let score = 0;
      for (const token of queryTokens) {
        const freq = doc.tf.get(token) ?? 0;
        if (freq === 0) continue;
        const docFreq = df.get(token) ?? 0;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (doc.length / avgLen))));
      }
      return { passage: doc.passage, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, bEntry) => bEntry.score - a.score)
    .slice(0, topK);

  return ranked.map((entry, idx) => ({
    index: idx + 1,
    path: entry.passage.path,
    title: entry.passage.title,
    heading: entry.passage.heading,
    startLine: entry.passage.startLine,
    endLine: entry.passage.endLine,
    snippet: entry.passage.text.replace(/\s+/g, ' ').trim().slice(0, 260),
    score: Number(entry.score.toFixed(3)),
  }));
}

/** 构造带溯源约束的 RAG 上下文提示词。 */
export function buildRagPromptContext(citations: readonly RagCitation[]): string {
  if (citations.length === 0) return '';
  const blocks = citations.map((item) => (
    `[${item.index}] 《${item.title}》 § ${item.heading}（第 ${item.startLine}-${item.endLine} 行）\n${item.snippet}`
  ));
  return [
    '以下片段检索自用户的本地知识库。请优先基于这些资料作答，并在对应结论后使用 [1]、[2] 标注引用来源；若知识库未覆盖，请明确说明：',
    '',
    ...blocks,
  ].join('\n');
}
