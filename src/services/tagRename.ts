/**
 * tagRename — 跨笔记原子标签重命名服务（支持 CAS 校验与失败回滚）。
 */
import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService } from './knowledgeIndex.ts';
import { isValidTagName, normalizeTagName, renameTagInMarkdown, tagMatchesFilter } from '../utils/nestedTags.ts';

interface TextDocument {
  content: string;
  encoding: string;
  fileVersion?: { size: number; sha256: string } | null;
}

interface CheckedSave {
  status: 'saved' | 'conflict';
  fileVersion?: { size: number; sha256: string } | null;
}

type Invoker = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export interface TagRenameFileChange {
  path: string;
  encoding: string;
  originalContent: string;
  updatedContent: string;
  fileVersion?: { size: number; sha256: string } | null;
  replacements: number;
}

export interface TagRenameResult {
  oldTag: string;
  newTag: string;
  updatedFiles: string[];
  totalReplacements: number;
}

/** 扫描知识库中含目标标签（及其子标签）的笔记，原子重命名并同步更新索引。 */
export async function renameTagAcrossKnowledge(
  oldTagRaw: string,
  newTagRaw: string,
  options?: {
    invoker?: Invoker;
    onFileUpdated?: (path: string, content: string, fileVersion?: { size: number; sha256: string } | null) => void;
  },
): Promise<TagRenameResult> {
  const oldTag = normalizeTagName(oldTagRaw);
  const newTag = normalizeTagName(newTagRaw);
  if (!isValidTagName(oldTag) || !isValidTagName(newTag)) {
    throw new Error('标签名只能包含字母、数字、下划线、连字符与层级斜杠 `/`');
  }
  if (oldTag === newTag) {
    return { oldTag, newTag, updatedFiles: [], totalReplacements: 0 };
  }

  const invoker = options?.invoker ?? (invoke as Invoker);
  const candidates = knowledgeIndexService
    .all()
    .filter((note) => note.tags.some((t) => tagMatchesFilter(t, oldTag)));

  const changes: TagRenameFileChange[] = [];
  for (const note of candidates) {
    const doc = await invoker<TextDocument>('read_text_document', { path: note.path });
    const { content: updatedContent, replacements } = renameTagInMarkdown(doc.content, oldTag, newTag);
    if (replacements > 0 && updatedContent !== doc.content) {
      changes.push({
        path: note.path,
        encoding: doc.encoding,
        originalContent: doc.content,
        updatedContent,
        fileVersion: doc.fileVersion ?? null,
        replacements,
      });
    }
  }

  const written: Array<{ change: TagRenameFileChange; newVersion?: { size: number; sha256: string } | null }> = [];
  try {
    for (const change of changes) {
      const res = await invoker<CheckedSave>('save_file_content_checked', {
        path: change.path,
        content: change.updatedContent,
        encoding: change.encoding,
        expectedVersion: change.fileVersion ?? null,
      });
      if (res.status !== 'saved') {
        throw new Error(`文件「${change.path}」已被外部修改，已中止并回滚标签重命名。`);
      }
      written.push({ change, newVersion: res.fileVersion ?? null });
    }
  } catch (error) {
    // 逆序回滚已写入文件，保证跨文档一致性。
    for (const entry of [...written].reverse()) {
      await invoker<CheckedSave>('save_file_content_checked', {
        path: entry.change.path,
        content: entry.change.originalContent,
        encoding: entry.change.encoding,
        expectedVersion: entry.newVersion ?? null,
      }).catch(() => undefined);
    }
    throw error;
  }

  for (const entry of written) {
    knowledgeIndexService.upsert(entry.change.path, entry.change.updatedContent);
    options?.onFileUpdated?.(entry.change.path, entry.change.updatedContent, entry.newVersion);
  }

  return {
    oldTag,
    newTag,
    updatedFiles: written.map((entry) => entry.change.path),
    totalReplacements: written.reduce((sum, entry) => sum + entry.change.replacements, 0),
  };
}
