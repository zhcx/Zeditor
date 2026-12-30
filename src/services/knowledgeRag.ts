/**
 * knowledgeRag service — 从本地知识库检索与问题最相关的章节片段并生成引用溯源列表。
 */
import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService } from './knowledgeIndex.ts';
import { useAppStore } from '../stores/appStore';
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
  const allNotes = knowledgeIndexService.all();
  if (!query.trim() || allNotes.length === 0) {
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
