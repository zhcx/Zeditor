import { useMemo, useRef, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon';
import { useAppStore } from '../../stores/appStore';
import { formatShortcut } from '../../utils/platformShortcuts';
import {
  findKeybindingConflicts,
  keyboardEventToShortcut,
  parseKeybindingsJson,
  resolveKeybindings,
} from '../../utils/keybindings';

/** 设置 → 快捷键：统一命令搜索、按键录制、冲突检测、重置与 JSON 导入导出。 */
export function KeybindingsSettings() {
  const settings = useAppStore((state) => state.settings);
  const saveSettings = useAppStore((state) => state.saveSettings);
  const overrides = useMemo(() => settings.editor.keybindings ?? {}, [settings.editor.keybindings]);

  const [query, setQuery] = useState('');
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const resolved = useMemo(() => resolveKeybindings(overrides), [overrides]);
  const conflicts = useMemo(() => findKeybindingConflicts(resolved), [resolved]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return resolved;
    return resolved.filter((item) =>
      `${item.title} ${item.category} ${item.id} ${item.shortcut} ${formatShortcut(item.shortcut)}`
        .toLocaleLowerCase()
        .includes(q),
    );
  }, [resolved, query]);

  const commitOverrides = (next: Record<string, string>, notice?: string) => {
    const latest = useAppStore.getState().settings;
    void saveSettings({
      ...latest,
      editor: { ...latest.editor, keybindings: next },
    });
    setErrorMessage(null);
    if (notice) setStatusMessage(notice);
  };

  const updateSingle = (commandId: string, shortcut: string) => {
    const next = { ...overrides, [commandId]: shortcut };
    commitOverrides(next, shortcut ? `已更新为 ${formatShortcut(shortcut)}` : '已清除快捷键绑定');
    setRecordingId(null);
  };

  const resetSingle = (commandId: string) => {
    const next = { ...overrides };
    delete next[commandId];
    commitOverrides(next, '已恢复默认快捷键');
    setRecordingId(null);
  };

  const resetAll = () => {
    commitOverrides({}, '已将全部快捷键恢复默认');
    setRecordingId(null);
  };

  const exportJson = () => {
    const payload = JSON.stringify(overrides, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zeditor-keybindings.json';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('已导出快捷键配置 JSON');
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseKeybindingsJson(text);
      commitOverrides({ ...overrides, ...imported }, `已导入 ${Object.keys(imported).length} 条自定义快捷键`);
    } catch (reason) {
      setErrorMessage(reason instanceof Error ? reason.message : '导入失败');
    }
  };

  return (
    <div className="settings-section keybindings-settings" data-keybinding-recording={recordingId ? 'true' : undefined}>
      <div className="settings-section-title">自定义快捷键</div>
      <div className="keybindings-toolbar">
        <input
          type="search"
          className="input keybindings-search"
          placeholder="搜索命令名称、分类或按键…"
          aria-label="搜索快捷键"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" onClick={exportJson}>
          <AppIcon name="download" size={14} />导出
        </button>
        <button type="button" onClick={() => importInputRef.current?.click()}>
          <AppIcon name="upload" size={14} />导入
        </button>
        <button type="button" onClick={resetAll} disabled={Object.keys(overrides).length === 0}>
          全部重置
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(event) => {
            void handleImportFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </div>

      {statusMessage && <p className="keybindings-hint">{statusMessage}</p>}
      {errorMessage && <p className="keybindings-error" role="alert">{errorMessage}</p>}
      {conflicts.size > 0 && (
        <p className="keybindings-error" role="alert">
          检测到 {conflicts.size} 组快捷键冲突，请调整带警告标记的绑定。
        </p>
      )}

      <div className="keybindings-list" role="list">
        {filtered.map((item) => {
          const isRecording = recordingId === item.id;
          const hasConflict = Boolean(item.shortcut && conflicts.has(item.shortcut));
          return (
            <div key={item.id} className={`keybindings-row${hasConflict ? ' is-conflict' : ''}`} role="listitem">
              <div className="keybindings-meta">
                <span className="keybindings-title">{item.title}</span>
                <span className="keybindings-category">{item.category}</span>
              </div>
              <div className="keybindings-controls">
                {isRecording ? (
                  <button
                    type="button"
                    className="keybindings-recorder"
                    autoFocus
                    onBlur={() => setRecordingId(null)}
                    onKeyDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === 'Escape') {
                        setRecordingId(null);
                        return;
                      }
                      if (event.key === 'Backspace' || event.key === 'Delete') {
                        updateSingle(item.id, '');
                        return;
                      }
                      const shortcut = keyboardEventToShortcut(event);
                      if (shortcut) updateSingle(item.id, shortcut);
                    }}
                  >
                    请按下组合键（Esc 取消，Backspace 解绑）…
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`keybindings-badge${item.customized ? ' is-custom' : ''}${hasConflict ? ' is-conflict' : ''}`}
                    title="点击录制新快捷键"
                    onClick={() => setRecordingId(item.id)}
                  >
                    {item.shortcut ? formatShortcut(item.shortcut) : '未绑定'}
                  </button>
                )}
                {item.customized && (
                  <button
                    type="button"
                    className="keybindings-reset"
                    title="恢复默认"
                    onClick={() => resetSingle(item.id)}
                  >
                    重置
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
