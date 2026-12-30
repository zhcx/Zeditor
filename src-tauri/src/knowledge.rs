use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_SCAN_FILES: usize = 10_000;
const MAX_SCAN_DEPTH: usize = 64;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".zeditor"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFileStamp {
    pub mtime_ms: u64,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedMarkdownFile {
    pub path: String,
    pub mtime_ms: u64,
    pub size: u64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeScanResult {
    pub changed: Vec<ScannedMarkdownFile>,
    pub unchanged_paths: Vec<String>,
    pub scanned: usize,
    pub truncated: bool,
    pub errors: Vec<String>,
}

fn normalize_key(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let stripped = raw.strip_prefix("//?/").unwrap_or(&raw);
    if cfg!(windows) {
        stripped.to_lowercase()
    } else {
        stripped.to_string()
    }
}

fn display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    raw.strip_prefix(r"\\?\")
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| raw.into_owned())
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        .unwrap_or(false)
}

fn scan_knowledge_folder_sync(
    root: &str,
    known_stamps: HashMap<String, KnownFileStamp>,
) -> Result<KnowledgeScanResult, String> {
    let canonical_root =
        std::fs::canonicalize(root).map_err(|e| format!("无法访问知识库目录：{e}"))?;
    let root_meta =
        std::fs::metadata(&canonical_root).map_err(|e| format!("无法读取知识库目录信息：{e}"))?;
    if !root_meta.is_dir() {
        return Err("知识库路径必须是文件夹".to_string());
    }
    if canonical_root.parent().is_none() {
        return Err("出于安全考虑，不能将磁盘根目录作为知识库扫描".to_string());
    }

    let normalized_stamps: HashMap<String, KnownFileStamp> = known_stamps
        .into_iter()
        .map(|(k, v)| (normalize_key(Path::new(&k)), v))
        .collect();

    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    queue.push_back((canonical_root.clone(), 0));

    let mut changed = Vec::new();
    let mut unchanged_paths = Vec::new();
    let mut errors = Vec::new();
    let mut scanned = 0usize;
    let mut truncated = false;

    while let Some((dir, depth)) = queue.pop_front() {
        if scanned >= MAX_SCAN_FILES {
            truncated = true;
            break;
        }
        if depth > MAX_SCAN_DEPTH {
            continue;
        }
        let dir_key = normalize_key(&dir);
        if !visited_dirs.insert(dir_key) {
            continue;
        }

        let entries = match std::fs::read_dir(&dir) {
            Ok(iter) => iter,
            Err(err) => {
                errors.push(format!("{}: {err}", display_path(&dir)));
                continue;
            }
        };

        for entry_res in entries {
            let entry = match entry_res {
                Ok(e) => e,
                Err(err) => {
                    errors.push(format!("{}: {err}", display_path(&dir)));
                    continue;
                }
            };
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            // 拒绝符号链接，防止目录环或越出知识库根。
            if file_type.is_symlink() {
                continue;
            }
            let entry_path = entry.path();
            let name = entry.file_name();
            let name_str = name.to_string_lossy();

            if file_type.is_dir() {
                if SKIP_DIRS.iter().any(|skip| *skip == name_str) || name_str.starts_with('.') {
                    continue;
                }
                queue.push_back((entry_path, depth + 1));
                continue;
            }

            if !file_type.is_file() || !is_markdown_file(&entry_path) {
                continue;
            }

            if scanned >= MAX_SCAN_FILES {
                truncated = true;
                break;
            }

            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(err) => {
                    errors.push(format!("{}: {err}", display_path(&entry_path)));
                    continue;
                }
            };
            let size = meta.len();
            if size > MAX_FILE_BYTES {
                continue;
            }
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);

            scanned += 1;
            let path_display = display_path(&entry_path);
            let stamp_key = normalize_key(&entry_path);

            if let Some(prev) = normalized_stamps.get(&stamp_key) {
                if prev.mtime_ms == mtime_ms && prev.size == size {
                    unchanged_paths.push(path_display);
                    continue;
                }
            }

            match std::fs::read(&entry_path) {
                Ok(bytes) => match crate::text_encoding::decode_text(&bytes, None) {
                    Ok(decoded) => changed.push(ScannedMarkdownFile {
                        path: path_display,
                        mtime_ms,
                        size,
                        content: decoded.content,
                    }),
                    Err(err) => errors.push(format!("{path_display}: {err}")),
                },
                Err(err) => {
                    errors.push(format!("{path_display}: {err}"));
                }
            }
        }
    }

    if !queue.is_empty() && scanned >= MAX_SCAN_FILES {
        truncated = true;
    }

    Ok(KnowledgeScanResult {
        changed,
        unchanged_paths,
        scanned,
        truncated,
        errors,
    })
}

/// 单次 IPC 批量增量扫描知识库目录：跳过未变动文件，避免前端数千次串行 IPC。
#[tauri::command]
pub async fn scan_knowledge_folder(
    root: String,
    known_stamps: Option<HashMap<String, KnownFileStamp>>,
) -> Result<KnowledgeScanResult, String> {
    let stamps = known_stamps.unwrap_or_default();
    tokio::task::spawn_blocking(move || scan_knowledge_folder_sync(&root, stamps))
        .await
        .map_err(|err| format!("知识库扫描任务异常：{err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incremental_scan_skips_unchanged_and_ignores_dot_dirs() {
        let base =
            std::env::temp_dir().join(format!("zeditor-knowledge-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("sub")).unwrap();
        std::fs::create_dir_all(base.join(".git")).unwrap();

        let note1 = base.join("a.md");
        let note2 = base.join("sub").join("b.md");
        std::fs::write(&note1, "# Note A\n\n#tag/sub").unwrap();
        std::fs::write(&note2, "# Note B").unwrap();
        std::fs::write(base.join(".git").join("ignored.md"), "# Ignored").unwrap();

        let first =
            scan_knowledge_folder_sync(base.to_str().unwrap(), HashMap::new()).expect("first scan");
        assert_eq!(first.scanned, 2);
        assert_eq!(first.changed.len(), 2);
        assert_eq!(first.unchanged_paths.len(), 0);
        assert!(!first.truncated);

        let mut stamps = HashMap::new();
        for item in &first.changed {
            stamps.insert(
                item.path.clone(),
                KnownFileStamp {
                    mtime_ms: item.mtime_ms,
                    size: item.size,
                },
            );
        }

        let second =
            scan_knowledge_folder_sync(base.to_str().unwrap(), stamps).expect("second scan");
        assert_eq!(second.scanned, 2);
        assert_eq!(second.changed.len(), 0);
        assert_eq!(second.unchanged_paths.len(), 2);

        let _ = std::fs::remove_dir_all(&base);
    }
}
