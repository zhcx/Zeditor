//! 下一代知识库与全文检索底座（ADR-02 M1）：
//! - SQLite WAL + 关系表（notes / headings / links / tags / properties / tasks / chunks / sync_state）
//! - 零词典 CJK Bigram + ASCII 混合预分词 + FTS5 BM25 毫秒级检索
//! - `notify` 跨平台后台文件监听 + 防抖增量更新 + Tauri 事件推送

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use rusqlite::{params, Connection};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

const MAX_DB_NOTES: usize = 50_000;
const MAX_SCAN_DEPTH: usize = 64;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CHUNK_CHARS: usize = 900;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".zeditor"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeDbSyncStats {
    pub root: String,
    pub total_notes: usize,
    pub indexed_changed: usize,
    pub removed: usize,
    pub total_chunks: usize,
    pub elapsed_ms: u64,
    pub watching: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeDbStats {
    pub root: String,
    pub notes: usize,
    pub open_tasks: usize,
    pub tags: usize,
    pub links: usize,
    pub chunks: usize,
    pub db_bytes: u64,
    pub watching: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeRagHit {
    pub index: usize,
    pub path: String,
    pub title: String,
    pub heading: String,
    pub start_line: usize,
    pub end_line: usize,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeSearchHit {
    pub path: String,
    pub title: String,
    pub heading: String,
    pub start_line: usize,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct ParsedSearchQuery {
    pub tags: Vec<String>,
    pub path_filters: Vec<String>,
    pub prop_filters: Vec<(String, String)>,
    pub excluded_terms: Vec<String>,
    pub text_terms: Vec<String>,
}

struct ParsedChunk {
    heading: String,
    start_line: usize,
    end_line: usize,
    snippet: String,
    body_tokens: String,
}

struct ParsedHeading {
    level: usize,
    text: String,
    line: usize,
}

struct ParsedLink {
    target_raw: String,
    anchor: Option<String>,
    is_embed: bool,
    line: usize,
    excerpt: String,
}

struct ParsedTask {
    line: usize,
    done: bool,
    due_date: Option<String>,
    text: String,
    tags_json: String,
}

struct ParsedNoteData {
    title: String,
    word_count: usize,
    headings: Vec<ParsedHeading>,
    links: Vec<ParsedLink>,
    tags: Vec<String>,
    properties: Vec<(String, String, String)>,
    tasks: Vec<ParsedTask>,
    chunks: Vec<ParsedChunk>,
}

fn is_han(ch: char) -> bool {
    matches!(ch as u32,
        0x4E00..=0x9FFF
        | 0x3400..=0x4DBF
        | 0xF900..=0xFAFF
        | 0x20000..=0x2A6DF
    )
}

/// 零词典中英混合预分词器：
/// - ASCII 字母/数字保留小写完整词元（>=2 字符）
/// - 连续汉字按 2 字 Bigram 切分（单字保留），完美支持 1 字 / 2 字 / 长词中文检索
pub(crate) fn tokenize_cjk_hybrid(input: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut han_buf: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if buf.len() >= 2 {
            out.push(buf.to_ascii_lowercase());
        }
        buf.clear();
    };
    let flush_han = |buf: &mut Vec<char>, out: &mut Vec<String>| {
        if buf.len() == 1 {
            out.push(buf[0].to_string());
        } else if buf.len() >= 2 {
            for win in buf.windows(2) {
                let mut pair = String::with_capacity(8);
                pair.push(win[0]);
                pair.push(win[1]);
                out.push(pair);
            }
        }
        buf.clear();
    };

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            flush_han(&mut han_buf, &mut tokens);
            ascii_buf.push(ch);
        } else if is_han(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            han_buf.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_han(&mut han_buf, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_han(&mut han_buf, &mut tokens);

    tokens.join(" ")
}

/// 解析结构化查询 DSL：`tag:#工作 path:docs prop:status=doing -草稿 增量同步`
pub(crate) fn parse_search_query(raw: &str) -> ParsedSearchQuery {
    let mut parsed = ParsedSearchQuery::default();
    for piece in raw.split_whitespace() {
        if let Some(rest) = piece.strip_prefix("tag:") {
            let clean = rest.trim_start_matches('#').trim();
            if !clean.is_empty() {
                parsed.tags.push(clean.to_string());
            }
        } else if let Some(rest) = piece.strip_prefix("path:") {
            let clean = rest.trim();
            if !clean.is_empty() {
                parsed
                    .path_filters
                    .push(clean.replace('\\', "/").to_lowercase());
            }
        } else if let Some(rest) = piece.strip_prefix("prop:") {
            if let Some((k, v)) = rest.split_once('=') {
                let key = k.trim();
                let val = v.trim();
                if !key.is_empty() && !val.is_empty() {
                    parsed.prop_filters.push((key.to_string(), val.to_string()));
                }
            }
        } else if let Some(rest) = piece.strip_prefix('-') {
            let clean = rest.trim();
            if !clean.is_empty() {
                parsed.excluded_terms.push(clean.to_string());
            }
        } else {
            parsed.text_terms.push(piece.to_string());
        }
    }
    parsed
}

fn normalize_path_key(path: &Path) -> String {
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

fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        .unwrap_or(false)
}

fn db_file_for_root(db_dir: &Path, canonical_root: &Path) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(normalize_path_key(canonical_root).as_bytes());
    let digest = hex::encode(hasher.finalize());
    db_dir.join(format!("kb-{}.db", &digest[..16]))
}

fn open_connection(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建索引目录：{e}"))?;
    }
    let conn = Connection::open(db_path).map_err(|e| format!("打开 SQLite 索引失败：{e}"))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .map_err(|e| format!("配置 SQLite PRAGMA 失败：{e}"))?;
    init_schema(&conn)?;
    Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS notes (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            path        TEXT NOT NULL UNIQUE,
            path_lower  TEXT NOT NULL,
            title       TEXT NOT NULL,
            mtime_ms    INTEGER NOT NULL,
            size        INTEGER NOT NULL,
            sha256      TEXT NOT NULL,
            word_count  INTEGER NOT NULL DEFAULT 0,
            updated_at  INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notes_path_lower ON notes(path_lower);

        CREATE TABLE IF NOT EXISTS headings (
            note_id     INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            level       INTEGER NOT NULL,
            text        TEXT NOT NULL,
            line        INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_headings_note ON headings(note_id, line);

        CREATE TABLE IF NOT EXISTS links (
            from_note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            target_raw   TEXT NOT NULL,
            anchor       TEXT,
            is_embed     INTEGER NOT NULL DEFAULT 0,
            line         INTEGER NOT NULL,
            excerpt      TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_links_target ON links(target_raw);

        CREATE TABLE IF NOT EXISTS tags (
            note_id     INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            tag         TEXT NOT NULL,
            PRIMARY KEY (note_id, tag)
        );
        CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag);

        CREATE TABLE IF NOT EXISTS properties (
            note_id     INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            key         TEXT NOT NULL,
            value_text  TEXT NOT NULL,
            value_type  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_props_kv ON properties(key, value_text);

        CREATE TABLE IF NOT EXISTS tasks (
            note_id     INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            line        INTEGER NOT NULL,
            done        INTEGER NOT NULL,
            due_date    TEXT,
            text        TEXT NOT NULL,
            tags_json   TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS idx_tasks_done_due ON tasks(done, due_date);

        CREATE TABLE IF NOT EXISTS chunks (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            note_id     INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            heading     TEXT NOT NULL,
            start_line  INTEGER NOT NULL,
            end_line    INTEGER NOT NULL,
            snippet     TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_note ON chunks(note_id);

        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            title_tokens,
            heading_tokens,
            body_tokens,
            tokenize='unicode61'
        );

        CREATE TABLE IF NOT EXISTS sync_state (
            path             TEXT PRIMARY KEY,
            provider         TEXT NOT NULL,
            local_sha256     TEXT,
            remote_etag      TEXT,
            last_sync_sha256 TEXT,
            deleted_at_ms    INTEGER
        );",
    )
    .map_err(|e| format!("初始化 SQLite Schema 失败：{e}"))?;
    Ok(())
}

fn split_frontmatter(source: &str) -> (Option<serde_yaml::Mapping>, usize) {
    let lines: Vec<&str> = source.lines().collect();
    if lines.len() < 3 || lines[0].trim_start_matches('\u{feff}').trim() != "---" {
        return (None, 0);
    }
    for (i, line) in lines.iter().enumerate().skip(1) {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            let yaml_src = lines[1..i].join("\n");
            if let Ok(serde_yaml::Value::Mapping(map)) =
                serde_yaml::from_str::<serde_yaml::Value>(&yaml_src)
            {
                return (Some(map), i + 1);
            }
            return (None, 0);
        }
    }
    (None, 0)
}

fn yaml_value_to_string(value: &serde_yaml::Value) -> (String, &'static str) {
    match value {
        serde_yaml::Value::String(s) => (s.clone(), "string"),
        serde_yaml::Value::Number(n) => (n.to_string(), "number"),
        serde_yaml::Value::Bool(b) => (b.to_string(), "boolean"),
        serde_yaml::Value::Sequence(seq) => {
            let joined = seq
                .iter()
                .filter_map(|item| match item {
                    serde_yaml::Value::String(s) => Some(s.clone()),
                    serde_yaml::Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join(", ");
            (joined, "list")
        }
        _ => (String::new(), "string"),
    }
}

fn extract_inline_tags(line: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace()) {
            let start = i + 1;
            let mut end = start;
            while end < chars.len() {
                let c = chars[end];
                if c.is_alphanumeric() || c == '_' || c == '-' || c == '/' {
                    end += 1;
                } else {
                    break;
                }
            }
            if end > start {
                let raw: String = chars[start..end].iter().collect();
                let clean = raw.trim_matches('/');
                if !clean.is_empty() && !clean.contains("//") {
                    tags.push(clean.to_string());
                }
            }
            i = end;
            continue;
        }
        i += 1;
    }
    tags
}

fn parse_markdown_for_db(path: &str, source: &str) -> ParsedNoteData {
    let (fm_map, body_start_line) = split_frontmatter(source);
    let mut properties = Vec::new();
    let mut tag_set: HashSet<String> = HashSet::new();
    let mut fm_title: Option<String> = None;

    if let Some(map) = fm_map {
        for (k, v) in map {
            let Some(key) = k.as_str() else { continue };
            if key == "title" {
                if let Some(t) = v.as_str() {
                    let trimmed = t.trim();
                    if !trimmed.is_empty() {
                        fm_title = Some(trimmed.to_string());
                    }
                }
            }
            if key == "tags" || key == "tag" {
                match &v {
                    serde_yaml::Value::Sequence(seq) => {
                        for item in seq {
                            if let Some(s) = item.as_str() {
                                let clean = s.trim().trim_start_matches('#').trim_matches('/');
                                if !clean.is_empty() {
                                    tag_set.insert(clean.to_string());
                                }
                            }
                        }
                    }
                    serde_yaml::Value::String(s) => {
                        for part in s.split(|c: char| c == ',' || c == '，' || c.is_whitespace()) {
                            let clean = part.trim().trim_start_matches('#').trim_matches('/');
                            if !clean.is_empty() {
                                tag_set.insert(clean.to_string());
                            }
                        }
                    }
                    _ => {}
                }
            }
            let (val_text, val_type) = yaml_value_to_string(&v);
            if !val_text.is_empty() {
                properties.push((key.to_string(), val_text, val_type.to_string()));
            }
        }
    }

    let basename = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名")
        .to_string();

    let lines: Vec<&str> = source.lines().collect();
    let mut headings = Vec::new();
    let mut links = Vec::new();
    let mut tasks = Vec::new();
    let mut chunks = Vec::new();

    let mut fence: Option<char> = None;
    let mut current_heading = fm_title.clone().unwrap_or_else(|| basename.clone());
    let mut chunk_start = body_start_line + 1;
    let mut chunk_buf: Vec<&str> = Vec::new();

    let wiki_re = regex::Regex::new(r"(!?)\[\[([^\]\r\n]+)\]\]").ok();
    let task_re = regex::Regex::new(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$").ok();
    let due_re = regex::Regex::new(r"(?i)(?:📅\s*|@due(?:\(|:)?\s*)(\d{4}-\d{2}-\d{2})").ok();

    let flush_chunk = |heading: &str,
                       start_line: usize,
                       end_line: usize,
                       buf: &[&str],
                       out: &mut Vec<ParsedChunk>| {
        let joined = buf.join("\n").trim().to_string();
        if joined.is_empty() {
            return;
        }
        let snippet: String = joined.split_whitespace().collect::<Vec<_>>().join(" ");
        let short_snippet: String = snippet.chars().take(260).collect();
        let body_tokens =
            tokenize_cjk_hybrid(&joined.chars().take(MAX_CHUNK_CHARS * 2).collect::<String>());
        out.push(ParsedChunk {
            heading: heading.to_string(),
            start_line,
            end_line: end_line.max(start_line),
            snippet: short_snippet,
            body_tokens,
        });
    };

    for (idx, line) in lines.iter().enumerate().skip(body_start_line) {
        let line_no = idx + 1;
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let marker = trimmed.chars().next().unwrap_or('`');
            if fence.is_none() {
                fence = Some(marker);
            } else if fence == Some(marker) {
                fence = None;
            }
            chunk_buf.push(line);
            continue;
        }

        if fence.is_none() {
            // ATX 标题检测与章节分块
            let hashes = trimmed.chars().take_while(|&c| c == '#').count();
            if (1..=6).contains(&hashes) {
                let after = &trimmed[hashes..];
                if after.is_empty() || after.starts_with(' ') || after.starts_with('\t') {
                    let text = after.trim().trim_end_matches('#').trim();
                    if !text.is_empty() {
                        flush_chunk(
                            &current_heading,
                            chunk_start,
                            line_no.saturating_sub(1),
                            &chunk_buf,
                            &mut chunks,
                        );
                        headings.push(ParsedHeading {
                            level: hashes,
                            text: text.to_string(),
                            line: line_no,
                        });
                        current_heading = text.to_string();
                        chunk_start = line_no;
                        chunk_buf.clear();
                        continue;
                    }
                }
            }

            for tag in extract_inline_tags(line) {
                tag_set.insert(tag);
            }

            if let Some(ref re) = wiki_re {
                for cap in re.captures_iter(line) {
                    let is_embed = cap.get(1).map(|m| m.as_str() == "!").unwrap_or(false);
                    let inner = cap.get(2).map(|m| m.as_str()).unwrap_or("");
                    let path_part = inner.split('|').next().unwrap_or(inner);
                    let (target, anchor) = match path_part.split_once('#') {
                        Some((t, a)) => (
                            t.trim(),
                            Some(a.trim().to_string()).filter(|s| !s.is_empty()),
                        ),
                        None => (path_part.trim(), None),
                    };
                    if !target.is_empty() || anchor.is_some() {
                        let excerpt: String = line.trim().chars().take(200).collect();
                        links.push(ParsedLink {
                            target_raw: target.to_string(),
                            anchor,
                            is_embed,
                            line: line_no,
                            excerpt,
                        });
                    }
                }
            }

            if let Some(ref re) = task_re {
                if let Some(cap) = re.captures(line) {
                    let done = cap
                        .get(1)
                        .map(|m| m.as_str().eq_ignore_ascii_case("x"))
                        .unwrap_or(false);
                    let raw_text = cap.get(2).map(|m| m.as_str()).unwrap_or("");
                    let due_date = due_re
                        .as_ref()
                        .and_then(|d| d.captures(raw_text))
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string());
                    let task_tags = extract_inline_tags(raw_text);
                    let tags_json =
                        serde_json::to_string(&task_tags).unwrap_or_else(|_| "[]".to_string());
                    tasks.push(ParsedTask {
                        line: line_no,
                        done,
                        due_date,
                        text: raw_text.trim().to_string(),
                        tags_json,
                    });
                }
            }
        }

        chunk_buf.push(line);
    }

    flush_chunk(
        &current_heading,
        chunk_start,
        lines.len().max(1),
        &chunk_buf,
        &mut chunks,
    );

    let title = fm_title
        .or_else(|| headings.first().map(|h| h.text.clone()))
        .unwrap_or(basename);

    if chunks.is_empty() && !title.is_empty() {
        chunks.push(ParsedChunk {
            heading: title.clone(),
            start_line: 1,
            end_line: lines.len().max(1),
            snippet: title.clone(),
            body_tokens: tokenize_cjk_hybrid(&title),
        });
    }

    let word_count = source.chars().filter(|c| is_han(*c)).count()
        + source
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|w| !w.is_empty())
            .count();

    let mut tags: Vec<String> = tag_set.into_iter().collect();
    tags.sort();

    ParsedNoteData {
        title,
        word_count,
        headings,
        links,
        tags,
        properties,
        tasks,
        chunks,
    }
}

fn upsert_note_in_tx(
    tx: &rusqlite::Transaction<'_>,
    path: &str,
    mtime_ms: u64,
    size: u64,
    content: &str,
) -> Result<(), String> {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    let sha256 = hex::encode(hasher.finalize());
    let now_ms = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let path_lower = normalize_path_key(Path::new(path));
    let parsed = parse_markdown_for_db(path, content);

    // 若已存在旧记录，先删除旧的 FTS5 块索引，再由 ON DELETE CASCADE 清理子表
    if let Ok(existing_id) = tx.query_row(
        "SELECT id FROM notes WHERE path = ?1",
        params![path],
        |row| row.get::<_, i64>(0),
    ) {
        tx.execute(
            "DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE note_id = ?1)",
            params![existing_id],
        )
        .map_err(|e| format!("清理旧 FTS5 失败：{e}"))?;
        tx.execute("DELETE FROM notes WHERE id = ?1", params![existing_id])
            .map_err(|e| format!("删除旧笔记索引失败：{e}"))?;
    }

    tx.execute(
        "INSERT INTO notes (path, path_lower, title, mtime_ms, size, sha256, word_count, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            path,
            path_lower,
            parsed.title,
            mtime_ms as i64,
            size as i64,
            sha256,
            parsed.word_count as i64,
            now_ms,
        ],
    )
    .map_err(|e| format!("写入 notes 失败：{e}"))?;
    let note_id = tx.last_insert_rowid();

    {
        let mut stmt = tx
            .prepare_cached(
                "INSERT INTO headings (note_id, level, text, line) VALUES (?1, ?2, ?3, ?4)",
            )
            .map_err(|e| format!("prepare headings 失败：{e}"))?;
        for h in &parsed.headings {
            stmt.execute(params![note_id, h.level as i64, h.text, h.line as i64])
                .map_err(|e| format!("insert heading 失败：{e}"))?;
        }
    }
    {
        let mut stmt = tx
            .prepare_cached("INSERT INTO links (from_note_id, target_raw, anchor, is_embed, line, excerpt) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
            .map_err(|e| format!("prepare links 失败：{e}"))?;
        for l in &parsed.links {
            stmt.execute(params![
                note_id,
                l.target_raw,
                l.anchor,
                if l.is_embed { 1i64 } else { 0i64 },
                l.line as i64,
                l.excerpt
            ])
            .map_err(|e| format!("insert link 失败：{e}"))?;
        }
    }
    {
        let mut stmt = tx
            .prepare_cached("INSERT OR IGNORE INTO tags (note_id, tag) VALUES (?1, ?2)")
            .map_err(|e| format!("prepare tags 失败：{e}"))?;
        for tag in &parsed.tags {
            stmt.execute(params![note_id, tag])
                .map_err(|e| format!("insert tag 失败：{e}"))?;
        }
    }
    {
        let mut stmt = tx
            .prepare_cached("INSERT INTO properties (note_id, key, value_text, value_type) VALUES (?1, ?2, ?3, ?4)")
            .map_err(|e| format!("prepare properties 失败：{e}"))?;
        for (k, v, t) in &parsed.properties {
            stmt.execute(params![note_id, k, v, t])
                .map_err(|e| format!("insert property 失败：{e}"))?;
        }
    }
    {
        let mut stmt = tx
            .prepare_cached("INSERT INTO tasks (note_id, line, done, due_date, text, tags_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
            .map_err(|e| format!("prepare tasks 失败：{e}"))?;
        for t in &parsed.tasks {
            stmt.execute(params![
                note_id,
                t.line as i64,
                if t.done { 1i64 } else { 0i64 },
                t.due_date,
                t.text,
                t.tags_json
            ])
            .map_err(|e| format!("insert task 失败：{e}"))?;
        }
    }

    let title_tokens = tokenize_cjk_hybrid(&parsed.title);
    for chunk in &parsed.chunks {
        tx.execute(
            "INSERT INTO chunks (note_id, heading, start_line, end_line, snippet) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                note_id,
                chunk.heading,
                chunk.start_line as i64,
                chunk.end_line as i64,
                chunk.snippet
            ],
        )
        .map_err(|e| format!("insert chunk 失败：{e}"))?;
        let chunk_id = tx.last_insert_rowid();
        let heading_tokens = tokenize_cjk_hybrid(&chunk.heading);
        tx.execute(
            "INSERT INTO chunks_fts (rowid, title_tokens, heading_tokens, body_tokens) VALUES (?1, ?2, ?3, ?4)",
            params![chunk_id, title_tokens, heading_tokens, chunk.body_tokens],
        )
        .map_err(|e| format!("insert chunks_fts 失败：{e}"))?;
    }

    Ok(())
}

fn delete_note_by_path(conn: &mut Connection, path: &str) -> Result<bool, String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("开启事务失败：{e}"))?;
    let existing: Option<i64> = tx
        .query_row("SELECT id FROM notes WHERE path = ?1", params![path], |r| {
            r.get(0)
        })
        .ok();
    let Some(note_id) = existing else {
        return Ok(false);
    };
    tx.execute(
        "DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE note_id = ?1)",
        params![note_id],
    )
    .map_err(|e| format!("删除 FTS5 块失败：{e}"))?;
    tx.execute("DELETE FROM notes WHERE id = ?1", params![note_id])
        .map_err(|e| format!("删除笔记失败：{e}"))?;
    tx.commit().map_err(|e| format!("提交删除事务失败：{e}"))?;
    Ok(true)
}

fn sync_root_sync(db_dir: &Path, root: &str) -> Result<(PathBuf, KnowledgeDbSyncStats), String> {
    let started = Instant::now();
    let canonical_root =
        std::fs::canonicalize(root).map_err(|e| format!("无法访问知识库目录：{e}"))?;
    let root_meta =
        std::fs::metadata(&canonical_root).map_err(|e| format!("无法读取目录信息：{e}"))?;
    if !root_meta.is_dir() {
        return Err("知识库路径必须是文件夹".to_string());
    }
    if canonical_root.parent().is_none() {
        return Err("出于安全考虑，不能将磁盘根目录作为知识库索引".to_string());
    }

    let db_path = db_file_for_root(db_dir, &canonical_root);
    let mut conn = open_connection(&db_path)?;

    // 读取已有 (path -> (mtime_ms, size))
    let mut existing: HashMap<String, (u64, u64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT path, mtime_ms, size FROM notes")
            .map_err(|e| format!("查询已有笔记失败：{e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)? as u64,
                    row.get::<_, i64>(2)? as u64,
                ))
            })
            .map_err(|e| format!("读取已有笔记失败：{e}"))?;
        for row in rows.flatten() {
            existing.insert(row.0, (row.1, row.2));
        }
    }

    let mut seen: HashSet<String> = HashSet::new();
    let mut to_upsert: Vec<(String, u64, u64, String)> = Vec::new();
    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    queue.push_back((canonical_root.clone(), 0));

    while let Some((dir, depth)) = queue.pop_front() {
        if seen.len() >= MAX_DB_NOTES || depth > MAX_SCAN_DEPTH {
            continue;
        }
        if !visited_dirs.insert(normalize_path_key(&dir)) {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let entry_path = entry.path();
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if ft.is_dir() {
                if SKIP_DIRS.contains(&name_str.as_ref()) || name_str.starts_with('.') {
                    continue;
                }
                queue.push_back((entry_path, depth + 1));
                continue;
            }
            if !ft.is_file() || !is_markdown_path(&entry_path) || seen.len() >= MAX_DB_NOTES {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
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
            let path_str = display_path(&entry_path);
            seen.insert(path_str.clone());

            if existing.get(&path_str) == Some(&(mtime_ms, size)) {
                continue;
            }
            if let Ok(bytes) = std::fs::read(&entry_path) {
                if let Ok(decoded) = crate::text_encoding::decode_text(&bytes, None) {
                    to_upsert.push((path_str, mtime_ms, size, decoded.content));
                }
            }
        }
    }

    let to_remove: Vec<String> = existing
        .keys()
        .filter(|path| !seen.contains(*path))
        .cloned()
        .collect();

    let indexed_changed = to_upsert.len();
    let removed = to_remove.len();

    if indexed_changed > 0 || removed > 0 {
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启索引事务失败：{e}"))?;
        for path in &to_remove {
            if let Ok(note_id) =
                tx.query_row("SELECT id FROM notes WHERE path = ?1", params![path], |r| {
                    r.get::<_, i64>(0)
                })
            {
                let _ = tx.execute(
                    "DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE note_id = ?1)",
                    params![note_id],
                );
                let _ = tx.execute("DELETE FROM notes WHERE id = ?1", params![note_id]);
            }
        }
        for (path, mtime_ms, size, content) in &to_upsert {
            upsert_note_in_tx(&tx, path, *mtime_ms, *size, content)?;
        }
        tx.commit().map_err(|e| format!("提交索引事务失败：{e}"))?;
    }

    let total_notes: usize = conn
        .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0) as usize;
    let total_chunks: usize = conn
        .query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0) as usize;

    Ok((
        canonical_root,
        KnowledgeDbSyncStats {
            root: root.to_string(),
            total_notes,
            indexed_changed,
            removed,
            total_chunks,
            elapsed_ms: started.elapsed().as_millis() as u64,
            watching: false,
        },
    ))
}

fn build_fts_match_expression(terms: &[String]) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    for term in terms {
        let tokenized = tokenize_cjk_hybrid(term);
        for tok in tokenized.split_whitespace() {
            let safe = tok.replace('"', "");
            if !safe.is_empty() {
                parts.push(format!("\"{safe}\""));
            }
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" OR "))
    }
}

fn query_rag_sync(
    db_dir: &Path,
    root: &str,
    query: &str,
    top_k: usize,
) -> Result<Vec<KnowledgeRagHit>, String> {
    let canonical_root =
        std::fs::canonicalize(root).map_err(|e| format!("无法访问知识库目录：{e}"))?;
    let db_path = db_file_for_root(db_dir, &canonical_root);
    if !db_path.exists() {
        return Ok(Vec::new());
    }
    let conn = open_connection(&db_path)?;
    let parsed = parse_search_query(query);
    let Some(fts_expr) = build_fts_match_expression(&parsed.text_terms) else {
        return Ok(Vec::new());
    };

    let limit = top_k.clamp(1, 30) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT n.path, n.title, c.heading, c.start_line, c.end_line, c.snippet,
                    bm25(chunks_fts, 8.0, 4.0, 1.0) AS rank
             FROM chunks_fts
             JOIN chunks c ON c.id = chunks_fts.rowid
             JOIN notes n ON n.id = c.note_id
             WHERE chunks_fts MATCH ?1
             ORDER BY rank ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("FTS5 查询编译失败：{e}"))?;

    let rows = stmt
        .query_map(params![fts_expr, limit * 3], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)? as usize,
                row.get::<_, i64>(4)? as usize,
                row.get::<_, String>(5)?,
                -row.get::<_, f64>(6)?,
            ))
        })
        .map_err(|e| format!("FTS5 查询执行失败：{e}"))?;

    let mut hits = Vec::new();
    for row in rows.flatten() {
        let (path, title, heading, start_line, end_line, snippet, score) = row;
        let path_l = path.replace('\\', "/").to_lowercase();
        if !parsed.path_filters.is_empty()
            && !parsed.path_filters.iter().all(|f| path_l.contains(f))
        {
            continue;
        }
        if !parsed.excluded_terms.is_empty() {
            let lower_snip = snippet.to_lowercase();
            if parsed
                .excluded_terms
                .iter()
                .any(|ex| lower_snip.contains(&ex.to_lowercase()))
            {
                continue;
            }
        }
        if !parsed.tags.is_empty() {
            let mut matched_all = true;
            for tag in &parsed.tags {
                let prefix = format!("{tag}/%");
                let count: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM tags t JOIN notes n ON n.id = t.note_id
                         WHERE n.path = ?1 AND (t.tag = ?2 OR t.tag LIKE ?3)",
                        params![path, tag, prefix],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if count == 0 {
                    matched_all = false;
                    break;
                }
            }
            if !matched_all {
                continue;
            }
        }
        if !parsed.prop_filters.is_empty() {
            let mut matched_all = true;
            for (k, v) in &parsed.prop_filters {
                let count: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM properties p JOIN notes n ON n.id = p.note_id
                         WHERE n.path = ?1 AND p.key = ?2 AND lower(p.value_text) = lower(?3)",
                        params![path, k, v],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if count == 0 {
                    matched_all = false;
                    break;
                }
            }
            if !matched_all {
                continue;
            }
        }

        hits.push(KnowledgeRagHit {
            index: hits.len() + 1,
            path,
            title,
            heading,
            start_line,
            end_line,
            snippet,
            score: (score * 1000.0).round() / 1000.0,
        });
        if hits.len() >= top_k.clamp(1, 30) {
            break;
        }
    }

    Ok(hits)
}

/// 托管在 Tauri State 中的知识库 SQLite + `notify` 实时监听管理器。
pub struct KnowledgeDbManager {
    db_dir: PathBuf,
    active_watcher: Mutex<Option<(String, RecommendedWatcher)>>,
}

impl KnowledgeDbManager {
    pub fn new(db_dir: PathBuf) -> Self {
        Self {
            db_dir,
            active_watcher: Mutex::new(None),
        }
    }

    fn ensure_watcher(&self, app: AppHandle, canonical_root: PathBuf) -> bool {
        let root_key = normalize_path_key(&canonical_root);
        let mut guard = self
            .active_watcher
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if let Some((existing_key, _)) = guard.as_ref() {
            if existing_key == &root_key {
                return true;
            }
        }

        let db_path = db_file_for_root(&self.db_dir, &canonical_root);
        let root_for_emit = display_path(&canonical_root);
        let pending_paths: Arc<Mutex<HashSet<PathBuf>>> = Arc::new(Mutex::new(HashSet::new()));
        let pending_clone = Arc::clone(&pending_paths);
        let app_clone = app.clone();

        // 后台防抖刷新线程：每 300ms 批量处理变更文件并更新 SQLite，然后通知前端
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(300)).await;
                let batch: Vec<PathBuf> = {
                    let mut set = pending_clone.lock().unwrap_or_else(|p| p.into_inner());
                    if set.is_empty() {
                        continue;
                    }
                    set.drain().collect()
                };
                let db_path_clone = db_path.clone();
                let changed_count = tokio::task::spawn_blocking(move || {
                    let Ok(mut conn) = open_connection(&db_path_clone) else {
                        return 0usize;
                    };
                    let mut applied = 0usize;
                    for path in batch {
                        if !is_markdown_path(&path) {
                            continue;
                        }
                        let path_str = display_path(&path);
                        if !path.exists() {
                            if delete_note_by_path(&mut conn, &path_str).unwrap_or(false) {
                                applied += 1;
                            }
                            continue;
                        }
                        let Ok(meta) = std::fs::metadata(&path) else {
                            continue;
                        };
                        if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
                            continue;
                        }
                        let mtime_ms = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_millis() as u64)
                            .unwrap_or(0);
                        let Ok(bytes) = std::fs::read(&path) else {
                            continue;
                        };
                        let Ok(decoded) = crate::text_encoding::decode_text(&bytes, None) else {
                            continue;
                        };
                        if let Ok(tx) = conn.transaction() {
                            if upsert_note_in_tx(
                                &tx,
                                &path_str,
                                mtime_ms,
                                meta.len(),
                                &decoded.content,
                            )
                            .is_ok()
                                && tx.commit().is_ok()
                            {
                                applied += 1;
                            }
                        }
                    }
                    applied
                })
                .await
                .unwrap_or(0);

                if changed_count > 0 {
                    let _ = app_clone.emit(
                        "zeditor-knowledge-delta",
                        serde_json::json!({ "root": root_for_emit, "changed": changed_count }),
                    );
                }
            }
        });

        let watcher_res = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let mut set = pending_paths.lock().unwrap_or_else(|p| p.into_inner());
                for path in event.paths {
                    if is_markdown_path(&path) {
                        set.insert(path);
                    }
                }
            }
        });

        if let Ok(mut watcher) = watcher_res {
            if watcher
                .watch(&canonical_root, RecursiveMode::Recursive)
                .is_ok()
            {
                *guard = Some((root_key, watcher));
                return true;
            }
        }
        false
    }

    fn is_watching(&self, canonical_root: &Path) -> bool {
        let key = normalize_path_key(canonical_root);
        self.active_watcher
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
            .map(|(k, _)| k == &key)
            .unwrap_or(false)
    }
}

#[tauri::command]
pub async fn knowledge_db_sync(
    app: AppHandle,
    manager: State<'_, KnowledgeDbManager>,
    root: String,
) -> Result<KnowledgeDbSyncStats, String> {
    let db_dir = manager.db_dir.clone();
    let root_clone = root.clone();
    let (canonical_root, mut stats) =
        tokio::task::spawn_blocking(move || sync_root_sync(&db_dir, &root_clone))
            .await
            .map_err(|e| format!("SQLite 索引任务异常：{e}"))??;
    stats.watching = manager.ensure_watcher(app, canonical_root);
    Ok(stats)
}

#[tauri::command]
pub async fn knowledge_db_rag(
    manager: State<'_, KnowledgeDbManager>,
    root: String,
    query: String,
    top_k: Option<usize>,
) -> Result<Vec<KnowledgeRagHit>, String> {
    let db_dir = manager.db_dir.clone();
    let limit = top_k.unwrap_or(5);
    tokio::task::spawn_blocking(move || query_rag_sync(&db_dir, &root, &query, limit))
        .await
        .map_err(|e| format!("SQLite RAG 检索异常：{e}"))?
}

#[tauri::command]
pub async fn knowledge_db_search(
    manager: State<'_, KnowledgeDbManager>,
    root: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<KnowledgeSearchHit>, String> {
    let db_dir = manager.db_dir.clone();
    let top = limit.unwrap_or(20);
    let hits = tokio::task::spawn_blocking(move || query_rag_sync(&db_dir, &root, &query, top))
        .await
        .map_err(|e| format!("SQLite 全文搜索异常：{e}"))??;
    Ok(hits
        .into_iter()
        .map(|h| KnowledgeSearchHit {
            path: h.path,
            title: h.title,
            heading: h.heading,
            start_line: h.start_line,
            snippet: h.snippet,
            score: h.score,
        })
        .collect())
}

#[tauri::command]
pub async fn knowledge_db_stats(
    manager: State<'_, KnowledgeDbManager>,
    root: String,
) -> Result<KnowledgeDbStats, String> {
    let db_dir = manager.db_dir.clone();
    let root_clone = root.clone();
    let canonical = std::fs::canonicalize(&root).map_err(|e| format!("无法访问目录：{e}"))?;
    let watching = manager.is_watching(&canonical);
    tokio::task::spawn_blocking(move || {
        let db_path = db_file_for_root(&db_dir, &canonical);
        if !db_path.exists() {
            return Ok(KnowledgeDbStats {
                root: root_clone,
                notes: 0,
                open_tasks: 0,
                tags: 0,
                links: 0,
                chunks: 0,
                db_bytes: 0,
                watching,
            });
        }
        let db_bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
        let conn = open_connection(&db_path)?;
        let count = |sql: &str| -> usize {
            conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0) as usize
        };
        Ok(KnowledgeDbStats {
            root: root_clone,
            notes: count("SELECT COUNT(*) FROM notes"),
            open_tasks: count("SELECT COUNT(*) FROM tasks WHERE done = 0"),
            tags: count("SELECT COUNT(DISTINCT tag) FROM tags"),
            links: count("SELECT COUNT(*) FROM links"),
            chunks: count("SELECT COUNT(*) FROM chunks"),
            db_bytes,
            watching,
        })
    })
    .await
    .map_err(|e| format!("读取 SQLite 统计异常：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hybrid_tokenizer_handles_two_char_cjk_and_english() {
        let tokens = tokenize_cjk_hybrid("Zeditor 白板同步 RAG 引擎");
        assert!(tokens.contains("zeditor"));
        assert!(tokens.contains("白板"));
        assert!(tokens.contains("板同"));
        assert!(tokens.contains("同步"));
        assert!(tokens.contains("rag"));
        assert!(tokens.contains("引擎"));
    }

    #[test]
    fn search_dsl_parses_structured_filters_and_exclusions() {
        let parsed =
            parse_search_query("tag:#工作/前端 path:docs prop:status=doing -草稿 增量同步");
        assert_eq!(parsed.tags, vec!["工作/前端"]);
        assert_eq!(parsed.path_filters, vec!["docs"]);
        assert_eq!(
            parsed.prop_filters,
            vec![("status".to_string(), "doing".to_string())]
        );
        assert_eq!(parsed.excluded_terms, vec!["草稿"]);
        assert_eq!(parsed.text_terms, vec!["增量同步"]);
    }

    #[test]
    fn sqlite_wal_incremental_sync_and_fts5_cjk_rag_work_end_to_end() {
        let base = std::env::temp_dir().join(format!("zeditor-kb-db-{}", std::process::id()));
        let vault = base.join("vault");
        let db_dir = base.join("db");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(vault.join("docs")).unwrap();

        std::fs::write(
            vault.join("docs").join("sync.md"),
            "---\ntitle: 同步架构\nstatus: doing\ntags:\n  - 工作/内核\n---\n# 概览\n\n## 双向增量同步\n使用 SQLite WAL 与 SHA-256 实现秒级同步。\n- [ ] 完成测试\n",
        )
        .unwrap();
        std::fs::write(
            vault.join("cooking.md"),
            "# 番茄炒蛋\n\n准备两个鸡蛋和一颗番茄。\n",
        )
        .unwrap();

        let (_, first) = sync_root_sync(&db_dir, vault.to_str().unwrap()).expect("first sync");
        assert_eq!(first.total_notes, 2);
        assert_eq!(first.indexed_changed, 2);
        assert_eq!(first.removed, 0);

        // 二次同步无改动时 0 篇重解析
        let (_, second) = sync_root_sync(&db_dir, vault.to_str().unwrap()).expect("second sync");
        assert_eq!(second.total_notes, 2);
        assert_eq!(second.indexed_changed, 0);

        // 2 字中文 + 结构化 DSL 过滤
        let hits = query_rag_sync(
            &db_dir,
            vault.to_str().unwrap(),
            "tag:工作 path:docs prop:status=doing 同步",
            5,
        )
        .expect("rag query");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "同步架构");
        assert_eq!(hits[0].heading, "双向增量同步");

        // 删除文件后级联清理
        std::fs::remove_file(vault.join("cooking.md")).unwrap();
        let (_, third) = sync_root_sync(&db_dir, vault.to_str().unwrap()).expect("third sync");
        assert_eq!(third.total_notes, 1);
        assert_eq!(third.removed, 1);

        let _ = std::fs::remove_dir_all(&base);
    }
}
