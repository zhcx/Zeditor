import { useMemo, useState, type FormEvent } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { KnowledgeTabs } from '../Knowledge/KnowledgeTabs.tsx';
import { DatabaseView } from '../Knowledge/DatabaseView.tsx';
import { TasksView } from '../Knowledge/TasksView.tsx';
import { CalendarView } from '../Knowledge/CalendarView.tsx';
import { GraphView } from '../Knowledge/GraphView.tsx';
import { PropertiesView } from '../Knowledge/PropertiesView.tsx';
import { MigrationView } from '../Knowledge/MigrationView.tsx';

/** 设置 → 知识库：根目录增删、重扫与状态统计；视图预览沿用知识库各视图。 */
export function KnowledgeSettingsPanel() {
  const roots = useKnowledgeStore(state => state.roots);
  const activeRoot = useKnowledgeStore(state => state.activeRoot);
  const scanning = useKnowledgeStore(state => state.scanning);
  const error = useKnowledgeStore(state => state.error);
  const revision = useKnowledgeStore(state => state.revision);
  const activeTab = useKnowledgeStore(state => state.activeTab);
  const favorites = useKnowledgeStore(state => state.favorites);
  const setRoot = useKnowledgeStore(state => state.setRoot);
  const removeRoot = useKnowledgeStore(state => state.removeRoot);
  const scan = useKnowledgeStore(state => state.scan);
  const clearError = useKnowledgeStore(state => state.clearError);
  const [manual, setManual] = useState('');
  const [pickerError, setPickerError] = useState('');

  const stats = useMemo(() => {
    void revision; void activeRoot;
    const notes = knowledgeIndexService.all();
    return {
      notes: notes.length,
      tasks: knowledgeIndexService.tasks({ done: false }).length,
      tags: new Set(notes.flatMap(note => note.tags)).size,
      favorites: favorites.filter(path => notes.some(note => note.path === path)).length,
    };
  }, [revision, activeRoot, favorites]);

  const chooseFolder = async () => {
    setPickerError('');
    try {
      const selected = await open({ directory: true, multiple: false });
      const root = Array.isArray(selected) ? selected[0] : selected;
      if (root) void setRoot(root);
    } catch {
      setPickerError('无法打开文件夹选择器，请在下方手动输入路径。');
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!manual.trim()) return;
    void setRoot(manual.trim());
    setManual('');
  };
  const viewProps = { onCreateNote: () => undefined };
  const view = activeTab === 'tasks' ? <TasksView {...viewProps} />
    : activeTab === 'calendar' ? <CalendarView {...viewProps} />
      : activeTab === 'graph' ? <GraphView {...viewProps} />
        : activeTab === 'properties' ? <PropertiesView />
          : activeTab === 'migration' ? <MigrationView /> : <DatabaseView {...viewProps} />;

  return (
    <div className="settings-section knowledge-settings">
      <div className="settings-section-title">知识库概览</div>
      <div className="knowledge-settings-stats" aria-label="知识库统计">
        <div><strong>{stats.notes}</strong><span>笔记</span></div>
        <div><strong>{stats.tasks}</strong><span>待办</span></div>
        <div><strong>{stats.tags}</strong><span>标签</span></div>
        <div><strong>{stats.favorites}</strong><span>收藏</span></div>
      </div>
      <p className="knowledge-settings-hint">已索引 <code>{activeRoot || '未选择'}</code>，仅读取 Markdown 与 frontmatter，不修改原文件。</p>

      <div className="settings-section-divider" />
      <div className="settings-section-title">知识库文件夹</div>
      <div className="knowledge-settings-actions">
        <button type="button" className="knowledge-primary-button" disabled={scanning} onClick={() => void chooseFolder()}><AppIcon name="folderOpen" size={16} />添加文件夹</button>
        <button type="button" disabled={!activeRoot || scanning} onClick={() => void scan()}><AppIcon name="refresh" size={16} className={scanning ? 'knowledge-spin' : ''} />重新扫描</button>
      </div>
      <form className="knowledge-root-form" onSubmit={submit}>
        <input aria-label="手动输入知识库路径" placeholder="或手动输入，例如 C:/notes" value={manual} onChange={event => setManual(event.target.value)} />
        <button type="submit" disabled={!manual.trim() || scanning}>添加</button>
      </form>
      {pickerError && <p className="knowledge-setup-error" role="alert">{pickerError}</p>}
      {roots.length ? (
        <ul className="knowledge-settings-roots">
          {roots.map(root => (
            <li key={root} className={root === activeRoot ? 'is-active' : ''}>
              <button type="button" className="knowledge-settings-root" onClick={() => void setRoot(root)} disabled={scanning} title={root}>
                <AppIcon name="folder" size={15} /><span>{root}</span>
                {root === activeRoot && <em>当前</em>}
              </button>
              <button type="button" className="knowledge-icon-button" aria-label={`移除知识库 ${root}`} title="移除" disabled={scanning} onClick={() => removeRoot(root)}><AppIcon name="close" size={14} /></button>
            </li>
          ))}
        </ul>
      ) : <p className="knowledge-settings-empty">还没有知识库文件夹，先添加一个包含 Markdown 的目录。</p>}
      {scanning && <p className="knowledge-settings-status">正在扫描索引…</p>}
      {error && <div className="knowledge-error" role="alert"><span>{error}</span><button type="button" onClick={clearError}>关闭</button></div>}

      <div className="settings-section-divider" />
      <div className="settings-section-title">知识库视图</div>
      <KnowledgeTabs />
      <div className="knowledge-settings-view">{view}</div>
    </div>
  );
}
