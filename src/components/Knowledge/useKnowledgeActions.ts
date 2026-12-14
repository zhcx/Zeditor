import { useState } from 'react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useAppStore } from '../../stores/appStore.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import type { KnowledgeTreeNode } from '../../utils/knowledgeTree.ts';

const isTauriRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const flushEdits = () => useAppStore.getState().editorView?.flushPendingEdits?.();

export interface KnowledgeActions {
  busy: boolean;
  actionError: string;
  dismissActionError: () => void;
  rename: (node: KnowledgeTreeNode, rawName: string) => Promise<void>;
  remove: (node: KnowledgeTreeNode) => Promise<void>;
}

function parentPath(path: string): string {
  return path.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
}

function sameNormalizedPath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const na = a.replace(/\\/g, '/');
  const nb = b.replace(/\\/g, '/');
  if (na === nb) return true;
  // Windows 盘符路径大小写不敏感
  if (/^[a-zA-Z]:\//.test(na) && /^[a-zA-Z]:\//.test(nb)) {
    return na.toLowerCase() === nb.toLowerCase();
  }
  return false;
}

/** 知识库树上的文件操作：重命名（含 wiki 链接同步）与移入回收站。 */
export function useKnowledgeActions(root: string): KnowledgeActions {
  const scan = useKnowledgeStore(state => state.scan);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const dismissActionError = () => setActionError('');

  const rename = async (node: KnowledgeTreeNode, rawName: string) => {
    if (node.isDirectory || !isTauriRuntime()) return;
    const name = rawName.trim();
    if (!name || name === node.name) return;
    if (/[\\/]/.test(name)) { setActionError('笔记名称不能包含斜杠'); return; }
    const fileName = /\.md$/i.test(name) ? name : `${name}.md`;
    const newPath = `${parentPath(node.path)}/${fileName}`;
    setBusy(true); setActionError('');
    try {
      await flushEdits();
      await invoke('rename_fs_item', { oldPath: node.path, newPath });
      // 文件已落盘重命名，先同步索引与已打开标签/currentFile，避免后续链接扫描失败导致状态分裂。
      knowledgeIndexService.rename(node.path, newPath);
      const title = fileName.replace(/\.md$/i, '');
      useAppStore.setState(state => ({
        currentFile: sameNormalizedPath(state.currentFile, node.path) ? newPath : state.currentFile,
        tabs: state.tabs.map(tab => (sameNormalizedPath(tab.path, node.path) ? { ...tab, path: newPath, title } : tab)),
      }));
      const preview = await invoke<{ updatedLinks: number }>('update_wiki_references', {
        oldPath: node.path,
        newPath,
        roots: [root],
        apply: false,
      });
      if (preview.updatedLinks > 0) {
        const sync = await confirmDialog(
          `有 ${preview.updatedLinks} 处链接引用了这条笔记，是否同步更新为新的标题？`,
          { title: '同步链接引用', kind: 'warning' },
        );
        if (sync) {
          await invoke('update_wiki_references', { oldPath: node.path, newPath, roots: [root], apply: true });
        }
      }
      await scan(root);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (node: KnowledgeTreeNode) => {
    if (node.isDirectory || !isTauriRuntime()) return;
    const confirmed = await confirmDialog(`将「${node.name}」移入回收站？`, {
      title: '删除笔记',
      kind: 'warning',
    });
    if (!confirmed) return;
    setBusy(true); setActionError('');
    try {
      await flushEdits();
      await invoke('delete_fs_item', { path: node.path });
      const tab = useAppStore.getState().tabs.find(candidate => sameNormalizedPath(candidate.path, node.path));
      if (tab) useAppStore.getState().closeTab(tab.id);
      knowledgeIndexService.remove(node.path);
      await scan(root);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return { busy, actionError, dismissActionError, rename, remove };
}
