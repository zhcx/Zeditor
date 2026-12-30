import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { useAppStore } from '../../stores/appStore.ts';
import '../../styles/knowledge.css';
import { KnowledgeTree } from './KnowledgeTree.tsx';
import { TagTree } from './TagTree.tsx';
import { KnowledgeQuickNote } from './KnowledgeQuickNote.tsx';
import { KnowledgeContextMenu, type KnowledgeContextMenuState } from './KnowledgeContextMenu.tsx';
import { useKnowledgeActions } from './useKnowledgeActions.ts';
import { KnowledgeError, KnowledgeLoading } from './KnowledgeStates.tsx';
import type { KnowledgeViewProps } from './knowledgeModel.ts';
import type { KnowledgeTreeNode } from '../../utils/knowledgeTree.ts';

export interface KnowledgePanelProps {
  root?: string;
  style?: React.CSSProperties;
  onOpenDocument?: KnowledgeViewProps['onOpenDocument'];
}

// 知识库分区在资源管理器里的折叠状态，会话内跨侧栏切换保持。
let knowledgeSectionCollapsed = false;
const isTauriRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function openKnowledgeSettings(): void {
  useAppStore.getState().setSettingsTab('knowledge');
  useAppStore.getState().setSettingsOpen(true);
}

/**
 * 资源管理器内的「知识库」分区：与工作区、大纲一致，以文件夹分级树展示笔记。
 * 支持搜索/标签筛选、右键新建·重命名·删除，文件夹增删重扫仍在 设置 → 知识库。
 */
export function KnowledgePanel({ root, style, onOpenDocument }: KnowledgePanelProps) {
  const roots = useKnowledgeStore(state => state.roots);
  const storedRoot = useKnowledgeStore(state => state.activeRoot);
  const scanning = useKnowledgeStore(state => state.scanning);
  const error = useKnowledgeStore(state => state.error);
  const revision = useKnowledgeStore(state => state.revision);
  const setRoot = useKnowledgeStore(state => state.setRoot);
  const scan = useKnowledgeStore(state => state.scan);
  const clearError = useKnowledgeStore(state => state.clearError);
  const [collapsed, setCollapsed] = useState(knowledgeSectionCollapsed);
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteDir, setQuickNoteDir] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState('');
  const [tag, setTag] = useState('');
  const [menu, setMenu] = useState<KnowledgeContextMenuState | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const renamingRef = useRef<string | null>(null);
  const initializedRoot = useRef<string | null>(null);
  const activeRoot = root?.trim() || storedRoot;
  const actions = useKnowledgeActions(activeRoot);
  const notes = useMemo(() => { void revision; return knowledgeIndexService.all(); }, [revision]);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) for (const name of note.tags) counts.set(name, (counts.get(name) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  }, [notes]);
  const noteCount = notes.length;

  useEffect(() => {
    const target = root?.trim() || storedRoot || roots[0] || '';
    if (!target || initializedRoot.current === target) return;
    initializedRoot.current = target;
    if (target !== storedRoot) void setRoot(target);
    else void scan(target);
  }, [root, storedRoot, roots, setRoot, scan]);

  const toggleCollapsed = () => { knowledgeSectionCollapsed = !collapsed; setCollapsed(!collapsed); };
  const openQuickNote = (directory?: string) => { setQuickNoteDir(directory); setQuickNoteOpen(true); setMenu(null); };
  const startRename = (node: KnowledgeTreeNode) => { renamingRef.current = node.path; setRenaming(node.path); setMenu(null); };
  const cancelRename = () => { renamingRef.current = null; setRenaming(null); };
  const commitRename = (node: KnowledgeTreeNode, name: string) => {
    if (renamingRef.current !== node.path) return;
    renamingRef.current = null;
    setRenaming(null);
    void actions.rename(node, name);
  };
  const reveal = (node: KnowledgeTreeNode) => {
    setMenu(null);
    if (isTauriRuntime()) void invoke('reveal_in_file_manager', { path: node.path }).catch(() => undefined);
  };
  const copyPath = (node: KnowledgeTreeNode) => {
    setMenu(null);
    void navigator.clipboard?.writeText(node.path).catch(() => undefined);
  };

  return (
    <section className="knowledge-panel knowledge-section explorer-section" style={style} aria-label="知识库">
      <button
        type="button"
        className="explorer-section-heading knowledge-section-toggle"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        title={collapsed ? '展开知识库' : '折叠知识库'}
      >
        <AppIcon name="chevronDown" size={14} className={`knowledge-section-chevron ${collapsed ? 'is-collapsed' : ''}`} />
        <span className="knowledge-section-title">知识库</span>
        <span className="knowledge-section-spacer" aria-hidden="true" />
        {activeRoot && noteCount > 0 && <span className="explorer-count">{noteCount}</span>}
        <span className="knowledge-section-actions">
          <span
            role="button"
            tabIndex={0}
            className="knowledge-icon-button knowledge-section-manage"
            title="新建笔记"
            aria-label="新建笔记"
            aria-pressed={quickNoteOpen}
            onClick={event => { event.stopPropagation(); openQuickNote(); }}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); openQuickNote(); } }}
          >
            <AppIcon name="filePlus" size={14} />
          </span>
          <span
            role="button"
            tabIndex={0}
            className="knowledge-icon-button knowledge-section-manage"
            title="知识库设置"
            aria-label="知识库设置"
            onClick={event => { event.stopPropagation(); openKnowledgeSettings(); }}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); openKnowledgeSettings(); } }}
          >
            <AppIcon name="settings" size={14} />
          </span>
        </span>
      </button>
      {!collapsed && (activeRoot ? (
        <>
          {noteCount > 0 && (
            <>
              <div className="knowledge-tools">
                <input
                  className="knowledge-filter"
                  aria-label="筛选知识库笔记"
                  placeholder="筛选笔记…"
                  value={filter}
                  onChange={event => setFilter(event.target.value)}
                />
                <select aria-label="按标签筛选" value={tag} onChange={event => setTag(event.target.value)}>
                  <option value="">全部标签</option>
                  {tags.map(([name, count]) => <option key={name} value={name}>{`${name}（${count}）`}</option>)}
                </select>
              </div>
              <TagTree selectedTag={tag} onSelectTag={setTag} />
            </>
          )}
          {quickNoteOpen && (
            <KnowledgeQuickNote
              directory={quickNoteDir}
              onCancel={() => { setQuickNoteOpen(false); setQuickNoteDir(undefined); }}
              onOpenDocument={onOpenDocument}
            />
          )}
          {scanning && <KnowledgeLoading />}
          {error && <KnowledgeError message={error} onDismiss={clearError} />}
          {actions.actionError && <KnowledgeError message={actions.actionError} onDismiss={actions.dismissActionError} />}
          <KnowledgeTree
            root={activeRoot}
            onOpenDocument={onOpenDocument}
            filter={filter}
            tag={tag}
            renamingPath={renaming}
            onRenameCommit={commitRename}
            onRenameCancel={cancelRename}
            onContextMenu={(node, event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, node }); }}
          />
        </>
      ) : (
        <div className="knowledge-empty knowledge-empty-block">
          <p>尚未添加知识库文件夹</p>
          <button type="button" className="knowledge-link" onClick={openKnowledgeSettings}>前往设置添加</button>
        </div>
      ))}
      {menu && (
        <KnowledgeContextMenu
          state={menu}
          onClose={() => setMenu(null)}
          onCreateNote={node => openQuickNote(node.path)}
          onRename={startRename}
          onDelete={node => { setMenu(null); void actions.remove(node); }}
          onReveal={reveal}
          onCopyPath={copyPath}
        />
      )}
    </section>
  );
}
