/**
 * nestedTags — 嵌套标签树（`#父标签/子标签`）与全局标签重命名纯函数。
 *
 * 不依赖 DOM，可直接由 node:test 测试。
 */
import { parseFrontmatter, updateFrontmatter } from './frontmatter.ts';
import type { NoteMetadata } from './metadataIndex.ts';

export interface TagTreeNode {
  /** 当前段名（如 `Zeditor`）。 */
  name: string;
  /** 完整路径（如 `工作/项目/Zeditor`）。 */
  fullPath: string;
  /** 直接带有该标签的文档数。 */
  directCount: number;
  /** 该标签及其所有子标签命中的去重文档总数。 */
  totalCount: number;
  children: TagTreeNode[];
}

export function normalizeTagName(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
}

export function isValidTagName(raw: string): boolean {
  const normalized = normalizeTagName(raw);
  if (!normalized) return false;
  return /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u.test(normalized);
}

/** 前缀匹配：选中 `#工作` 时自动匹配 `#工作` 与 `#工作/项目`。 */
export function tagMatchesFilter(noteTag: string, filterTag: string): boolean {
  const normalizedNote = normalizeTagName(noteTag);
  const normalizedFilter = normalizeTagName(filterTag);
  if (!normalizedFilter) return true;
  return normalizedNote === normalizedFilter || normalizedNote.startsWith(`${normalizedFilter}/`);
}

/** 将索引内所有笔记的标签汇总为带去重计数的层级树。 */
export function buildTagTree(notes: readonly Pick<NoteMetadata, 'path' | 'tags'>[]): TagTreeNode[] {
  interface MutableNode {
    name: string;
    fullPath: string;
    directPaths: Set<string>;
    totalPaths: Set<string>;
    children: Map<string, MutableNode>;
  }

  const roots = new Map<string, MutableNode>();

  const ensureChild = (map: Map<string, MutableNode>, name: string, fullPath: string): MutableNode => {
    let existing = map.get(name);
    if (!existing) {
      existing = { name, fullPath, directPaths: new Set(), totalPaths: new Set(), children: new Map() };
      map.set(name, existing);
    }
    return existing;
  };

  for (const note of notes) {
    for (const rawTag of note.tags) {
      const normalized = normalizeTagName(rawTag);
      if (!normalized) continue;
      const parts = normalized.split('/');
      let currentMap = roots;
      let walked = '';
      parts.forEach((part, index) => {
        walked = walked ? `${walked}/${part}` : part;
        const node = ensureChild(currentMap, part, walked);
        node.totalPaths.add(note.path);
        if (index === parts.length - 1) node.directPaths.add(note.path);
        currentMap = node.children;
      });
    }
  }

  const finalize = (map: Map<string, MutableNode>): TagTreeNode[] =>
    [...map.values()]
      .map((node): TagTreeNode => ({
        name: node.name,
        fullPath: node.fullPath,
        directCount: node.directPaths.size,
        totalCount: node.totalPaths.size,
        children: finalize(node.children),
      }))
      .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name, 'zh'));

  return finalize(roots);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewriteTagValue(tag: string, oldNorm: string, newNorm: string): { value: string; changed: boolean } {
  const hasHash = tag.trim().startsWith('#');
  const norm = normalizeTagName(tag);
  if (norm === oldNorm) {
    return { value: hasHash ? `#${newNorm}` : newNorm, changed: true };
  }
  if (norm.startsWith(`${oldNorm}/`)) {
    const renamed = `${newNorm}${norm.slice(oldNorm.length)}`;
    return { value: hasHash ? `#${renamed}` : renamed, changed: true };
  }
  return { value: tag, changed: false };
}

/**
 * 在单篇 Markdown 中安全重命名标签（含子标签层级迁移）：
 * - 同步更新 YAML Frontmatter 的 `tags` / `tag` 字段（保留注释和未知字段）；
 * - 同步更新正文中的 `#oldTag` 与 `#oldTag/...`，自动跳过围栏代码块与行内代码。
 */
export function renameTagInMarkdown(
  source: string,
  oldTag: string,
  newTag: string,
): { content: string; replacements: number } {
  const oldNorm = normalizeTagName(oldTag);
  const newNorm = normalizeTagName(newTag);
  if (!oldNorm || !newNorm || oldNorm === newNorm) {
    return { content: source, replacements: 0 };
  }

  let updated = source;
  let replacements = 0;

  // 1. 更新 Frontmatter 中的 tags / tag
  const parsed = parseFrontmatter(updated);
  if (parsed.exists && parsed.errors.length === 0) {
    const patches: Record<string, unknown> = {};
    for (const key of ['tags', 'tag'] as const) {
      if (!(key in parsed.data)) continue;
      const value = parsed.data[key];
      if (Array.isArray(value)) {
        let anyChanged = false;
        const nextList = value.map((item) => {
          if (typeof item !== 'string') return item;
          const rewritten = rewriteTagValue(item, oldNorm, newNorm);
          if (rewritten.changed) {
            anyChanged = true;
            replacements += 1;
          }
          return rewritten.value;
        });
        if (anyChanged) patches[key] = nextList;
      } else if (typeof value === 'string') {
        const parts = value.split(/([,，\s]+)/);
        let anyChanged = false;
        const nextString = parts.map((segment, idx) => {
          if (idx % 2 === 1 || !segment.trim()) return segment;
          const rewritten = rewriteTagValue(segment, oldNorm, newNorm);
          if (rewritten.changed) {
            anyChanged = true;
            replacements += 1;
          }
          return rewritten.value;
        }).join('');
        if (anyChanged) patches[key] = nextString;
      }
    }
    if (Object.keys(patches).length > 0) {
      updated = updateFrontmatter(updated, patches);
    }
  }

  // 2. 更新正文中的行内标签，跳过 frontmatter 区间、围栏代码块与行内代码
  const afterFm = parseFrontmatter(updated);
  const bodyStart = afterFm.exists && afterFm.range ? afterFm.range.end : 0;
  const prefix = updated.slice(0, bodyStart);
  const body = updated.slice(bodyStart);

  const tagPattern = new RegExp(
    `(^|[\\s])#(${escapeRegExp(oldNorm)})((?:\\/[\\p{L}\\p{N}_-]+)*)(?![\\p{L}\\p{N}_/-])`,
    'gu',
  );

  const lines = body.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let fence: string | null = null;
  const rewrittenBody = lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      return line;
    }
    if (fence) return line;

    // 切分行内代码段，只替换非代码部分
    return line.split(/(`[^`\n]*`)/g).map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(tagPattern, (_match, lead: string, _base: string, tail: string) => {
        replacements += 1;
        return `${lead}#${newNorm}${tail}`;
      });
    }).join('');
  }).join('');

  return { content: prefix + rewrittenBody, replacements };
}
