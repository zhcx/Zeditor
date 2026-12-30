import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService, type KnowledgeIndexService } from '../services/knowledgeIndex.ts';
import type { NoteMetadata, NoteQuery, NoteTask } from '../utils/metadataIndex.ts';

const isDesktopRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type KnowledgeTab = 'database' | 'tasks' | 'calendar' | 'graph' | 'properties' | 'migration';
export const KNOWLEDGE_ROOTS_KEY = 'zeditor.knowledge-roots.v1';

type KnowledgeIndex = Pick<KnowledgeIndexService,
  'all' | 'get' | 'query' | 'tasks' | 'calendar' | 'graph' | 'upsert' | 'scan'> & { cancel?: () => void; clear?: () => void };

export interface KnowledgeState {
  roots: string[];
  activeRoot: string;
  activeTab: KnowledgeTab;
  scanning: boolean;
  error: string | null;
  revision: number;
  favorites: string[];
  toggleFavorite: (path: string) => void;
  setRoot: (root: string) => Promise<void>;
  removeRoot: (root: string) => void;
  scan: (root?: string) => Promise<void>;
  setActiveTab: (tab: KnowledgeTab) => void;
  clearError: () => void;
  upsertCurrentContent: (path: string, content: string) => void;
  bumpRevision: () => void;
}

function readRoots(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KNOWLEDGE_ROOTS_KEY) || '[]');
    return Array.isArray(value) ? [...new Set(value.filter((root): root is string => typeof root === 'string' && Boolean(root.trim())))] : [];
  } catch {
    return [];
  }
}

function writeRoots(roots: string[]): void {
  try { localStorage.setItem(KNOWLEDGE_ROOTS_KEY, JSON.stringify(roots)); } catch { /* Restricted storage is non-fatal. */ }
}

const FAVORITES_KEY = 'zeditor.knowledge-favorites.v1';
function readFavorites(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
    return Array.isArray(value) ? [...new Set(value.filter((path): path is string => typeof path === 'string' && Boolean(path)))] : [];
  } catch { return []; }
}
function writeFavorites(favorites: string[]): void {
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites)); } catch { /* Restricted storage is non-fatal. */ }
}

/** The store intentionally owns no document copies; selectors query the shared index on demand. */
export function createKnowledgeStore(index: KnowledgeIndex = knowledgeIndexService) {
  let scanGeneration = 0;
  const roots = readRoots();
  return create<KnowledgeState>((set, get) => ({
    roots,
    activeRoot: roots[0] || '',
    activeTab: 'database',
    scanning: false,
    error: null,
    revision: 0,
    favorites: readFavorites(),
    toggleFavorite: path => set(state => {
      const favorites = state.favorites.includes(path)
        ? state.favorites.filter(item => item !== path)
        : [...state.favorites, path];
      writeFavorites(favorites);
      return { favorites };
    }),
    setRoot: async root => {
      const normalized = root.trim();
      if (!normalized) return;
      const roots = [...new Set([...get().roots, normalized])];
      writeRoots(roots);
      set({ roots, activeRoot: normalized, error: null });
      await get().scan(normalized);
    },
    removeRoot: root => {
      const normalized = root.trim();
      if (!normalized) return;
      const remaining = get().roots.filter(item => item !== normalized);
      writeRoots(remaining);
      const wasActive = get().activeRoot === normalized;
      const nextActive = wasActive ? (remaining[0] || '') : get().activeRoot;
      if (wasActive) {
        scanGeneration += 1;
        index.cancel?.();
        // 切换/移除活动根目录时必须清空旧索引；否则残留的旧根条目会混入下一次扫描结果。
        index.clear?.();
      }
      set(state => ({ roots: remaining, activeRoot: nextActive, scanning: wasActive && !nextActive ? false : state.scanning, error: null, revision: state.revision + 1 }));
      if (wasActive && nextActive) void get().scan(nextActive);
    },
    scan: async requestedRoot => {
      const root = (requestedRoot ?? get().activeRoot).trim();
      if (!root) { set({ scanning: false, error: '请先选择知识库根目录' }); return; }
      const generation = ++scanGeneration;
      index.cancel?.();
      set({ scanning: true, error: null });
      try {
        const result = await index.scan(root);
        if (generation !== scanGeneration) return;
        if (result.cancelled) {
          set({ scanning: false, error: null });
          return;
        }
        // 桌面端后台触发 Rust SQLite WAL + FTS5 增量建库并开启 notify 实时监听（不阻塞界面）
        if (isDesktopRuntime()) {
          void invoke('knowledge_db_sync', { root }).catch(() => undefined);
        }
        const error = result.truncated
          ? `知识库扫描达到 3000 篇上限，本次为部分索引。${result.errors.length ? `另有 ${result.errors.length} 个读取错误。` : ''}`
          : result.errors.length
            ? `已扫描 ${result.scanned} 篇，${result.errors.length} 个错误：${result.errors.join('；')}`
            : null;
        set(state => ({ scanning: false, error, revision: state.revision + 1 }));
      } catch (reason) {
        if (generation !== scanGeneration) return;
        set({ scanning: false, error: `扫描失败：${reason instanceof Error ? reason.message : String(reason)}` });
      }
    },
    setActiveTab: activeTab => set({ activeTab }),
    clearError: () => set({ error: null }),
    bumpRevision: () => set(state => ({ revision: state.revision + 1 })),
    upsertCurrentContent: (path, content) => {
      if (!path) return;
      index.upsert(path, content);
      set(state => ({ revision: state.revision + 1 }));
    },
  }));
}

export const useKnowledgeStore = createKnowledgeStore();

export function createKnowledgeSelectors(index: KnowledgeIndex = knowledgeIndexService) {
  return {
    selectDatabase: (state: KnowledgeState, filter: NoteQuery = {}) => { void state; return index.query(filter); },
    selectTasks: (state: KnowledgeState, filter: { done?: boolean; tag?: string } = {}) => { void state; return index.tasks(filter); },
    selectCalendar: (state: KnowledgeState, month: string) => { void state; return index.calendar(month); },
    selectGraph: (state: KnowledgeState) => { void state; return index.graph(); },
    selectNote: (state: KnowledgeState, path: string): NoteMetadata | undefined => { void state; return index.get(path); },
  };
}

export const knowledgeSelectors = createKnowledgeSelectors();
export type { NoteMetadata, NoteTask };
