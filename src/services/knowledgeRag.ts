/**
 * knowledgeRag service — 从本地知识库检索与问题最相关的章节片段并生成引用溯源列表。
 */
import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService } from './knowledgeIndex.ts';
import { useAppStore } from '../stores/appStore';
import { useKnowledgeStore } from '../stores/knowledgeStore.ts';
import {
  buildRagPromptContext,
  chunkMarkdownByHeadings,
  rankCandidateNotes,
  rankRagPassages,
  type RagCitation,
  type RagPassage,
} from '../utils/knowledgeRag.ts';

const isDesktopRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function retrieveKnowledgeRag(
  query: string,
  topK = 5,
): Promise<{ citations: RagCitation[]; context: string }> {
  if (!query.trim()) {
    return { citations: [], context: '' };
  }

  // 桌面端快路径：直接走 Rust SQLite FTS5 BM25（50,000 篇内 < 5ms，支持结构化 DSL）。
  const activeRoot = useKnowledgeStore.getState().activeRoot;
  if (isDesktopRuntime() && activeRoot) {
    try {
      const nativeHits = await invoke<RagCitation[]>('knowledge_db_rag', {
        root: activeRoot,
        query,
        topK,
      });
      if (nativeHits.length > 0) {
        return {
          citations: nativeHits,
          context: buildRagPromptContext(nativeHits),
        };
      }
    } catch {
      // 回退至前端内存 BM25 检索路径
    }
  }

  const allNotes = knowledgeIndexService.all();
  if (allNotes.length === 0) {
    return { citations: [], context: '' };
  }

  const candidates = rankCandidateNotes(query, allNotes, 12);
  if (candidates.length === 0) {
    return { citations: [], context: '' };
  }

  const openTabs = useAppStore.getState().tabs;
  const openMap = new Map<string, string>();
  for (const tab of openTabs) {
    if (tab.path) openMap.set(tab.path.replace(/\\/g, '/').toLowerCase(), tab.content);
  }

  const passages: RagPassage[] = [];
  for (const note of candidates) {
    const key = note.path.replace(/\\/g, '/').toLowerCase();
    let content = openMap.get(key);
    if (content === undefined && isDesktopRuntime()) {
      try {
        const doc = await invoke<{ content: string }>('read_text_document', { path: note.path });
        content = doc.content;
      } catch {
        content = note.searchText;
      }
    }
    const text = content ?? note.searchText;
    passages.push(...chunkMarkdownByHeadings(note.path, note.title, text, note.tags));
  }

  const citations = rankRagPassages(query, passages, topK);
  return {
    citations,
    context: buildRagPromptContext(citations),
  };
}
