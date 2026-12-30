import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AssociatedFileIcon } from '../Icons/AssociatedFileIcon';
import type { AssociatedFileGroupId } from '../../utils/associatedFileIcon';

interface FileAssociationGroupInfo {
  name: string;
  description: string;
  extensions: string[];
  rank: string | null;
  recommendedDefault: boolean;
  enabled: boolean;
}

interface FileAssociationSettings {
  platform: string;
  groups: FileAssociationGroupInfo[];
}

const isTauriRuntime = () => '__TAURI_INTERNALS__' in window;

const GROUP_DISPLAY_LABEL: Record<string, string> = {
  'Zeditor.Markdown': 'Markdown 文档',
  'Zeditor.Text': '纯文本与日志',
  'Zeditor.Code': '源码与配置文件',
  'Zeditor.Script': '命令行脚本',
  'Zeditor.Canvas': '视觉白板（JSON Canvas）',
};

const KNOWN_GROUP_IDS = new Set<AssociatedFileGroupId>([
  'Zeditor.Markdown',
  'Zeditor.Text',
  'Zeditor.Code',
  'Zeditor.Script',
  'Zeditor.Canvas',
]);

function toAssociatedGroupId(groupName: string): AssociatedFileGroupId {
  return KNOWN_GROUP_IDS.has(groupName as AssociatedFileGroupId)
    ? (groupName as AssociatedFileGroupId)
    : 'Zeditor.Text';
}

/**
 * 设置 → 文件关联：用户自行选择哪些文件类型由 Zeditor 作为默认打开方式。
 * 可执行脚本分组带 `rank: Alternate`，Windows 安装 hook 会把它们的默认值
 * 还原为系统脚本宿主，仅保留右键「打开方式」入口。
 */
export function FileAssociationSettings() {
  const [data, setData] = useState<FileAssociationSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      setData(await invoke<FileAssociationSettings>('get_file_association_settings'));
      setError('');
    } catch (err) {
      setError(String(err));
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const toggle = async (group: FileAssociationGroupInfo) => {
    if (busy) return;
    setBusy(group.name);
    setError('');
    try {
      await invoke('set_file_association_group_enabled', { groupName: group.name, enabled: !group.enabled });
      await refresh();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  if (!data) {
    return (
      <div className="settings-section">
        <div className="setting-item"><small>{error || '正在读取文件关联设置…'}</small></div>
      </div>
    );
  }

  return (
    <div className="settings-section">
      <div className="setting-item">
        <small>
          选择哪些文件类型由 Zeditor 作为默认打开方式。每类关联文件均配备专属简洁图标，一眼即可辨别类型；
          脚本类文件（.bat、.cmd、.ps1 等）不会抢占系统默认程序，仍可通过右键「打开方式」使用 Zeditor 查看。
        </small>
      </div>
      {data.groups.map((group) => (
        <div className="setting-item file-association-row" key={group.name}>
          <label className="file-association-label">
            <input
              type="checkbox"
              checked={group.enabled}
              disabled={busy === group.name}
              onChange={() => void toggle(group)}
            />
            <AssociatedFileIcon group={toAssociatedGroupId(group.name)} size={32} className="file-association-icon" />
            <span className="file-association-meta">
              <strong>{GROUP_DISPLAY_LABEL[group.name] || group.description || group.name}</strong>
              {group.recommendedDefault ? '' : '（不建议设为默认）'}
            </span>
          </label>
          <small className="file-association-extensions">{group.extensions.map((ext) => `.${ext}`).join('、')}</small>
        </div>
      ))}
      {error && <div className="setting-item"><small>{error}</small></div>}
    </div>
  );
}
