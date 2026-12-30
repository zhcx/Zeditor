import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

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

/** 简洁高辨识度关联文件类型微缩预览图标（与系统原生 .ico 图标一一对应）。 */
function AssociationFileBadge({ groupName }: { groupName: string }) {
  const palette = groupName === 'Zeditor.Markdown'
    ? { stroke: '#2563EB', fill: '#EFF6FF', badge: '#1D4ED8' }
    : groupName === 'Zeditor.Text'
      ? { stroke: '#475569', fill: '#F8FAFC', badge: '#334155' }
      : groupName === 'Zeditor.Code'
        ? { stroke: '#6366F1', fill: '#EEF2FF', badge: '#4338CA' }
        : groupName === 'Zeditor.Script'
          ? { stroke: '#059669', fill: '#ECFDF5', badge: '#064E3B' }
          : { stroke: '#D97706', fill: '#FFFBEB', badge: '#B45309' };

  return (
    <svg className="file-association-icon" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M6.5 2.5H19.5L26 9V27.5C26 28.6 25.1 29.5 24 29.5H6.5C5.4 29.5 4.5 28.6 4.5 27.5V4.5C4.5 3.4 5.4 2.5 6.5 2.5Z"
        fill={palette.fill}
        stroke={palette.stroke}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M19.5 2.5V8C19.5 8.6 19.9 9 20.5 9H26Z" fill={palette.stroke} />
      {groupName === 'Zeditor.Markdown' && (
        <path
          d="M8.5 21V14.5L11.5 18L14.5 14.5V21M19.5 14.5V21M17.3 18.8L19.5 21L21.7 18.8"
          fill="none"
          stroke={palette.badge}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {groupName === 'Zeditor.Text' && (
        <>
          <path d="M8.5 11.5H18.5M8.5 15H21.5M8.5 18.5H16" stroke="#64748B" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="8" y="21" width="13.5" height="5.5" rx="1.6" fill={palette.badge} />
          <path d="M9.8 22.8H12.2M11 22.8V25M13.5 22.8L15.7 25M15.7 22.8L13.5 25M17 22.8H19.4M18.2 22.8V25" stroke="#FFFFFF" strokeWidth="1.05" strokeLinecap="round" />
        </>
      )}
      {groupName === 'Zeditor.Code' && (
        <path
          d="M11.5 14.5L8.2 18L11.5 21.5M16.5 13.5L14 22.5M19 14.5L22.3 18L19 21.5"
          fill="none"
          stroke={palette.badge}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {groupName === 'Zeditor.Script' && (
        <>
          <rect x="7.5" y="13" width="15.5" height="10.5" rx="2.2" fill={palette.badge} />
          <path d="M10.2 16.2L13 18.3L10.2 20.4" fill="none" stroke="#ECFDF5" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M15 20.4H19.8" fill="none" stroke="#34D399" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {groupName === 'Zeditor.Canvas' && (
        <>
          <path d="M13.5 15.5H17.5M10.5 17.5V20.5" stroke={palette.badge} strokeWidth="1.3" strokeLinecap="round" />
          <rect x="7.8" y="13.2" width="5.8" height="4.2" rx="1.1" fill={palette.stroke} />
          <rect x="7.8" y="20" width="5.8" height="3.8" rx="1.1" fill="#FDE68A" stroke={palette.badge} strokeWidth="1" />
          <rect x="17" y="14.5" width="5.8" height="5.4" rx="1.2" fill="#FDE68A" stroke={palette.badge} strokeWidth="1" />
        </>
      )}
    </svg>
  );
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
            <AssociationFileBadge groupName={group.name} />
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
