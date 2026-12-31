// Prevents an additional console window on Windows, including debug builds.
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
use std::time::Duration;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager, State};

use webdav::{S3SyncManager, TauriWebDavEventSink, WebDavSyncManager};

mod agent;
mod ai;
mod commands;
mod converter;
mod export_image;
mod file_associations;
mod file_version;
mod git_panel;
mod image;
mod imaging;
mod knowledge;
mod knowledge_db;
mod local_history;
mod mcp;
mod pdf;
mod recovery;
mod recycle;
mod text_encoding;
pub mod webdav;

/// 退出闸门：macOS 的 `ExitRequested`（⌘Q、Dock 菜单退出、系统终止）默认由
/// 前端未保存守卫接管；只有前端确认后调用 `exit_application` 才放行。
///
/// 前端崩溃、尚未挂载监听器或卡在确认框时不能把用户永久困在应用里：
/// - 前端未就绪时直接放行（此时还没有未保存文档可丢）；
/// - 短时间内的第二次 ⌘Q 强制退出（已取消的旧窗口会被 `reset_exit_request` 清掉）；
/// - 发出请求后前端没有及时确认收到，超时后强制退出。
#[derive(Default)]
struct ExitState {
    allow_exit: AtomicBool,
    frontend_ready: AtomicBool,
    request_seq: AtomicU64,
    acknowledged_seq: AtomicU64,
    last_request_ms: AtomicU64,
}

/// 两次 ⌘Q 的间隔不超过该值时视为强制退出。
#[cfg(any(target_os = "macos", test))]
const EXIT_FORCE_WINDOW_MS: u64 = 2_000;
/// 前端在收到退出请求后必须在该时间内确认收到，否则认为界面已不可响应。
#[cfg(target_os = "macos")]
const EXIT_UNRESPONSIVE_TIMEOUT: Duration = Duration::from_secs(2);

impl ExitState {
    #[cfg(any(target_os = "macos", test))]
    fn should_bypass_guard(&self, now_ms: u64) -> bool {
        if self.allow_exit.load(Ordering::SeqCst) || !self.frontend_ready.load(Ordering::SeqCst) {
            return true;
        }
        let last = self.last_request_ms.load(Ordering::SeqCst);
        last != 0 && now_ms.saturating_sub(last) <= EXIT_FORCE_WINDOW_MS
    }

    #[cfg(any(target_os = "macos", test))]
    fn begin_guarded_request(&self, now_ms: u64) -> u64 {
        let seq = self.request_seq.fetch_add(1, Ordering::SeqCst) + 1;
        self.last_request_ms.store(now_ms, Ordering::SeqCst);
        seq
    }

    fn acknowledge(&self, request_seq: u64) {
        if self.request_seq.load(Ordering::SeqCst) == request_seq {
            self.acknowledged_seq.store(request_seq, Ordering::SeqCst);
        }
    }

    fn reset_guard_window(&self) {
        let seq = self.request_seq.fetch_add(1, Ordering::SeqCst) + 1;
        self.acknowledged_seq.store(seq, Ordering::SeqCst);
        self.last_request_ms.store(0, Ordering::SeqCst);
    }

    #[cfg(any(target_os = "macos", test))]
    fn is_unacknowledged(&self, request_seq: u64) -> bool {
        self.request_seq.load(Ordering::SeqCst) == request_seq
            && self.acknowledged_seq.load(Ordering::SeqCst) != request_seq
            && !self.allow_exit.load(Ordering::SeqCst)
    }
}

#[cfg(target_os = "macos")]
fn unix_time_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

static EXTRA_WINDOW_SEQ: AtomicU64 = AtomicU64::new(1);

#[tauri::command]
fn open_new_window(app: tauri::AppHandle, file_path: Option<String>) -> Result<String, String> {
    let seq = EXTRA_WINDOW_SEQ.fetch_add(1, Ordering::SeqCst);
    let label = format!("zeditor-win-{seq}");
    let url = match file_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(path) => {
            let encoded = urlencoding::encode(path);
            tauri::WebviewUrl::App(PathBuf::from(format!("index.html?openFile={encoded}")))
        }
        None => tauri::WebviewUrl::App(PathBuf::from("index.html")),
    };
    let builder = tauri::WebviewWindowBuilder::new(&app, &label, url)
        .title("Zeditor")
        .inner_size(1200.0, 800.0)
        .min_inner_size(800.0, 600.0)
        .resizable(true)
        .background_color(tauri::webview::Color(33, 36, 43, 255));
    // 与主窗口的 tauri.macos.conf.json 保持一致：macOS 使用原生 Overlay 标题栏，
    // 红绿灯由系统绘制（macos.css 在 macOS 上隐藏了自绘窗口按钮）。
    // decorations(false) 只适用于 Windows / Linux 的无边框窗口。
    #[cfg(target_os = "macos")]
    let builder = builder
        .decorations(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 18.0))
        .accept_first_mouse(true);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    builder
        .center()
        .build()
        .map_err(|err| format!("创建新窗口失败：{err}"))?;
    Ok(label)
}

#[tauri::command]
fn exit_application(app: tauri::AppHandle, exit_state: State<'_, ExitState>) {
    exit_state.allow_exit.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
fn mark_frontend_ready(exit_state: State<'_, ExitState>) {
    exit_state.frontend_ready.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn acknowledge_exit_request(request_seq: u64, exit_state: State<'_, ExitState>) {
    exit_state.acknowledge(request_seq);
}

#[tauri::command]
fn reset_exit_request(exit_state: State<'_, ExitState>) {
    exit_state.reset_guard_window();
}

#[derive(Default)]
struct PendingOpenFiles(Mutex<Vec<String>>);

impl PendingOpenFiles {
    fn enqueue_open_files(&self, paths: Vec<String>) {
        let mut pending = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for path in paths {
            if !pending.contains(&path) {
                pending.push(path);
            }
        }
    }

    fn take(&self) -> Vec<String> {
        let mut pending = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        std::mem::take(&mut *pending)
    }
}

/// 可被「打开方式」/命令行参数直接打开的文本、Markdown 与代码文件扩展名。
/// 与前端 `src/utils/documentFormats.ts` 的 DIRECTLY_EDITABLE_EXTENSIONS 保持一致；
/// 修改其中一处时请同步另一处，避免双击关联文件被静默丢弃。
const OPENABLE_TEXT_EXTENSIONS: &[&str] = &[
    "md",
    "markdown",
    "mdx",
    "canvas",
    "txt",
    "text",
    "json",
    "jsonl",
    "jsonc",
    "xml",
    "xsl",
    "xsd",
    "yaml",
    "yml",
    "toml",
    "csv",
    "tsv",
    "log",
    "diff",
    "patch",
    "ini",
    "cfg",
    "conf",
    "properties",
    "env",
    "html",
    "htm",
    "xhtml",
    "c",
    "cc",
    "cpp",
    "cxx",
    "h",
    "hpp",
    "m",
    "mm",
    "cs",
    "dart",
    "ex",
    "exs",
    "fs",
    "fsx",
    "go",
    "groovy",
    "java",
    "js",
    "cjs",
    "mjs",
    "jsx",
    "jl",
    "kt",
    "kts",
    "lua",
    "php",
    "pl",
    "pm",
    "py",
    "r",
    "rb",
    "rs",
    "scala",
    "swift",
    "ts",
    "cts",
    "mts",
    "tsx",
    "vb",
    "vue",
    "svelte",
    "css",
    "scss",
    "sass",
    "less",
    "sh",
    "bash",
    "zsh",
    "fish",
    "bat",
    "cmd",
    "ps1",
    "sql",
];

/// 判断某个路径是否可作为文本 / Markdown / 代码文件直接打开。
/// 除扩展名外，也接受无扩展名但语义明确的常见文件（Dockerfile、Makefile 等）。
fn is_openable_document_path(path: &Path) -> bool {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.to_ascii_lowercase())
        .unwrap_or_default();
    if matches!(
        file_name.as_str(),
        "dockerfile" | "makefile" | "readme" | "license" | ".gitignore" | ".gitattributes"
    ) || file_name.starts_with(".env")
    {
        return true;
    }
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .is_some_and(|extension| OPENABLE_TEXT_EXTENSIONS.contains(&extension.as_str()))
}

fn openable_document_paths<I, S>(args: I, cwd: &Path) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    args.into_iter()
        .filter_map(|argument| {
            let argument = PathBuf::from(argument.as_ref());
            let path = if argument.is_absolute() {
                argument
            } else {
                cwd.join(argument)
            };
            is_openable_document_path(&path).then(|| path.to_string_lossy().into_owned())
        })
        .collect()
}

fn initial_open_files() -> Vec<String> {
    let cwd = std::env::current_dir().unwrap_or_default();
    openable_document_paths(std::env::args_os().skip(1), &cwd)
}

#[tauri::command]
fn take_pending_open_files(state: State<'_, PendingOpenFiles>) -> Vec<String> {
    let paths = state.take();
    for path in &paths {
        commands::authorize_os_opened_file(path);
    }
    paths
}

// Prevent Tauri commands from panicking across the FFI boundary.
// Replace any remaining unwrap/expect in hot paths with proper error propagation.
// clippy::unwrap_used is not enabled globally; this is a targeted hardening.

// 启动耗时写入系统临时目录下的 zeditor_crash.log（与 panic 日志同一通道）。
// GUI 子系统下 stderr 不可见，落盘是唯一的诊断出口；每次启动仅写一行。
fn log_startup(message: &str) {
    use std::io::Write;
    let line = format!(
        "[startup] {} {}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
        message
    );
    eprint!("{line}");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("zeditor_crash.log"))
    {
        let _ = file.write_all(line.as_bytes());
    }
}

fn main() {
    let boot_start = std::time::Instant::now();
    // 使用 args_os：args() 在遇到非 UTF-8 参数（如路径含非法字节的
    // 文件拖入）时会直接 panic；与上方 initial_open_files 保持一致。
    let args: Vec<String> = std::env::args_os()
        .map(|value| value.to_string_lossy().into_owned())
        .collect();
    if args
        .get(1)
        .is_some_and(|value| value == "--agent-permission-hook")
    {
        let result: Result<(), String> = args
            .get(2)
            .ok_or_else(|| "missing permission bridge directory".to_string())
            .map(PathBuf::from)
            .and_then(|path| agent::run_permission_hook(&path));
        if let Err(error) = result {
            eprintln!("Zeditor permission bridge failed: {error}");
            // 权限审批钩子异常时必须 fail-closed：输出显式拒绝并以非零码退出。
            println!(
                "{}",
                serde_json::json!({
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": format!("Zeditor permission bridge failed: {error}"),
                    }
                })
            );
            std::process::exit(2);
        }
        return;
    }
    // Install a global panic hook that writes to stderr instead of
    // crashing the process immediately — the Tauri runtime handles the
    // error gracefully and the window stays open.
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let full = format!("[ZEDITOR PANIC] {location}: {msg}");
        eprintln!("{}", full);
        // 同时写入文件，方便 Windows GUI 模式下诊断。
        // 超过 1 MiB 时轮转重建，避免长期使用无限膨胀。
        let log_path = std::env::temp_dir().join("zeditor_crash.log");
        use std::io::Write;
        let needs_rotation = std::fs::metadata(&log_path)
            .map(|meta| meta.len() > 1024 * 1024)
            .unwrap_or(false);
        if needs_rotation {
            let _ = std::fs::remove_file(&log_path);
        }
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
        {
            let _ = writeln!(f, "[PANIC] {}", full);
        }
    }));

    let pending_open_files = PendingOpenFiles(Mutex::new(initial_open_files()));

    let app = tauri::Builder::default()
        // This must be the first plugin: later launches deliver their argv to
        // the existing process instead of opening a second editor window.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths = openable_document_paths(args.into_iter().skip(1), Path::new(&cwd));
            if !paths.is_empty() {
                app.state::<PendingOpenFiles>()
                    .enqueue_open_files(paths.clone());
                let _ = app.emit("open-files", paths);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            exit_application,
            open_new_window,
            mark_frontend_ready,
            acknowledge_exit_request,
            reset_exit_request,
            take_pending_open_files,
            commands::get_settings,
            commands::save_settings,
            recovery::list_recovery_snapshots,
            recovery::save_recovery_snapshot,
            recovery::delete_recovery_snapshot,
            commands::get_local_font_families,
            commands::upload_image,
            commands::upload_image_bytes,
            commands::export_pdf,
            commands::export_html,
            commands::export_word,
            commands::get_file_content,
            commands::read_text_document,
            commands::get_file_version,
            commands::decode_text_document,
            commands::save_file_bytes,
            commands::get_text_attachment_content,
            converter::convert_document,
            converter::get_converter_module_status,
            converter::check_converter_module_update,
            converter::install_converter_module,
            converter::cancel_converter_install,
            converter::import_converter_module,
            converter::uninstall_converter_module,
            commands::save_file_content,
            commands::save_file_content_checked,
            local_history::local_history_record,
            local_history::local_history_list,
            local_history::local_history_read,
            local_history::local_history_delete,
            local_history::local_history_migrate,
            commands::read_file_base64,
            commands::reveal_in_file_manager,
            commands::read_clipboard_text,
            commands::resolve_wiki_link,
            commands::find_wiki_backlinks,
            commands::update_wiki_references,
            commands::link_preview,
            commands::get_recent_files,
            commands::update_recent_file,
            commands::remove_recent_file,
            commands::read_folder,
            commands::read_folder_readonly,
            knowledge::scan_knowledge_folder,
            knowledge_db::knowledge_db_sync,
            knowledge_db::knowledge_db_rag,
            knowledge_db::knowledge_db_search,
            knowledge_db::knowledge_db_stats,
            git_panel::git_panel_status,
            git_panel::git_panel_diff,
            git_panel::git_panel_commit,
            git_panel::git_panel_pull,
            git_panel::git_panel_push,
            commands::create_file,
            commands::create_file_exclusive,
            commands::create_directory,
            commands::delete_fs_item,
            commands::list_recycled_items,
            commands::restore_recycled_item,
            export_image::read_export_image,
            commands::rename_fs_item,
            commands::copy_fs_item,
            commands::import_media_asset,
            commands::resolve_media_sources,
            commands::check_link_targets,
            commands::import_image_asset,
            commands::import_image_bytes,
            commands::list_image_assets,
            commands::delete_image_asset,
            commands::optimize_image_asset,
            commands::get_recent_folders,
            commands::update_recent_folder,
            commands::remove_recent_folder,
            commands::clear_recent_folders,
            commands::is_directory,
            commands::workspace_search,
            commands::web_search,
            commands::fetch_remote_image,
            file_associations::get_file_association_settings,
            file_associations::set_file_association_group_enabled,
            commands::check_for_updates,
            commands::download_and_install_update,
            commands::finalize_update_install,
            webdav::webdav_test_connection,
            webdav::webdav_enqueue_backup,
            webdav::webdav_retry_pending,
            webdav::webdav_list_documents,
            webdav::webdav_list_versions,
            webdav::webdav_download_version,
            webdav::webdav_restore_version,
            webdav::s3_test_connection,
            webdav::s3_enqueue_backup,
            webdav::s3_retry_pending,
            webdav::s3_list_documents,
            webdav::s3_list_versions,
            webdav::s3_download_version,
            webdav::s3_restore_version,
            ai::ai_request,
            ai::ai_streaming,
            ai::ai_chat_streaming,
            ai::cancel_ai_chat,
            ai::fetch_ai_models,
            ai::read_ai_env_key,
            ai::genies::list_custom_genies,
            ai::genies::open_genies_folder,
            agent::agent_detect_backends,
            agent::agent_probe_backend,
            agent::agent_list_models,
            agent::agent_list_sessions,
            agent::agent_get_session_events,
            agent::agent_start_turn,
            agent::agent_respond_approval,
            agent::agent_set_approval_mode,
            agent::agent_cancel_turn,
            agent::agent_get_changes,
            agent::agent_apply_changes,
            agent::agent_discard_session,
            mcp::mcp_bridge_status,
            mcp::mcp_bridge_set_enabled,
            mcp::mcp_bridge_respond,
            mcp::clients::mcp_install_client_config,
            mcp::clients::mcp_client_config_status,
            mcp::clients::mcp_probe_server,
            pdf::converter::export_pdf_direct,
        ])
        .manage(pending_open_files)
        .manage(ExitState::default())
        // Instant 为 Copy；move 闭包直接携带启动时刻以满足 'static 约束。
        .setup(move |_app| {
            let agent_storage = _app.path().app_data_dir()?.join("agent-runtime");
            _app.manage(agent::AgentSupervisor::new(agent_storage));
            let kb_db_dir = _app.path().app_data_dir()?.join("knowledge-db");
            _app.manage(knowledge_db::KnowledgeDbManager::new(kb_db_dir));
            _app.manage(converter::ConverterManager::default());
            commands::init_app_handle(_app.handle().clone());

            // 桥接层读取持久化设置中的后端启用/停用状态。
            if let Ok(config_dir) = _app.path().app_config_dir() {
                agent::bridge::init_settings_path(config_dir.join("settings.json"));
            }

            let webdav_queue_path = _app.path().app_data_dir()?.join("webdav-pending.json");
            _app.manage(WebDavSyncManager::new(
                webdav_queue_path,
                Arc::new(TauriWebDavEventSink(_app.handle().clone())),
            ));
            let s3_queue_path = _app.path().app_data_dir()?.join("s3-pending.json");
            _app.manage(S3SyncManager::new(
                s3_queue_path,
                Arc::new(TauriWebDavEventSink(_app.handle().clone())),
            ));

            // MCP 桥接：设置 → 集成中「启用 + 自动运行」时随应用启动。
            // 仅监听 127.0.0.1 并持有随机令牌，AI 助手经 zeditor_mcp_server
            // 二进制（stdio→WebSocket）接入，工具调用由前端执行器处理。
            let mcp_bridge = mcp::McpBridge::new(_app.handle().clone());
            let mcp_settings = commands::load_settings_for_startup(_app.handle()).mcp;
            _app.manage(mcp_bridge);
            // 启动清场：先删除上次异常退出可能残留的桥接文件，避免 sidecar 读到指向
            // 已关闭端口的陈旧文件（表现为 ECONNREFUSED 10061）。
            mcp::McpBridge::cleanup_bridge_files();
            if mcp_settings.enabled && mcp_settings.auto_start {
                let handle = _app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let bridge = handle.state::<mcp::McpBridge>();
                    if let Err(error) = bridge.start().await {
                        log_startup(&format!("mcp bridge start failed: {error}"));
                    }
                });
            }
            log_startup(&format!(
                "native setup finished in {} ms",
                boot_start.elapsed().as_millis()
            ));
            // 立即显示窗口：背景色与主题初始色一致，WebView 随后加载的
            // 是内联样式的品牌启动页，因此用户在双击图标约 1 秒内看到的
            // 就是「已打开」的窗口，而不是长时间空白或延迟出现。
            if let Some(window) = _app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| match event {
        // Static pools are not dropped automatically at process exit. Release
        // the owned PDF browser before leaving, including on Windows.
        // 正常退出时清理桥接文件，避免陈旧文件残留导致下一次连接被拒。
        tauri::RunEvent::Exit => {
            mcp::McpBridge::cleanup_bridge_files();
            pdf::browser_pool::shutdown_browser();
        }
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }),
            ..
        } => {
            for path in &paths {
                commands::authorize_os_opened_file(&path.to_string_lossy());
            }
        }
        // macOS 从 Finder 双击 .md 走 Apple Event，启动参数里没有路径。
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            let paths: Vec<PathBuf> = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect();
            let documents = openable_document_paths(&paths, Path::new(""));
            if documents.is_empty() {
                return;
            }
            app_handle
                .state::<PendingOpenFiles>()
                .enqueue_open_files(documents.clone());
            let _ = app_handle.emit("open-files", documents);
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        // macOS 关闭窗口只隐藏应用；⌘Q / Dock 退出先交给前端未保存守卫。
        tauri::RunEvent::ExitRequested { api, .. } => {
            #[cfg(target_os = "macos")]
            {
                let state = app_handle.state::<ExitState>();
                let now_ms = unix_time_millis();
                if !state.should_bypass_guard(now_ms)
                    && app_handle.get_webview_window("main").is_some()
                {
                    api.prevent_exit();
                    let request_seq = state.begin_guarded_request(now_ms);
                    let _ = app_handle.emit("zeditor-quit-requested", request_seq);

                    // 前端卡死 / WebView 崩溃时，emit 没有监听器确认；超时强制退出，
                    // 避免 macOS 因 prevent_exit 再也无法结束进程。
                    let handle = app_handle.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(EXIT_UNRESPONSIVE_TIMEOUT).await;
                        let state = handle.state::<ExitState>();
                        if state.is_unacknowledged(request_seq) {
                            state.allow_exit.store(true, Ordering::SeqCst);
                            handle.exit(0);
                        }
                    });
                } else if !state.allow_exit.load(Ordering::SeqCst)
                    && state.frontend_ready.load(Ordering::SeqCst)
                {
                    // 短时间内的第二次 ⌘Q：绕过前端确认框强制退出。
                    state.allow_exit.store(true, Ordering::SeqCst);
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (api, app_handle);
            }
        }
        // 点按 Dock 图标（窗口已隐藏）时恢复窗口。
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } => {
            let hidden_window = app_handle
                .get_webview_window("main")
                .filter(|_| !has_visible_windows);
            if let Some(window) = hidden_window {
                let _ = window.show();
                let _ = window.set_focus();
                let _ = app_handle.emit("zeditor-window-reopened", ());
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::openable_document_paths;
    use std::path::Path;
    use std::sync::atomic::Ordering;

    #[test]
    fn resolves_supported_launch_arguments_against_the_launch_directory() {
        // 用运行时路径拼出期望值，测试在 Windows 与 Unix 上都能通过。
        let launch_dir = Path::new("documents");
        let joined = |name: &str| launch_dir.join(name).to_string_lossy().to_string();
        let paths = openable_document_paths(
            [
                "notes.md",
                "chapter.MARKDOWN",
                "draft.txt",
                "image.png",
                "--flag",
            ],
            launch_dir,
        );

        assert_eq!(
            paths,
            vec![
                joined("notes.md"),
                joined("chapter.MARKDOWN"),
                joined("draft.txt"),
            ]
        );
    }

    #[test]
    fn accepts_text_markdown_and_code_files_but_rejects_other_types() {
        let root = Path::new("workspace");
        let joined = |name: &str| root.join(name).to_string_lossy().to_string();
        let paths = openable_document_paths(
            [
                "main.rs",
                "app.ts",
                "index.jsx",
                "styles.css",
                "data.json",
                "notes.md",
                "readme.txt",
                "Dockerfile",
                "Makefile",
                "photo.jpg",
                "archive.zip",
            ],
            root,
        );

        assert_eq!(
            paths,
            vec![
                joined("main.rs"),
                joined("app.ts"),
                joined("index.jsx"),
                joined("styles.css"),
                joined("data.json"),
                joined("notes.md"),
                joined("readme.txt"),
                joined("Dockerfile"),
                joined("Makefile"),
            ]
        );
    }

    #[test]
    fn exit_guard_bypasses_when_frontend_is_not_ready_or_second_quit_is_recent() {
        let state = super::ExitState::default();
        // 前端尚未挂载退出监听：直接放行，不拦死进程。
        assert!(state.should_bypass_guard(1_000));

        state.frontend_ready.store(true, Ordering::SeqCst);
        assert!(!state.should_bypass_guard(1_000));

        let first = state.begin_guarded_request(1_000);
        assert!(state.is_unacknowledged(first));
        // 2 秒内的第二次 ⌘Q 是强制退出兜底。
        assert!(state.should_bypass_guard(2_000));
        // 超时窗口之外的按键视为一次新的普通退出请求。
        assert!(!state.should_bypass_guard(3_001));

        state.acknowledge(first);
        assert!(!state.is_unacknowledged(first));

        // 用户取消确认框后清除退出窗口，下一次 ⌘Q 不应被当作强制退出。
        state.reset_guard_window();
        assert!(!state.should_bypass_guard(2_100));
        let second = state.begin_guarded_request(4_000);
        assert_ne!(first, second);
        assert!(state.is_unacknowledged(second));
    }

    #[test]
    fn exit_guard_acknowledgement_must_match_the_requests_sequence() {
        let state = super::ExitState::default();
        state.frontend_ready.store(true, Ordering::SeqCst);
        let seq = state.begin_guarded_request(5_000);
        state.acknowledge(seq + 1);
        assert!(state.is_unacknowledged(seq));
        state.acknowledge(seq);
        assert!(!state.is_unacknowledged(seq));
    }
}
