import { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { useAppStore } from '../../stores/appStore.ts';
import '../../styles/knowledge.css';
import { KnowledgeTree } from './KnowledgeTree.tsx';
import { KnowledgeQuickNote } from './KnowledgeQuickNote.tsx';
import { KnowledgeError, KnowledgeLoading } from './KnowledgeStates.tsx';
import type { KnowledgeViewProps } from './knowledgeModel.ts';

export interface KnowledgePanelProps {
  root?: string;
  style?: React.CSSProperties;
  onOpenDocument?: KnowledgeViewProps['onOpenDocument'];
}

// 知识库分区在资源管理器里的折叠状态，会话内跨侧栏切换保持。
let knowledgeSectionCollapsed = false;

function openKnowledgeSettings(): void {
  useAppStore.getState().setSettingsTab('knowledge');
  useAppStore.getState().setSettingsOpen(true);
}

/**
 * 资源管理器内的「知识库」分区：与工作区、大纲一致，以文件夹分级树展示笔记。
 * 文件夹增删、重扫等管理动作统一收敛到 设置 → 知识库。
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
  const initializedRoot = useRef<string | null>(null);
  const activeRoot = root?.trim() || storedRoot;
  const noteCount = useMemo(() => { void revision; return knowledgeIndexService.all().length; }, [revision]);

  useEffect(() => {
    const target = root?.trim() || storedRoot || roots[0] || '';
    if (!target || initializedRoot.current === target) return;
    initializedRoot.current = target;
    if (target !== storedRoot) void setRoot(target);
    else void scan(target);
  }, [root, storedRoot, roots, setRoot, scan]);

  const toggleCollapsed = () => { knowledgeSectionCollapsed = !collapsed; setCollapsed(!collapsed); };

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
            onClick={event => { event.stopPropagation(); setQuickNoteOpen(open => !open); }}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); setQuickNoteOpen(open => !open); } }}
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
          {quickNoteOpen && <KnowledgeQuickNote onCancel={() => setQuickNoteOpen(false)} onOpenDocument={onOpenDocument} />}
          {scanning && <KnowledgeLoading />}
          {error && <KnowledgeError message={error} onDismiss={clearError} />}
          <KnowledgeTree root={activeRoot} onOpenDocument={onOpenDocument} />
        </>
      ) : (
        <div className="knowledge-empty knowledge-empty-block">
          <p>尚未添加知识库文件夹</p>
          <button type="button" className="knowledge-link" onClick={openKnowledgeSettings}>前往设置添加</button>
        </div>
      ))}
    </section>
  );
}
