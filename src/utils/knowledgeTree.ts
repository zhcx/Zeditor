import type { NoteMetadata } from './metadataIndex.ts';
import { noteBasename } from './metadataIndex.ts';
import { tagMatchesFilter } from './nestedTags.ts';

export interface KnowledgeTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children: KnowledgeTreeNode[];
}

function segments(path: string): string[] {
  return path.replace(/\\/g, '/').split('/').filter(Boolean);
}

/** 把索引里的笔记按相对根目录的路径还原成文件夹层级，供资源管理器以树形展示。 */
export function buildKnowledgeTree(notes: readonly NoteMetadata[], root: string): KnowledgeTreeNode {
  const rootSegments = segments(root);
  const rootNode: KnowledgeTreeNode = {
    name: rootSegments[rootSegments.length - 1] || '知识库',
    path: root,
    isDirectory: true,
    children: [],
  };
  const directories = new Map<string, KnowledgeTreeNode>([[root, rootNode]]);

  const ensureDirectory = (parts: string[]): KnowledgeTreeNode => {
    let current = rootNode;
    let walked = root;
    for (const part of parts) {
      walked = `${walked}/${part}`;
      let next = directories.get(walked);
      if (!next) {
        next = { name: part, path: walked, isDirectory: true, children: [] };
        directories.set(walked, next);
        current.children.push(next);
      }
      current = next;
    }
    return current;
  };

  for (const note of notes) {
    const noteSegments = segments(note.path);
    if (rootSegments.length && noteSegments.slice(0, rootSegments.length).join('/') !== rootSegments.join('/')) continue;
    const relative = noteSegments.slice(rootSegments.length);
    if (!relative.length) continue;
    const parent = ensureDirectory(relative.slice(0, -1));
    parent.children.push({
      name: relative[relative.length - 1].replace(/\.md$/i, ''),
      path: note.path,
      isDirectory: false,
      children: [],
    });
  }

  sortNode(rootNode);
  return rootNode;
}

function sortNode(node: KnowledgeTreeNode): void {
  node.children.sort((a, b) => (a.isDirectory === b.isDirectory
    ? a.name.localeCompare(b.name, 'zh')
    : a.isDirectory ? -1 : 1));
  for (const child of node.children) if (child.isDirectory) sortNode(child);
}

/** 文件夹（含子树）下的笔记数量，用于树头与目录行计数。 */
export function countTreeNotes(node: KnowledgeTreeNode): number {
  return node.isDirectory ? node.children.reduce((total, child) => total + countTreeNotes(child), 0) : 1;
}

/** 按标题、路径、别名或标签筛选笔记；query 为空且 tag 为空时原样返回。 */
export function filterKnowledgeNotes(
  notes: readonly NoteMetadata[],
  query: string,
  tag: string,
): NoteMetadata[] {
  const needle = query.trim().toLocaleLowerCase();
  return notes.filter(note => {
    if (tag && !note.tags.some(noteTag => tagMatchesFilter(noteTag, tag))) return false;
    if (!needle) return true;
    return [note.title, noteBasename(note.path), note.path, ...note.tags]
      .some(value => value.toLocaleLowerCase().includes(needle));
  });
}
