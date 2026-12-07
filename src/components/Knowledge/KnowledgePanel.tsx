import { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import '../../styles/knowledge.css';
import { KnowledgeTabs } from './KnowledgeTabs.tsx';
import { KnowledgeError, KnowledgeLoading } from './KnowledgeStates.tsx';
import { KnowledgeSetup } from './KnowledgeSetup.tsx';
import { KnowledgeSummary } from './KnowledgeSummary.tsx';
import { KnowledgeQuickNote } from './KnowledgeQuickNote.tsx';
import { DatabaseView } from './DatabaseView.tsx';
import { TasksView } from './TasksView.tsx';
import { CalendarView } from './CalendarView.tsx';
import { GraphView } from './GraphView.tsx';
import { PropertiesView } from './PropertiesView.tsx';
import { MigrationView } from './MigrationView.tsx';
import type { KnowledgeViewProps } from './knowledgeModel.ts';

export interface KnowledgePanelProps {
  root?: string;
  style?: React.CSSProperties;
  onOpenDocument?: KnowledgeViewProps['onOpenDocument'];
}

// 知识库分区在资源管理器里的折叠状态，会话内跨侧栏切换保持。
let knowledgeSectionCollapsed = false;

export function KnowledgePanel({ root, style, onOpenDocument }: KnowledgePanelProps) {
  const roots = useKnowledgeStore(state => state.roots);
  const storedRoot = useKnowledgeStore(state => state.activeRoot);
  const activeTab = useKnowledgeStore(state => state.activeTab);
  const scanning = useKnowledgeStore(state => state.scanning);
  const error = useKnowledgeStore(state => state.error);
  const revision = useKnowledgeStore(state => state.revision);
  const setRoot = useKnowledgeStore(state => state.setRoot);
  const removeRoot = useKnowledgeStore(state => state.removeRoot);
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

  const viewProps = { onOpenDocument, onCreateNote: () => setQuickNoteOpen(true) };
  const view = activeTab === 'database' ? <DatabaseView {...viewProps} />
    : activeTab === 'tasks' ? <TasksView {...viewProps} />
      : activeTab === 'calendar' ? <CalendarView {...viewProps} />
        : activeTab === 'graph' ? <GraphView {...viewProps} />
          : activeTab === 'properties' ? <PropertiesView /> : <MigrationView />;

  const toggleCollapsed = () => { knowledgeSectionCollapsed = !collapsed; setCollapsed(!collapsed); };

  return (
    <section className="knowledge-panel knowledge-section" style={style} aria-label="知识库">
      <button
        type="button"
        className="explorer-section-heading knowledge-section-toggle"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        title={collapsed ? '展开知识库' : '折叠知识库'}
      >
        <AppIcon name="chevronDown" size={14} className={`knowledge-section-chevron ${collapsed ? 'is-collapsed' : ''}`} />
        <span>知识库</span>
        {activeRoot && <span className="explorer-count">{noteCount}</span>}
      </button>
      {!collapsed && (activeRoot ? (
        <>
          <div className="knowledge-root-bar">
            <AppIcon name="folder" size={14} />
            <select aria-label="知识库根目录" value={activeRoot} onChange={event => void setRoot(event.target.value)}>
              {[...new Set([...roots, activeRoot].filter(Boolean))].map(item => <option value={item} key={item}>{item}</option>)}
            </select>
            <button type="button" className="knowledge-icon-button" aria-label="新建笔记" title="新建笔记" aria-pressed={quickNoteOpen} onClick={() => setQuickNoteOpen(open => !open)}><AppIcon name="filePlus" size={16} /></button>
            <button type="button" className="knowledge-icon-button" aria-label="刷新知识库" title="刷新知识库" disabled={scanning} onClick={() => void scan()}><AppIcon name="refresh" size={16} className={scanning ? 'knowledge-spin' : ''} /></button>
            <button type="button" className="knowledge-icon-button" aria-label="移除当前知识库" title="移除当前知识库" disabled={scanning} onClick={() => removeRoot(activeRoot)}><AppIcon name="close" size={14} /></button>
          </div>
          <KnowledgeSummary />
          <KnowledgeTabs />
          {scanning && <KnowledgeLoading />}
          {error && <KnowledgeError message={error} onDismiss={clearError} />}
          {quickNoteOpen && <KnowledgeQuickNote onCancel={() => setQuickNoteOpen(false)} onOpenDocument={onOpenDocument} />}
          <main className="knowledge-view" id={`knowledge-view-${activeTab}`} role="tabpanel" aria-labelledby={`knowledge-tab-${activeTab}`}>
            {view}
          </main>
        </>
      ) : (
        <KnowledgeSetup roots={roots} onSelect={path => void setRoot(path)} onRemove={path => removeRoot(path)} busy={scanning} />
      ))}
    </section>
  );
}