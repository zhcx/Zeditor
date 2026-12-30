import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { useAppStore } from '../../stores/appStore.ts';
import { normalizeDailyNoteSettings } from '../../utils/dailyNotes.ts';
import { KnowledgeTabs } from '../Knowledge/KnowledgeTabs.tsx';
import { DatabaseView } from '../Knowledge/DatabaseView.tsx';
import { TasksView } from '../Knowledge/TasksView.tsx';
import { CalendarView } from '../Knowledge/CalendarView.tsx';
import { GraphView } from '../Knowledge/GraphView.tsx';
import { PropertiesView } from '../Knowledge/PropertiesView.tsx';
import { MigrationView } from '../Knowledge/MigrationView.tsx';

/** 设置 → 知识库：根目录增删、重扫与状态统计；视图沿用知识库各视图。 */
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
  const settings = useAppStore(state => state.settings);
  const saveSettings = useAppStore(state => state.saveSettings);
  const dailyNote = normalizeDailyNoteSettings(settings.knowledge?.daily_note);
  const updateDailyNote = (patch: Partial<typeof dailyNote>) => {
    const latest = useAppStore.getState().settings;
    void saveSettings({
      ...latest,
      knowledge: { ...latest.knowledge, daily_note: { ...normalizeDailyNoteSettings(latest.knowledge?.daily_note), ...patch } },
    });
  };
  const [manual, setManual] = useState('');
  const [pickerError, setPickerError] = useState('');
  const [dbStats, setDbStats] = useState<{ notes: number; chunks: number; dbBytes: number; watching: boolean } | null>(null);

  useEffect(() => {
    if (!activeRoot || !('__TAURI_INTERNALS__' in window)) return;
    let cancelled = false;
    void invoke<{ notes: number; chunks: number; dbBytes: number; watching: boolean }>('knowledge_db_stats', { root: activeRoot })
      .then((next) => { if (!cancelled) setDbStats(next); })
      .catch(() => { if (!cancelled) setDbStats(null); });
    return () => { cancelled = true; };
  }, [activeRoot, revision]);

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
      <div className="settings-section-title">知识库文件夹</div>

      <div className="setting-item">
        <label>当前文件夹</label>
        <div className="knowledge-settings-value">
          <span className="knowledge-settings-path" title={activeRoot || ''}>
            <AppIcon name="folder" size={15} />{activeRoot || '未选择'}
          </span>
          <button type="button" onClick={() => void chooseFolder()} disabled={scanning}><AppIcon name="folderOpen" size={15} />更换</button>
          <button type="button" onClick={() => void scan()} disabled={!activeRoot || scanning}>
            <AppIcon name="refresh" size={15} className={scanning ? 'knowledge-spin' : ''} />重新扫描
          </button>
        </div>
      </div>

      <div className="setting-item">
        <label>添加文件夹</label>
        <div className="knowledge-settings-value">
          <button type="button" onClick={() => void chooseFolder()} disabled={scanning}><AppIcon name="folderOpen" size={15} />选择文件夹…</button>
          <form className="knowledge-root-form" onSubmit={submit}>
            <input aria-label="手动输入知识库路径" placeholder="或手动输入，例如 C:/notes" value={manual} onChange={event => setManual(event.target.value)} />
            <button type="submit" disabled={!manual.trim() || scanning}>添加</button>
          </form>
        </div>
      </div>

      <div className="setting-item is-stacked">
        <label>已添加的文件夹</label>
        <div className="knowledge-settings-value">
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
          ) : <span className="knowledge-settings-empty">还没有知识库文件夹，先添加一个包含 Markdown 的目录。</span>}
        </div>
      </div>

      <div className="setting-item">
        <label>索引状态</label>
        <div className="knowledge-settings-value">
          <span className="knowledge-settings-counts">笔记 {stats.notes} · 待办 {stats.tasks} · 标签 {stats.tags} · 收藏 {stats.favorites}</span>
          {dbStats && activeRoot && (
            <span className="knowledge-settings-counts">
              SQLite FTS5{dbStats.watching ? '（实时监听中）' : ''} · {dbStats.chunks} 段落块 · {(dbStats.dbBytes / 1024).toFixed(0)} KB
            </span>
          )}
          {scanning && <span className="knowledge-settings-status">正在扫描索引…</span>}
        </div>
      </div>

      <p className="knowledge-settings-hint">仅读取 Markdown 与 frontmatter，不修改原文件。</p>
      {pickerError && <p className="knowledge-setup-error" role="alert">{pickerError}</p>}
      {error && <div className="knowledge-error" role="alert"><span>{error}</span><button type="button" onClick={clearError}>关闭</button></div>}

      <div className="settings-section-divider" />
      <div className="settings-section-title">每日笔记（Daily Notes）</div>
      <div className="setting-item">
        <label htmlFor="daily-note-folder">存放目录</label>
        <input
          id="daily-note-folder"
          className="input"
          value={dailyNote.folder}
          placeholder="daily"
          onChange={(event) => updateDailyNote({ folder: event.target.value })}
        />
      </div>
      <div className="setting-item">
        <label htmlFor="daily-note-format">路径格式（YYYY / MM / DD）</label>
        <input
          id="daily-note-format"
          className="input"
          value={dailyNote.path_format}
          placeholder="YYYY-MM-DD 或 YYYY/MM/YYYY-MM-DD"
          onChange={(event) => updateDailyNote({ path_format: event.target.value })}
        />
      </div>
      <div className="setting-item">
        <label htmlFor="daily-note-rollover">自动顺延前日未完成待办（- [ ]）</label>
        <input
          id="daily-note-rollover"
          type="checkbox"
          checked={dailyNote.rollover_tasks}
          onChange={(event) => updateDailyNote({ rollover_tasks: event.target.checked })}
        />
      </div>

      <div className="settings-section-divider" />
      <div className="settings-section-title">知识库视图</div>
      <KnowledgeTabs />
      <div className="knowledge-settings-view">{view}</div>
    </div>
  );
}
