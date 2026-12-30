use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

const MAX_DIFF_BYTES: usize = 128 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusEntry {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub is_repo: bool,
    pub root: String,
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub entries: Vec<GitStatusEntry>,
}

fn new_git_command(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn resolve_target_dir(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("路径不能为空".to_string());
    }
    let canonical = std::fs::canonicalize(trimmed).map_err(|e| format!("无法访问目录：{e}"))?;
    let dir = if canonical.is_file() {
        canonical
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "无法定位父目录".to_string())?
    } else {
        canonical
    };
    if dir.parent().is_none() {
        return Err("出于安全考虑，不能在磁盘根目录执行 Git 操作".to_string());
    }
    Ok(dir)
}

fn find_repo_root(dir: &Path) -> Option<PathBuf> {
    let out = new_git_command(dir)
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let root = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if root.is_empty() {
        None
    } else {
        Some(PathBuf::from(root))
    }
}

pub(crate) fn parse_porcelain_v1_branch(output: &str) -> (String, u32, u32, Vec<GitStatusEntry>) {
    let mut branch = String::new();
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut entries = Vec::new();

    for line in output.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            let head = rest.split("...").next().unwrap_or(rest).trim();
            branch = head
                .strip_prefix("No commits yet on ")
                .unwrap_or(head)
                .to_string();
            if let Some(bracket_start) = rest.rfind('[') {
                let bracket = &rest[bracket_start..];
                if let Some(pos) = bracket.find("ahead ") {
                    ahead = bracket[pos + 6..]
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect::<String>()
                        .parse()
                        .unwrap_or(0);
                }
                if let Some(pos) = bracket.find("behind ") {
                    behind = bracket[pos + 7..]
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect::<String>()
                        .parse()
                        .unwrap_or(0);
                }
            }
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let raw_path = line[3..].trim();
        let path = raw_path
            .rsplit(" -> ")
            .next()
            .unwrap_or(raw_path)
            .trim_matches('"')
            .to_string();
        let status = if x == '?' && y == '?' {
            "?".to_string()
        } else if y != ' ' {
            y.to_string()
        } else {
            x.to_string()
        };
        let staged = x != ' ' && x != '?';
        entries.push(GitStatusEntry {
            path,
            status,
            staged,
        });
    }

    (branch, ahead, behind, entries)
}

fn validate_relative_path(relative_path: &str) -> Result<String, String> {
    let trimmed = relative_path.trim();
    if trimmed.is_empty() {
        return Err("文件路径不能为空".to_string());
    }
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err("非法的相对路径".to_string()),
        }
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn git_panel_status(workspace_path: String) -> Result<GitRepoStatus, String> {
    tokio::task::spawn_blocking(move || {
        let dir = resolve_target_dir(&workspace_path)?;
        let Some(root) = find_repo_root(&dir) else {
            return Ok(GitRepoStatus {
                is_repo: false,
                root: String::new(),
                branch: String::new(),
                ahead: 0,
                behind: 0,
                entries: Vec::new(),
            });
        };
        let out = new_git_command(&root)
            .args(["status", "--porcelain=v1", "-b", "--untracked-files=normal"])
            .output()
            .map_err(|e| format!("无法执行 git status：{e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let (branch, ahead, behind, entries) = parse_porcelain_v1_branch(&stdout);
        Ok(GitRepoStatus {
            is_repo: true,
            root: root.to_string_lossy().to_string(),
            branch,
            ahead,
            behind,
            entries,
        })
    })
    .await
    .map_err(|e| format!("Git 状态查询异常：{e}"))?
}

#[tauri::command]
pub async fn git_panel_diff(
    workspace_path: String,
    relative_path: String,
) -> Result<String, String> {
    let rel = validate_relative_path(&relative_path)?;
    tokio::task::spawn_blocking(move || {
        let dir = resolve_target_dir(&workspace_path)?;
        let root = find_repo_root(&dir).ok_or_else(|| "当前目录不是 Git 仓库".to_string())?;
        let out = new_git_command(&root)
            .args(["diff", "HEAD", "--", &rel])
            .output()
            .map_err(|e| format!("无法执行 git diff：{e}"))?;
        let mut text = String::from_utf8_lossy(&out.stdout).to_string();
        if text.trim().is_empty() {
            let full = root.join(&rel);
            if full.is_file() {
                if let Ok(bytes) = std::fs::read(&full) {
                    let preview =
                        String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_DIFF_BYTES)]);
                    text = format!("（未跟踪新文件）\n{preview}");
                }
            }
        }
        if text.len() > MAX_DIFF_BYTES {
            let mut end = MAX_DIFF_BYTES;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            text.push_str("\n…（差异过长已截断）");
        }
        Ok(text)
    })
    .await
    .map_err(|e| format!("Git 差异读取异常：{e}"))?
}

#[tauri::command]
pub async fn git_panel_commit(workspace_path: String, message: String) -> Result<String, String> {
    let msg = message.trim().to_string();
    if msg.is_empty() {
        return Err("请输入提交说明".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let dir = resolve_target_dir(&workspace_path)?;
        let root = find_repo_root(&dir).ok_or_else(|| "当前目录不是 Git 仓库".to_string())?;
        let add = new_git_command(&root)
            .args(["add", "-A"])
            .output()
            .map_err(|e| format!("git add 失败：{e}"))?;
        if !add.status.success() {
            return Err(String::from_utf8_lossy(&add.stderr).trim().to_string());
        }
        let commit = new_git_command(&root)
            .args(["commit", "-m", &msg])
            .output()
            .map_err(|e| format!("git commit 失败：{e}"))?;
        if !commit.status.success() {
            let err = String::from_utf8_lossy(&commit.stderr).trim().to_string();
            let out = String::from_utf8_lossy(&commit.stdout).trim().to_string();
            return Err(if err.is_empty() { out } else { err });
        }
        Ok(String::from_utf8_lossy(&commit.stdout).trim().to_string())
    })
    .await
    .map_err(|e| format!("Git 提交任务异常：{e}"))?
}

#[tauri::command]
pub async fn git_panel_pull(workspace_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let dir = resolve_target_dir(&workspace_path)?;
        let root = find_repo_root(&dir).ok_or_else(|| "当前目录不是 Git 仓库".to_string())?;
        let out = new_git_command(&root)
            .args(["pull", "--ff-only"])
            .output()
            .map_err(|e| format!("git pull 失败：{e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    })
    .await
    .map_err(|e| format!("Git 拉取任务异常：{e}"))?
}

#[tauri::command]
pub async fn git_panel_push(workspace_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let dir = resolve_target_dir(&workspace_path)?;
        let root = find_repo_root(&dir).ok_or_else(|| "当前目录不是 Git 仓库".to_string())?;
        let out = new_git_command(&root)
            .args(["push"])
            .output()
            .map_err(|e| format!("git push 失败：{e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Ok(if stdout.is_empty() { stderr } else { stdout })
    })
    .await
    .map_err(|e| format!("Git 推送任务异常：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_branch_ahead_behind_and_entries() {
        let sample = "## main...origin/main [ahead 2, behind 1]\n M docs/guide.md\nA  notes/new.md\n?? draft.md\n";
        let (branch, ahead, behind, entries) = parse_porcelain_v1_branch(sample);
        assert_eq!(branch, "main");
        assert_eq!(ahead, 2);
        assert_eq!(behind, 1);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].path, "docs/guide.md");
        assert_eq!(entries[0].status, "M");
        assert_eq!(entries[1].staged, true);
        assert_eq!(entries[2].status, "?");
    }

    #[test]
    fn rejects_parent_traversal_in_diff_path() {
        assert!(validate_relative_path("../secret.txt").is_err());
        assert!(validate_relative_path("docs/readme.md").is_ok());
    }
}
