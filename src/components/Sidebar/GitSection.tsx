import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppIcon } from '../Icons/AppIcon';
import { useAppStore } from '../../stores/appStore';

interface GitStatusEntry {
  path: string;
  status: string;
  staged: boolean;
}

interface GitRepoStatus {
  isRepo: boolean;
  root: string;
  branch: string;
  ahead: number;
  behind: number;
  entries: GitStatusEntry[];
}

export interface GitSectionProps {
  workspacePath: string | null;
}

const isDesktopRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 资源管理器内的轻量 Git 写作版面板：状态、差异预览、一键提交 / 拉取 / 推送。 */
export function GitSection({ workspacePath }: GitSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<GitRepoStatus | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [diffFile, setDiffFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState('');

  const refresh = useCallback(async () => {
    if (!isDesktopRuntime() || !workspacePath) return;
    try {
      const next = await invoke<GitRepoStatus>('git_panel_status', { workspacePath });
      setStatus(next);
    } catch {
      setStatus(null);
    }
  }, [workspacePath]);

  useEffect(() => {
    if (!isDesktopRuntime() || !workspacePath) return;
    let cancelled = false;
    void invoke<GitRepoStatus>('git_panel_status', { workspacePath })
      .then((next) => { if (!cancelled) setStatus(next); })
      .catch(() => { if (!cancelled) setStatus(null); });
    return () => { cancelled = true; };
  }, [workspacePath]);

  if (!isDesktopRuntime() || !workspacePath || !status?.isRepo) return null;

  const runAction = async (command: string, args: Record<string, unknown>, okText: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await invoke<string>(command, args);
      setFeedback({ kind: 'ok', text: okText });
      if (command === 'git_panel_commit') {
        setCommitMessage('');
        setDiffFile(null);
        setDiffText('');
      }
      await refresh();
    } catch (reason) {
      setFeedback({ kind: 'err', text: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setBusy(false);
    }
  };

  const toggleDiff = async (relativePath: string) => {
    if (diffFile === relativePath) {
      setDiffFile(null);
      setDiffText('');
      return;
    }
    setDiffFile(relativePath);
    try {
      const diff = await invoke<string>('git_panel_diff', { workspacePath: status.root, relativePath });
      setDiffText(diff || '（无文本差异）');
    } catch (reason) {
      setDiffText(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <section className="explorer-section git-section" aria-label="Git 版本控制">
      <button
        type="button"
        className="explorer-section-heading"
        aria-expanded={expanded}
        onClick={() => {
          const next = !expanded;
          setExpanded(next);
          if (next) void refresh();
        }}
      >
        <AppIcon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} />
        <AppIcon name="git" size={14} />
        <span>Git · {status.branch || 'HEAD'}</span>
        {(status.ahead > 0 || status.behind > 0) && (
          <span className="git-sync-badge" title={`领先 ${status.ahead} / 落后 ${status.behind}`}>
            {status.ahead > 0 ? `↑${status.ahead}` : ''}{status.behind > 0 ? ` ↓${status.behind}` : ''}
          </span>
        )}
        {status.entries.length > 0 && <span className="explorer-count">{status.entries.length}</span>}
      </button>

      {expanded && (
        <div className="git-section-body">
          <div className="git-toolbar">
            <button type="button" disabled={busy} title="刷新状态" onClick={() => void refresh()}>
              <AppIcon name="refresh" size={13} />刷新
            </button>
            <button
              type="button"
              disabled={busy}
              title="快速前推拉取远端更新 (git pull --ff-only)"
              onClick={() => void runAction('git_panel_pull', { workspacePath: status.root }, '拉取完成')}
            >
              <AppIcon name="download" size={13} />拉取
            </button>
            <button
              type="button"
              disabled={busy}
              title="推送本地提交到远端 (git push)"
              onClick={() => void runAction('git_panel_push', { workspacePath: status.root }, '推送完成')}
            >
              <AppIcon name="upload" size={13} />推送
            </button>
          </div>

          <div className="git-commit-box">
            <input
              type="text"
              className="git-commit-input"
              placeholder="输入提交说明…"
              aria-label="Git 提交说明"
              value={commitMessage}
              disabled={busy}
              onChange={(event) => setCommitMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && commitMessage.trim() && status.entries.length > 0) {
                  void runAction('git_panel_commit', { workspacePath: status.root, message: commitMessage }, '已提交全部改动');
                }
              }}
            />
            <button
              type="button"
              className="git-commit-btn"
              disabled={busy || !commitMessage.trim() || status.entries.length === 0}
              onClick={() => void runAction('git_panel_commit', { workspacePath: status.root, message: commitMessage }, '已提交全部改动')}
            >
              提交
            </button>
          </div>

          {feedback && (
            <div className={`git-feedback is-${feedback.kind}`} role="status">
              {feedback.text}
            </div>
          )}

          {status.entries.length === 0 ? (
            <div className="explorer-empty-state">工作区干净，暂无未提交改动</div>
          ) : (
            <div className="git-entries">
              {status.entries.slice(0, 50).map((entry) => (
                <div key={entry.path} className="git-entry-wrap">
                  <div className="git-entry-row">
                    <span className={`git-status-tag is-${entry.status === '?' ? 'untracked' : entry.status.toLowerCase()}`}>
                      {entry.status}
                    </span>
                    <button
                      type="button"
                      className="git-entry-path"
                      title={`点击预览差异：${entry.path}`}
                      onClick={() => void toggleDiff(entry.path)}
                    >
                      {entry.path}
                    </button>
                    <button
                      type="button"
                      className="git-entry-open"
                      title="打开文件"
                      aria-label={`打开 ${entry.path}`}
                      onClick={() => {
                        const fullPath = `${status.root.replace(/[\\/]+$/, '')}/${entry.path}`;
                        void useAppStore.getState().openFile(fullPath).catch(() => undefined);
                      }}
                    >
                      <AppIcon name="arrowUpRight" size={12} />
                    </button>
                  </div>
                  {diffFile === entry.path && (
                    <pre className="git-diff-preview">{diffText}</pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
