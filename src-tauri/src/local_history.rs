use super::*;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const MAX_HISTORY_BYTES: usize = 5 * 1024 * 1024;
/// 整个本地历史库（所有文档合计）的硬上限，避免长期使用无限膨胀。
const MAX_HISTORY_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_HISTORY_VERSIONS: usize = 100;
const MAX_HISTORY_DAYS: i64 = 90;
static HISTORY_LOCK: Mutex<()> = Mutex::new(());

/// 新建文件并 `sync_all`，失败时清理半成品。
fn write_durable(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|error| error.to_string())?;
    let result = file
        .write_all(bytes)
        .and_then(|()| file.sync_all());
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(path);
        return Err(error.to_string());
    }
    Ok(())
}

/// Windows 上杀毒软件/索引器短暂占用目标时 rename 可能失败，做有限重试；
/// 其他平台直接 rename。
fn rename_replace(source: &Path, destination: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        let mut last_error = None;
        for attempt in 0..5u64 {
            match fs::rename(source, destination) {
                Ok(()) => return Ok(()),
                Err(error) => {
                    if !matches!(
                        error.kind(),
                        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
                    ) {
                        return Err(error);
                    }
                    last_error = Some(error);
                    std::thread::sleep(std::time::Duration::from_millis(20 * (attempt + 1)));
                }
            }
        }
        Err(last_error.unwrap_or_else(|| {
            std::io::Error::other("rename retry exhausted")
        }))
    }
    #[cfg(not(windows))]
    {
        fs::rename(source, destination)
    }
}

/// 尽力同步父目录的目录项（Unix），Windows 无此语义。
fn sync_directory(directory: &Path) {
    #[cfg(unix)]
    {
        if let Ok(handle) = fs::File::open(directory) {
            let _ = handle.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = directory;
    }
}

fn directory_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.is_dir() {
            total = total.saturating_add(directory_size(&entry.path()));
        } else {
            total = total.saturating_add(metadata.len());
        }
    }
    total
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalHistoryEntry {
    pub version_id: String,
    pub document_id: String,
    pub path: String,
    pub created_at: DateTime<Utc>,
    pub sha256: String,
    pub size: usize,
    pub encoding: String,
    pub label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalHistoryContent {
    pub entry: LocalHistoryEntry,
    pub content: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct HistoryIndex {
    versions: Vec<LocalHistoryEntry>,
}

/// 本地耐久版本库。与 recovery、WebDAV/S3 版本使用独立存储和保留策略。
pub struct LocalHistoryStore {
    root: PathBuf,
}

impl LocalHistoryStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn document_dir(&self, document_id: &str) -> Result<PathBuf, String> {
        if document_id.is_empty()
            || !document_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        {
            return Err("无效的文档身份".into());
        }
        Ok(self.root.join(document_id))
    }

    fn index_path(&self, document_id: &str) -> Result<PathBuf, String> {
        Ok(self.document_dir(document_id)?.join("index.json"))
    }

    fn read_index(&self, document_id: &str) -> Result<HistoryIndex, String> {
        let path = self.index_path(document_id)?;
        if !path.exists() {
            return Ok(HistoryIndex::default());
        }
        serde_json::from_str(&fs::read_to_string(path).map_err(|error| error.to_string())?)
            .map_err(|error| format!("本地历史索引损坏：{error}"))
    }

    fn write_index(&self, document_id: &str, index: &HistoryIndex) -> Result<(), String> {
        let dir = self.document_dir(document_id)?;
        fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let temporary = dir.join(format!(".index-{}.tmp", uuid::Uuid::new_v4()));
        let bytes = serde_json::to_vec_pretty(index).map_err(|error| error.to_string())?;
        write_durable(&temporary, &bytes)?;
        if let Err(error) = rename_replace(&temporary, &dir.join("index.json")) {
            let _ = fs::remove_file(&temporary);
            return Err(error.to_string());
        }
        sync_directory(&dir);
        Ok(())
    }

    /// 从索引中剔除过期/超限条目，只返回需要稍后删除的文件 ID。
    /// 调用方必须先成功写入索引，再删除这些 `.md`，避免索引仍引用已删文件。
    fn prune(&self, index: &mut HistoryIndex) -> Vec<String> {
        let mut removed = Vec::new();
        let cutoff = Utc::now() - Duration::days(MAX_HISTORY_DAYS);
        index.versions.retain(|entry| {
            if entry.created_at < cutoff || entry.size > MAX_HISTORY_BYTES {
                removed.push(entry.version_id.clone());
                false
            } else {
                true
            }
        });
        while index.versions.len() > MAX_HISTORY_VERSIONS {
            let evicted = index.versions.remove(0);
            removed.push(evicted.version_id);
        }
        removed
    }

    fn delete_version_files(&self, document_id: &str, version_ids: &[String]) {
        for version_id in version_ids {
            if let Ok(path) = self.version_path(document_id, version_id) {
                let _ = fs::remove_file(path);
            }
        }
    }

    fn version_path(&self, document_id: &str, version_id: &str) -> Result<PathBuf, String> {
        if version_id.is_empty()
            || !version_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        {
            return Err("无效的历史版本 ID".into());
        }
        Ok(self
            .document_dir(document_id)?
            .join(format!("{version_id}.md")))
    }

    pub fn record(
        &self,
        document_id: &str,
        path: &str,
        content: &str,
        encoding: &str,
        label: &str,
    ) -> Result<LocalHistoryEntry, String> {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "本地历史锁已损坏")?;
        let bytes = crate::text_encoding::encode_text(content, encoding)?;
        if bytes.len() > MAX_HISTORY_BYTES {
            return Err(format!(
                "本地历史单版本不能超过 {} MiB",
                MAX_HISTORY_BYTES / 1024 / 1024
            ));
        }
        let sha256 = hex::encode(Sha256::digest(&bytes));
        let dir = self.document_dir(document_id)?;
        fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let mut index = self.read_index(document_id)?;
        index.versions.sort_by_key(|entry| entry.created_at);
        if let Some(existing) = index
            .versions
            .iter()
            .find(|entry| entry.sha256 == sha256 && entry.encoding == encoding)
            .cloned()
        {
            return Ok(existing);
        }
        let removed_before_add = self.prune(&mut index);
        let usage = directory_size(&self.root);
        if usage.saturating_add(bytes.len() as u64) > MAX_HISTORY_TOTAL_BYTES {
            return Err(format!(
                "本地历史总占用已达 {} MiB 上限，请清理不再需要的文档历史。",
                MAX_HISTORY_TOTAL_BYTES / 1024 / 1024
            ));
        }
        let version_id = uuid::Uuid::new_v4().simple().to_string();
        let entry = LocalHistoryEntry {
            version_id: version_id.clone(),
            document_id: document_id.to_string(),
            path: path.to_string(),
            created_at: Utc::now(),
            sha256,
            size: bytes.len(),
            encoding: encoding.to_string(),
            label: label.chars().take(120).collect(),
        };
        let target = self.version_path(document_id, &version_id)?;
        let temporary = dir.join(format!(".{version_id}.tmp"));
        write_durable(&temporary, &bytes)?;
        if let Err(error) = rename_replace(&temporary, &target) {
            let _ = fs::remove_file(&temporary);
            return Err(error.to_string());
        }
        sync_directory(&dir);
        index.versions.push(entry.clone());
        let mut removed = removed_before_add;
        removed.extend(self.prune(&mut index));
        if let Err(error) = self.write_index(document_id, &index) {
            let _ = fs::remove_file(&target);
            return Err(error);
        }
        self.delete_version_files(document_id, &removed);
        Ok(entry)
    }

    pub fn list(&self, document_id: &str) -> Result<Vec<LocalHistoryEntry>, String> {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "本地历史锁已损坏")?;
        let dir = self.document_dir(document_id)?;
        // 尚无历史目录时直接返回空列表，避免创建空目录阻断后续重命名 migrate。
        if !dir.join("index.json").exists() {
            return Ok(Vec::new());
        }
        let mut index = self.read_index(document_id)?;
        index.versions.sort_by_key(|entry| entry.created_at);
        let removed = self.prune(&mut index);
        if !removed.is_empty() {
            self.write_index(document_id, &index)?;
            self.delete_version_files(document_id, &removed);
        }
        index
            .versions
            .sort_by_key(|entry| std::cmp::Reverse(entry.created_at));
        Ok(index.versions)
    }

    pub fn read(&self, document_id: &str, version_id: &str) -> Result<LocalHistoryContent, String> {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "本地历史锁已损坏")?;
        let index = self.read_index(document_id)?;
        let entry = index
            .versions
            .iter()
            .find(|entry| entry.version_id == version_id)
            .cloned()
            .ok_or_else(|| "历史版本不存在".to_string())?;
        let bytes = fs::read(self.version_path(document_id, version_id)?)
            .map_err(|error| error.to_string())?;
        if bytes.len() > MAX_HISTORY_BYTES || hex::encode(Sha256::digest(&bytes)) != entry.sha256 {
            return Err("历史版本校验失败".into());
        }
        let content = crate::text_encoding::decode_text(&bytes, Some(&entry.encoding))
            .map_err(|error| error.to_string())?
            .content;
        Ok(LocalHistoryContent { entry, content })
    }

    pub fn delete(&self, document_id: &str, version_id: &str) -> Result<(), String> {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "本地历史锁已损坏")?;
        let mut index = self.read_index(document_id)?;
        index
            .versions
            .retain(|entry| entry.version_id != version_id);
        // 先原子提交索引（不再引用该版本），再删版本文件；即使删文件失败，
        // 残留文件也只会成为可清理的孤儿，而不会出现索引指向缺失文件的破口。
        self.write_index(document_id, &index)?;
        let path = self.version_path(document_id, version_id)?;
        fs::remove_file(path).or_else(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                Ok(())
            } else {
                Err(error.to_string())
            }
        })
    }

    pub fn migrate(&self, old_id: &str, new_id: &str, new_path: &str) -> Result<(), String> {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "本地历史锁已损坏")?;
        let old_dir = self.document_dir(old_id)?;
        if !old_dir.exists() {
            return Ok(());
        }
        let new_dir = self.document_dir(new_id)?;
        if new_dir.exists() {
            return Err("目标文档已有本地历史，未执行合并".into());
        }
        let mut index = self.read_index(old_id)?;
        for entry in &mut index.versions {
            entry.document_id = new_id.to_string();
            entry.path = new_path.to_string();
        }
        // 先在同级临时目录准备完整的新文档历史，再整体 rename 到位；
        // 任何一步失败都回滚已移动的版本文件，旧文档历史保持完整。
        let staging = self
            .root
            .join(format!(".migrate-{new_id}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
        let index_bytes = match serde_json::to_vec_pretty(&index) {
            Ok(bytes) => bytes,
            Err(error) => {
                let _ = fs::remove_dir_all(&staging);
                return Err(error.to_string());
            }
        };
        if let Err(error) = write_durable(&staging.join("index.json"), &index_bytes) {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
        let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
        for entry in &index.versions {
            let source = self.version_path(old_id, &entry.version_id)?;
            let target = staging.join(format!("{}.md", entry.version_id));
            if let Err(error) = fs::rename(&source, &target) {
                for (source, target) in moved.iter().rev() {
                    let _ = fs::rename(target, source);
                }
                let _ = fs::remove_dir_all(&staging);
                return Err(error.to_string());
            }
            moved.push((source, target));
        }
        if let Err(error) = rename_replace(&staging, &new_dir) {
            for (source, target) in moved.iter().rev() {
                let _ = fs::rename(target, source);
            }
            let _ = fs::remove_dir_all(&staging);
            return Err(error.to_string());
        }
        sync_directory(&self.root);
        let _ = moved;
        if let Err(error) = fs::remove_dir_all(&old_dir) {
            return Err(format!("本地历史已迁移，但清理旧目录失败：{error}"));
        }
        Ok(())
    }
}

fn history_store(app: &tauri::AppHandle) -> Result<LocalHistoryStore, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("local-history");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    Ok(LocalHistoryStore::new(root))
}

#[tauri::command]
pub async fn local_history_record(
    app: tauri::AppHandle,
    document_id: String,
    path: String,
    content: String,
    encoding: Option<String>,
    label: Option<String>,
) -> Result<LocalHistoryEntry, String> {
    tokio::task::spawn_blocking(move || {
        history_store(&app)?.record(
            &document_id,
            &path,
            &content,
            encoding.as_deref().unwrap_or("utf-8"),
            label.as_deref().unwrap_or("自动保存"),
        )
    })
    .await
    .map_err(|error| format!("本地历史后台任务失败：{error}"))?
}

#[tauri::command]
pub async fn local_history_list(
    app: tauri::AppHandle,
    document_id: String,
) -> Result<Vec<LocalHistoryEntry>, String> {
    tokio::task::spawn_blocking(move || history_store(&app)?.list(&document_id))
        .await
        .map_err(|error| format!("本地历史后台任务失败：{error}"))?
}

#[tauri::command]
pub async fn local_history_read(
    app: tauri::AppHandle,
    document_id: String,
    version_id: String,
) -> Result<LocalHistoryContent, String> {
    tokio::task::spawn_blocking(move || history_store(&app)?.read(&document_id, &version_id))
        .await
        .map_err(|error| format!("本地历史后台任务失败：{error}"))?
}

#[tauri::command]
pub async fn local_history_delete(
    app: tauri::AppHandle,
    document_id: String,
    version_id: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || history_store(&app)?.delete(&document_id, &version_id))
        .await
        .map_err(|error| format!("本地历史后台任务失败：{error}"))?
}

#[tauri::command]
pub async fn local_history_migrate(
    app: tauri::AppHandle,
    old_document_id: String,
    new_document_id: String,
    new_path: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        history_store(&app)?.migrate(&old_document_id, &new_document_id, &new_path)
    })
    .await
    .map_err(|error| format!("本地历史后台任务失败：{error}"))?
}

#[cfg(test)]
fn temp_root(name: &str) -> PathBuf {
    let path =
        std::env::temp_dir().join(format!("zeditor-history-{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}

#[test]
fn history_deduplicates_identical_content_and_survives_reopen() {
    let root = temp_root("dedupe");
    let store = LocalHistoryStore::new(root.clone());
    let first = store
        .record("doc-a", "C:/notes/a.md", "第一版", "utf-8", "保存")
        .unwrap();
    let duplicate = store
        .record("doc-a", "C:/notes/a.md", "第一版", "utf-8", "再次保存")
        .unwrap();
    assert_eq!(first.version_id, duplicate.version_id);
    store
        .record("doc-a", "C:/notes/a.md", "第二版", "utf-8", "保存")
        .unwrap();

    let reopened = LocalHistoryStore::new(root.clone());
    let versions = reopened.list("doc-a").unwrap();
    assert_eq!(versions.len(), 2);
    assert_eq!(
        reopened
            .read("doc-a", &versions[0].version_id)
            .unwrap()
            .content,
        "第二版"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn history_prunes_old_entries_and_rejects_oversized_content() {
    let root = temp_root("limits");
    let store = LocalHistoryStore::new(root.clone());
    let index_path = root.join("doc-a").join("index.json");
    fs::create_dir_all(index_path.parent().unwrap()).unwrap();
    fs::write(&index_path, r#"{"versions":[{"versionId":"old","documentId":"doc-a","path":"C:/notes/a.md","createdAt":"2000-01-01T00:00:00Z","sha256":"old","size":3,"encoding":"utf-8","label":"旧"}]}"#).unwrap();
    store
        .record("doc-a", "C:/notes/a.md", "新", "utf-8", "保存")
        .unwrap();
    assert_eq!(store.list("doc-a").unwrap().len(), 1);
    assert!(store
        .record(
            "doc-a",
            "C:/notes/a.md",
            &"x".repeat(MAX_HISTORY_BYTES + 1),
            "utf-8",
            "保存"
        )
        .is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn history_preserves_legacy_encoding() {
    let root = temp_root("encoding");
    let store = LocalHistoryStore::new(root.clone());
    let entry = store
        .record("doc-gbk", "C:/notes/gbk.md", "中文历史", "gbk", "保存")
        .unwrap();
    assert_eq!(entry.encoding, "gbk");
    assert_eq!(
        store.read("doc-gbk", &entry.version_id).unwrap().content,
        "中文历史"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn history_deduplication_includes_encoding() {
    let root = temp_root("encoding-dedupe");
    let store = LocalHistoryStore::new(root.clone());
    let utf8 = store
        .record("doc", "C:/note.md", "é", "utf-8", "保存")
        .unwrap();
    let gbk = store
        .record("doc", "C:/note.md", "茅", "gbk", "保存")
        .unwrap();
    assert_ne!(utf8.version_id, gbk.version_id);
    assert_eq!(store.read("doc", &utf8.version_id).unwrap().content, "é");
    assert_eq!(store.read("doc", &gbk.version_id).unwrap().content, "茅");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn history_path_migration_preserves_versions() {
    let root = temp_root("migration");
    let store = LocalHistoryStore::new(root.clone());
    store
        .record("doc-old", "C:/notes/old.md", "内容", "utf-8", "保存")
        .unwrap();
    store
        .migrate("doc-old", "doc-new", "C:/notes/new.md")
        .unwrap();
    assert!(store.list("doc-old").unwrap().is_empty());
    let versions = store.list("doc-new").unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].path, "C:/notes/new.md");
    let _ = fs::remove_dir_all(root);
}
