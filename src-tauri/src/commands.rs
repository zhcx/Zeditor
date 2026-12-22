use crate::image::{self, CloudinaryConfig, ImageService, LocalImageConfig, PicGoConfig, S3Config};
use base64::{engine::general_purpose, Engine as _};
use font_kit::source::SystemSource;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_fs::FsExt;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[tauri::command]
pub fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("文件不存在：{}", target.display()));
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", target.display()))
            .spawn()
            .map_err(|error| format!("无法在文件夹中显示文件：{error}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|error| format!("无法在 Finder 中显示文件：{error}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = target.parent().unwrap_or(&target);
        std::process::Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|error| format!("无法打开文件夹：{error}"))?;
    }
    Ok(())
}

/// 读取系统剪贴板文本。
///
/// macOS 的 WKWebView 常常不授予 `navigator.clipboard.readText()` 权限，右键菜单
/// 的「粘贴」会因此拿不到内容。这里调用各平台自带的命令行工具，作为前端剪贴板
/// 降级链的最后一环（Chromium/WebKit Clipboard API → execCommand → 本命令）。
#[tauri::command]
pub async fn read_clipboard_text() -> Result<String, String> {
    // 子进程调用可能耗时（PowerShell 启动/工具无响应），不能阻塞 Tauri 主线程。
    tokio::task::spawn_blocking(read_clipboard_text_blocking)
        .await
        .map_err(|error| format!("读取剪贴板任务异常：{error}"))?
}

fn read_clipboard_text_blocking() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("pbpaste")
            .arg("-Prefer")
            .arg("txt")
            .output()
            .map_err(|error| format!("无法读取剪贴板：{error}"))?;
        if !output.status.success() {
            return Err("无法读取剪贴板：pbpaste 执行失败".into());
        }
        return String::from_utf8(output.stdout)
            .map_err(|error| format!("剪贴板内容不是有效文本：{error}"));
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let output = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| format!("无法读取剪贴板：{error}"))?;
        if !output.status.success() {
            return Err("无法读取剪贴板：Get-Clipboard 执行失败".into());
        }
        let text = String::from_utf8_lossy(&output.stdout);
        // 仅剥离 PowerShell 输出自带的单次末尾换行，保留剪贴板原本尾部的空行。
        let trimmed = text
            .strip_suffix("\r\n")
            .or_else(|| text.strip_suffix('\n'))
            .unwrap_or(&text);
        return Ok(trimmed.to_string());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // Wayland 优先 wl-paste，X11 退到 xclip / xsel。
        let candidates: [(&str, &[&str]); 3] = [
            ("wl-paste", &["--no-newline"]),
            ("xclip", &["-selection", "clipboard", "-o"]),
            ("xsel", &["--clipboard", "--output"]),
        ];
        let mut last_error =
            String::from("系统中未找到可用的剪贴板工具（wl-paste / xclip / xsel）");
        for (program, args) in candidates {
            match std::process::Command::new(program).args(args).output() {
                Ok(output) if output.status.success() => {
                    return Ok(String::from_utf8_lossy(&output.stdout).to_string());
                }
                Ok(_) => last_error = format!("{program} 执行失败"),
                Err(error) => last_error = format!("{program} 不可用：{error}"),
            }
        }
        return Err(format!("无法读取剪贴板：{last_error}"));
    }
    #[allow(unreachable_code)]
    {
        Err("当前平台不支持读取剪贴板".into())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub download_url: String,
    pub asset_download_url: String,
    pub asset_name: String,
    pub asset_size: u64,
    #[serde(default)]
    pub asset_digest: Option<String>,
    pub auto_install_supported: bool,
    pub release_notes: String,
    pub published_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFile {
    pub path: String,
    pub title: String,
    pub last_opened: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub children: Option<Vec<FileNode>>,
}

fn default_history_retention_days() -> u32 {
    30
}

fn default_explorer_auto_refresh() -> bool {
    true
}

fn default_refresh_interval_seconds() -> u32 {
    5
}

/// 资源管理器设置。前端 `Settings.explorer` 的持久化载体：此前 Rust 端
/// 没有对应字段，保存时被静默丢弃，导致桌面端重启后自动刷新等设置回退默认。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExplorerSettings {
    #[serde(default = "default_history_retention_days")]
    pub history_retention_days: u32,
    #[serde(default = "default_explorer_auto_refresh")]
    pub auto_refresh: bool,
    #[serde(default = "default_refresh_interval_seconds")]
    pub refresh_interval_seconds: u32,
}

impl Default for ExplorerSettings {
    fn default() -> Self {
        Self {
            history_retention_days: default_history_retention_days(),
            auto_refresh: default_explorer_auto_refresh(),
            refresh_interval_seconds: default_refresh_interval_seconds(),
        }
    }
}

/// MCP 集成设置（设置 → 集成）：桥接总开关、随应用启动、自动批准 AI 修改。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct McpSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub auto_approve: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowSettings {
    #[serde(default = "default_true")]
    pub render_in_preview: bool,
    #[serde(default = "default_true")]
    pub preserve_format: bool,
}

impl Default for WorkflowSettings {
    fn default() -> Self {
        Self {
            render_in_preview: true,
            preserve_format: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub appearance: AppearanceSettings,
    pub editor: EditorSettings,
    pub image_hosting: ImageHostingSettings,
    pub export: ExportSettings,
    pub ai: AISettings,
    #[serde(default)]
    pub agent: AgentSettings,
    #[serde(default)]
    pub web_search: WebSearchSettings,
    #[serde(default)]
    pub webdav: WebDavSettings,
    #[serde(default)]
    pub s3: S3Settings,
    #[serde(default)]
    pub explorer: ExplorerSettings,
    #[serde(default)]
    pub mcp: McpSettings,
    #[serde(default)]
    pub workflow: WorkflowSettings,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AgentBackendConfig {
    #[serde(default)]
    pub executable_path: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub profile: String,
    #[serde(default)]
    pub reasoning_effort: String,
    /// 启用/停用该后端：缺省视为启用；停用后不参与 Agent 面板选择与本地桥接。
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSettings {
    pub enabled: bool,
    pub backend: String,
    pub backends: std::collections::HashMap<String, AgentBackendConfig>,
}

impl Default for AgentSettings {
    fn default() -> Self {
        let backends = ["claude_code", "codex", "opencode"]
            .into_iter()
            .map(|id| (id.to_string(), AgentBackendConfig::default()))
            .collect();
        Self {
            enabled: false,
            backend: "claude_code".into(),
            backends,
        }
    }
}

fn default_ui_font_family() -> String {
    "Microsoft YaHei".into()
}

/// Returns the font families registered with the operating system.
/// Desktop WebViews do not consistently expose `window.queryLocalFonts()`.
#[tauri::command]
pub fn get_local_font_families() -> Result<Vec<String>, String> {
    let source = SystemSource::new();
    let mut families = source
        .all_families()
        .map_err(|error| format!("Unable to read system fonts: {error}"))?;

    families.retain(|family| !family.trim().is_empty());
    families.sort_by_cached_key(|family| family.to_lowercase());
    families.dedup_by(|left, right| left.eq_ignore_ascii_case(right));
    Ok(families)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppearanceSettings {
    pub theme: String,
    /// None means the frontend should choose from the operating-system locale.
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default = "default_ui_font_family")]
    pub ui_font_family: String,
    #[serde(default = "default_ui_font_size")]
    pub ui_font_size: u32,
    #[serde(default = "default_letter_spacing")]
    pub letter_spacing: f32,
    pub font_family: String,
    pub font_size: u32,
    pub line_height: f32,
    /// 主题设置面板写入的按主题 token 覆盖：theme id → token 名（不带 --）→ 值。
    /// None 表示无覆盖。可选字段，向后兼容缺少该字段的旧 settings.json。
    #[serde(default)]
    pub theme_overrides:
        Option<std::collections::HashMap<String, std::collections::HashMap<String, String>>>,
}

fn default_ui_font_size() -> u32 {
    13
}
fn default_letter_spacing() -> f32 {
    0.6
}

fn default_favorite_emojis() -> Vec<String> {
    ["😀", "👍", "❤️", "🎉", "✅", "⚠️", "💡", "🚀"]
        .iter()
        .map(|value| (*value).into())
        .collect()
}

fn default_smart_pairs() -> bool {
    true
}

fn default_check_local_links() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorSettings {
    pub auto_save_interval: u32,
    pub spell_check: bool,
    pub auto_complete: bool,
    #[serde(default = "default_smart_pairs")]
    pub smart_pairs: bool,
    #[serde(default = "default_favorite_emojis")]
    pub favorite_emojis: Vec<String>,
    #[serde(default)]
    pub input_engine: EditorInputEngine,
    #[serde(default)]
    pub pin_toolbar: bool,
    /// 链接检查开关：Markdown 检查时验证本地链接与图片是否存在（默认开启）。
    #[serde(default = "default_check_local_links")]
    pub check_local_links: bool,
    #[serde(default = "default_true")]
    pub inline_popups: bool,
    /// 用户选择的编辑方式："split" 或 "wysiwyg"；缺省表示尚未选择（首次启动会引导选择）。
    #[serde(default)]
    pub mode: Option<String>,
    /// 限制行宽：文档按各自编辑框的比例居中。
    #[serde(default = "default_true")]
    pub readable_line_length: bool,
    /// 文档宽度占编辑框的百分比（40–100）；前端将旧像素值迁移为默认比例。
    #[serde(default = "default_line_width")]
    pub line_width: u32,
    /// 折叠标题。
    #[serde(default = "default_true")]
    pub fold_headings: bool,
    /// 折叠缩进。
    #[serde(default = "default_true")]
    pub fold_indentation: bool,
    /// 缩进参考线。
    #[serde(default = "default_true")]
    pub indent_guides: bool,
    /// 状态栏视图状态按钮。
    #[serde(default = "default_true")]
    pub show_view_state_button: bool,
    /// 自动编号标题。
    #[serde(default)]
    pub auto_number_headings: bool,
    /// 悬停链接预览。
    #[serde(default = "default_true")]
    pub link_preview: bool,
    /// 打字机居中模式。
    #[serde(default)]
    pub typewriter: bool,
    /// 顶部阅读进度条。
    #[serde(default)]
    pub reading_progress: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EditorInputEngine {
    #[default]
    EditContext,
    Textarea,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageHostingSettings {
    pub active_service: String,
    pub cloudinary: CloudinaryConfig,
    pub picgo: PicGoConfig,
    pub s3: S3Config,
    pub local: LocalImageConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportSettings {
    pub pdf_margin: f32,
    pub html_template: String,
    #[serde(default)]
    pub use_current_theme: bool,
}

fn default_true() -> bool {
    true
}

fn default_line_width() -> u32 {
    80
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AISettings {
    pub enabled: bool,
    pub provider: String,
    pub api_key: String,
    pub api_endpoint: String,
    pub model: String,
    pub temperature: f32,
    pub auto_suggest: bool,
    /// 用户是否显式设置过自动伴写；用于前端迁移「Agent 模式默认开启伴写」。
    #[serde(default)]
    pub auto_suggest_user_set: bool,
    pub suggest_delay: u32,
    pub writing_style: String,
    pub custom_style_prompt: String,
    pub provider_api_keys: String,
    #[serde(default)]
    pub provider_profiles: String,
    #[serde(default = "default_true")]
    pub proofread_with_ai: bool,
    /// 校对引擎：true 时强制走本机 AI Agent（单次调用整篇），不走 AI 助手 API。
    #[serde(default)]
    pub proofread_use_agent: bool,
    /// 伴写引擎：true 时强制走本机 AI Agent，不走 AI 助手 API。
    #[serde(default)]
    pub companion_use_agent: bool,
    /// 本地 Agent 后备总开关：AI 助手未配置时是否自动改用本机 AI Agent；
    /// 关闭后 AI 未配置直接报错，不再调用本机 CLI。
    #[serde(default = "default_true")]
    pub agent_fallback_enabled: bool,
    /// 本次请求的项目写作上下文；不写入持久设置。
    #[serde(default, skip_serializing)]
    pub project_context: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSearchSettings {
    pub enabled: bool,
    pub provider: String,
    pub tavily_api_key: String,
    pub tavily_search_depth: String,
    pub tavily_include_answer: bool,
    pub tavily_max_results: u32,
    pub searxng_url: String,
    pub searxng_api_key: String,
    pub searxng_language: String,
    pub searxng_categories: String,
    pub searxng_safesearch: u8,
    pub searxng_time_range: String,
    pub searxng_max_results: u32,
}

impl Default for WebSearchSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: "tavily".into(),
            tavily_api_key: String::new(),
            tavily_search_depth: "basic".into(),
            tavily_include_answer: true,
            tavily_max_results: 5,
            searxng_url: "http://localhost:8080".into(),
            searxng_api_key: String::new(),
            searxng_language: "auto".into(),
            searxng_categories: "general".into(),
            searxng_safesearch: 1,
            searxng_time_range: String::new(),
            searxng_max_results: 5,
        }
    }
}

pub use crate::webdav::{S3Settings, WebDavSettings};

impl Default for Settings {
    fn default() -> Self {
        Settings {
            appearance: AppearanceSettings {
                theme: "dark".into(),
                language: None,
                ui_font_family: default_ui_font_family(),
                ui_font_size: default_ui_font_size(),
                letter_spacing: default_letter_spacing(),
                font_family: "Microsoft YaHei".into(),
                font_size: 14,
                line_height: 1.6,
                theme_overrides: None,
            },
            editor: EditorSettings {
                auto_save_interval: 30000,
                spell_check: false,
                auto_complete: true,
                smart_pairs: true,
                favorite_emojis: default_favorite_emojis(),
                input_engine: EditorInputEngine::default(),
                pin_toolbar: false,
                check_local_links: default_check_local_links(),
                inline_popups: true,
                mode: None,
                readable_line_length: true,
                line_width: default_line_width(),
                fold_headings: true,
                fold_indentation: true,
                indent_guides: true,
                show_view_state_button: true,
                auto_number_headings: false,
                link_preview: true,
                typewriter: false,
                reading_progress: false,
            },
            image_hosting: ImageHostingSettings {
                active_service: "local".into(),
                cloudinary: CloudinaryConfig {
                    cloud_name: String::new(),
                    api_key: String::new(),
                    api_secret: String::new(),
                    upload_folder: Some(String::new()),
                },
                picgo: PicGoConfig {
                    server_url: "http://127.0.0.1:36677".into(),
                    use_cli: false,
                    cli_path: None,
                },
                s3: S3Config {
                    provider: "aliyun-oss".into(),
                    endpoint: String::new(),
                    bucket: String::new(),
                    region: String::new(),
                    access_key: String::new(),
                    secret_key: String::new(),
                    custom_path: None,
                    use_ssl: true,
                },
                local: LocalImageConfig {
                    save_directory: "./assets/images".into(),
                    naming_rule: "timestamp".into(),
                },
            },
            export: ExportSettings {
                pdf_margin: 20.0,
                html_template: "default".into(),
                use_current_theme: false,
            },
            ai: AISettings {
                enabled: false,
                provider: "openai".into(),
                api_key: String::new(),
                api_endpoint: "https://api.openai.com/v1".into(),
                model: "gpt-4o-mini".into(),
                temperature: 0.7,
                auto_suggest: false,
                auto_suggest_user_set: false,
                suggest_delay: 2000,
                writing_style: "formal".into(),
                custom_style_prompt: String::new(),
                provider_api_keys: "{}".into(),
                provider_profiles: "{}".into(),
                proofread_with_ai: true,
                proofread_use_agent: false,
                companion_use_agent: false,
                agent_fallback_enabled: true,
                project_context: String::new(),
            },
            agent: AgentSettings::default(),
            web_search: WebSearchSettings {
                enabled: false,
                provider: "tavily".into(),
                tavily_api_key: String::new(),
                tavily_search_depth: "basic".into(),
                tavily_include_answer: true,
                tavily_max_results: 5,
                searxng_url: "http://localhost:8080".into(),
                searxng_api_key: String::new(),
                searxng_language: "auto".into(),
                searxng_categories: "general".into(),
                searxng_safesearch: 1,
                searxng_time_range: String::new(),
                searxng_max_results: 5,
            },
            webdav: WebDavSettings::default(),
            s3: S3Settings::default(),
            explorer: ExplorerSettings::default(),
            mcp: McpSettings::default(),
            workflow: WorkflowSettings::default(),
        }
    }
}

fn app_config_file(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法定位应用配置目录：{error}"))?;
    std::fs::create_dir_all(&config_dir)
        .map_err(|error| format!("无法创建应用配置目录：{error}"))?;
    Ok(config_dir.join(file_name))
}

/// 写一行日志到系统临时目录下的 zeditor_crash.log，用于诊断崩溃
pub fn log_to_file(msg: &str) {
    let log_path = std::env::temp_dir().join("zeditor_crash.log");
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        let _ = writeln!(
            f,
            "[{}] {}",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
            msg
        );
    }
}

#[tauri::command]
pub async fn get_settings(app: AppHandle) -> Result<Settings, String> {
    let path = app_config_file(&app, "settings.json")?;
    if path.exists() {
        Ok(
            serde_json::from_str(&std::fs::read_to_string(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?,
        )
    } else {
        let s = Settings::default();
        save_settings_inner(&app, &s)?;
        Ok(s)
    }
}

/// 启动时读取设置（无副作用：不创建默认设置文件）。
pub fn load_settings_for_startup(app: &AppHandle) -> Settings {
    let Ok(path) = app_config_file(app, "settings.json") else {
        return Settings::default();
    };
    if !path.exists() {
        return Settings::default();
    }
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn save_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    save_settings_inner(&app, &settings)
}

/// S1 部分缓解：settings.json 含 API key 等凭证，Unix 上收紧为仅当前用户可读写（0600）。
/// Windows 文件权限由 ACL 管理，std::fs::set_permissions 在此为 no-op（无副作用）。
/// 完整方案为迁移至系统凭证库（Keychain / DPAPI / Credential Manager），详见阶段 0 报告。
#[cfg(unix)]
fn restrict_settings_file_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

#[cfg(not(unix))]
fn restrict_settings_file_permissions(_path: &Path) {}

fn save_settings_inner(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = app_config_file(app, "settings.json")?;
    std::fs::write(
        &path,
        serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    restrict_settings_file_permissions(&path);
    Ok(())
}

#[tauri::command]
pub async fn upload_image(
    app: AppHandle,
    file_path: String,
    service: String,
) -> Result<String, String> {
    // 图床配置（含 API key / CLI 路径）以磁盘中的持久化设置为准，不信任渲染进程传入的整份 settings。
    let settings = load_settings_for_startup(&app);
    let image_service = match service.as_str() {
        "cloudinary" => ImageService::Cloudinary(settings.image_hosting.cloudinary),
        "picgo" => ImageService::PicGo(settings.image_hosting.picgo),
        "s3" => ImageService::S3(settings.image_hosting.s3),
        "local" => ImageService::Local(settings.image_hosting.local),
        _ => return Err(format!("Unknown image service: {}", service)),
    };
    image::upload(&file_path, image_service)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn upload_image_bytes(
    app: AppHandle,
    data_base64: String,
    extension: String,
    service: String,
) -> Result<String, String> {
    const MAX_CLIPBOARD_IMAGE_BYTES: usize = 20 * 1024 * 1024;
    let safe_extension = match extension.to_ascii_lowercase().as_str() {
        "png" => "png",
        "jpg" | "jpeg" => "jpg",
        "gif" => "gif",
        "webp" => "webp",
        "bmp" => "bmp",
        // SVG 走矢量格式；预览对内联 SVG 做净化，<img> 上下文不执行脚本。
        "svg" => "svg",
        _ => return Err("Unsupported clipboard image format".into()),
    };
    if data_base64.len() > (MAX_CLIPBOARD_IMAGE_BYTES * 4 / 3) + 4 {
        return Err("Clipboard image is larger than the 20 MB limit".into());
    }
    let bytes = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|error| format!("Invalid clipboard image data: {error}"))?;
    if bytes.len() > MAX_CLIPBOARD_IMAGE_BYTES {
        return Err("Clipboard image is larger than the 20 MB limit".into());
    }
    let temp_path = std::env::temp_dir().join(format!(
        "zeditor-paste-{}.{}",
        uuid::Uuid::new_v4(),
        safe_extension
    ));
    tokio::fs::write(&temp_path, bytes)
        .await
        .map_err(|error| format!("Failed to prepare clipboard image: {error}"))?;

    let result = upload_image(app, temp_path.to_string_lossy().into_owned(), service).await;
    let _ = tokio::fs::remove_file(&temp_path).await;
    result
}

// ── Image embedding ────────────────────────────────────
// 实现已抽取到 crate::imaging，与 PDF 导出共享（此前两份实现漂移，
// 且本文件版本会在 <img> 无 src 时错误匹配到后续标签的属性）。
use crate::imaging::{embed_images, file_url_from_path, guess_mime};

// ── HTML page wrapper ──────────────────────────────────

fn wrap_html_page(body: &str, margin_mm: f32) -> String {
    format!(
        r##"<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Zeditor Export</title>
<style>
@page {{ margin: {margin}mm; }}
* {{ box-sizing: border-box; }}
body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Microsoft YaHei", sans-serif; font-size: 16px; line-height: 1.6; color: #333; max-width: 900px; margin: 0 auto; padding: 20px; }}
h1, h2, h3, h4, h5, h6 {{ margin-top: 24px; margin-bottom: 16px; font-weight: 600; line-height: 1.25; }}
h1 {{ font-size: 2em; border-bottom: 1px solid #eaecef; padding-bottom: 0.3em; }}
h2 {{ font-size: 1.5em; border-bottom: 1px solid #eaecef; padding-bottom: 0.3em; }}
h3 {{ font-size: 1.25em; }}
p {{ margin-top: 0; margin-bottom: 16px; }}
code {{ background-color: rgba(27,31,35,0.05); border-radius: 3px; font-family: "SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace; font-size: 85%; padding: 0.2em 0.4em; }}
pre {{ background-color: #f6f8fa; border-radius: 6px; font-size: 85%; line-height: 1.45; overflow: auto; padding: 16px; white-space: pre-wrap; word-wrap: break-word; }}
pre code {{ background-color: transparent; border: 0; padding: 0; }}
blockquote {{ border-left: 0.25em solid #dfe2e5; color: #6a737d; margin: 0 0 16px 0; padding: 0 1em; }}
table {{ border-collapse: collapse; width: 100%; margin-bottom: 16px; }}
table th, table td {{ border: 1px solid #dfe2e5; padding: 6px 13px; }}
table tr:nth-child(2n) {{ background-color: #f6f8fa; }}
img {{ max-width: 100%; height: auto; }}
ul, ol {{ padding-left: 2em; margin-bottom: 16px; }}
a {{ color: #0366d6; text-decoration: none; word-wrap: break-word; overflow-wrap: break-word; word-break: break-all; }}
a:hover {{ text-decoration: underline; }}
@media print {{
    body {{ padding: 0; }}
    pre {{ white-space: pre-wrap; word-wrap: break-word; }}
    a {{ word-wrap: break-word; overflow-wrap: break-word; word-break: break-all; }}
}}
</style>
</head>
<body>
{body}
<script>window.onload = function() {{ setTimeout(function() {{ window.print(); }}, 500); }};</script>
</body>
</html>"##,
        margin = margin_mm,
        body = body
    )
}

fn wrap_word_page(body: &str, margin_mm: f32) -> String {
    format!(
        r##"<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="UTF-8">
<meta name="ProgId" content="Word.Document">
<meta name="Generator" content="Zeditor">
<meta name="Originator" content="Zeditor">
<title>Zeditor Export</title>
<!--[if gte mso 9]>
<xml>
  <w:WordDocument>
    <w:View>Print</w:View>
    <w:Zoom>100</w:Zoom>
    <w:DoNotOptimizeForBrowser/>
  </w:WordDocument>
</xml>
<![endif]-->
<style>
@page Section1 {{ margin: {margin}mm; }}
div.Section1 {{ page: Section1; }}
body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Microsoft YaHei", sans-serif; font-size: 12pt; line-height: 1.6; color: #333; }}
h1, h2, h3, h4, h5, h6 {{ margin-top: 18pt; margin-bottom: 10pt; font-weight: 600; line-height: 1.25; }}
h1 {{ font-size: 22pt; border-bottom: 1px solid #eaecef; padding-bottom: 4pt; }}
h2 {{ font-size: 18pt; border-bottom: 1px solid #eaecef; padding-bottom: 4pt; }}
h3 {{ font-size: 15pt; }}
p {{ margin-top: 0; margin-bottom: 10pt; }}
code {{ background-color: #f6f8fa; font-family: Consolas, "Courier New", monospace; font-size: 10pt; }}
pre {{ background-color: #f6f8fa; border: 1px solid #dfe2e5; padding: 10pt; white-space: pre-wrap; word-wrap: break-word; font-family: Consolas, "Courier New", monospace; font-size: 10pt; }}
blockquote {{ border-left: 3pt solid #dfe2e5; color: #6a737d; margin: 0 0 10pt 0; padding: 0 0 0 10pt; }}
table {{ border-collapse: collapse; width: 100%; margin-bottom: 10pt; }}
table th, table td {{ border: 1px solid #dfe2e5; padding: 5pt 8pt; }}
table tr:nth-child(2n) {{ background-color: #f6f8fa; }}
img {{ max-width: 100%; height: auto; }}
ul, ol {{ margin-bottom: 10pt; }}
a {{ color: #0366d6; text-decoration: none; }}
</style>
</head>
<body>
<div class="Section1">
{body}
</div>
</body>
</html>"##,
        margin = margin_mm,
        body = body
    )
}

// ── Commands ───────────────────────────────────────────

#[tauri::command]
pub async fn export_html(
    html_body: String,
    settings: ExportSettings,
    file_path: Option<String>,
) -> Result<String, String> {
    // 图片内嵌是同步磁盘 IO，放到阻塞线程池执行。
    let with_images =
        tokio::task::spawn_blocking(move || embed_images(&html_body, file_path.as_deref()))
            .await
            .map_err(|e| e.to_string())?;
    Ok(wrap_html_page(&with_images, settings.pdf_margin))
}

#[tauri::command]
pub async fn export_word(
    html_body: String,
    settings: ExportSettings,
    file_path: Option<String>,
) -> Result<String, String> {
    let with_images =
        tokio::task::spawn_blocking(move || embed_images(&html_body, file_path.as_deref()))
            .await
            .map_err(|e| e.to_string())?;
    Ok(wrap_word_page(&with_images, settings.pdf_margin))
}

#[tauri::command]
pub async fn export_pdf(
    html_body: String,
    settings: ExportSettings,
    file_path: Option<String>,
) -> Result<String, String> {
    let with_images =
        tokio::task::spawn_blocking(move || embed_images(&html_body, file_path.as_deref()))
            .await
            .map_err(|e| e.to_string())?;
    let full = wrap_html_page(&with_images, settings.pdf_margin);
    let temp_dir = std::env::temp_dir();
    let temp_html = temp_dir.join(format!("zeditor_export_{}.html", uuid::Uuid::new_v4()));
    std::fs::write(&temp_html, full).map_err(|e| format!("{}", e))?;
    // Return as file:// URL so the shell plugin can open it.
    // 路径必须百分号编码：含空格/#/中文的路径直接拼接会产生无效 URL。
    Ok(file_url_from_path(&temp_html))
}

async fn read_utf8_text_file(path: &str, max_bytes: Option<u64>) -> Result<String, String> {
    if let Some(limit) = max_bytes {
        let size = tokio::fs::metadata(path)
            .await
            .map_err(|e| e.to_string())?
            .len();
        if size > limit {
            return Err(format!(
                "文件过大（{} MB），当前操作最多支持 {} MB。",
                size / 1_048_576,
                limit / 1_048_576
            ));
        }
    }
    let bytes = tokio::fs::read(path).await.map_err(|e| e.to_string())?;
    if max_bytes.is_some_and(|limit| bytes.len() as u64 > limit) {
        return Err("读取过程中检测到文件大小超出限制。".into());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "文件不是 UTF-8 编码，请先转换为 UTF-8 后再打开。".to_string())?;
    Ok(content
        .strip_prefix('\u{feff}')
        .unwrap_or(&content)
        .to_string())
}

async fn write_utf8_text_file(path: &str, content: &str) -> Result<(), String> {
    write_file_bytes_atomic(path, content.as_bytes()).await
}

pub(crate) async fn write_file_bytes_atomic(path: &str, content: &[u8]) -> Result<(), String> {
    write_file_bytes_atomic_inner(Path::new(path), content, None)
        .await
        .map(|_| ())
}

pub(crate) async fn write_file_bytes_atomic_path(
    path: &Path,
    content: &[u8],
) -> Result<(), String> {
    write_file_bytes_atomic_inner(path, content, None)
        .await
        .map(|_| ())
}

pub(crate) async fn write_file_bytes_atomic_if_unchanged(
    path: &str,
    content: &[u8],
    expected: &crate::file_version::FileVersion,
) -> Result<bool, String> {
    write_file_bytes_atomic_inner(Path::new(path), content, Some(expected)).await
}

// Keep compare-and-replace ordered for writers in this process. Weak entries avoid
// retaining a lock for every document ever saved; unrelated documents stay parallel.
type DocumentSaveLock = std::sync::Arc<tokio::sync::Mutex<()>>;
static DOCUMENT_SAVE_LOCKS: std::sync::OnceLock<
    Mutex<std::collections::HashMap<PathBuf, std::sync::Weak<tokio::sync::Mutex<()>>>>,
> = std::sync::OnceLock::new();

async fn document_save_lock(target: &Path, exists: bool) -> std::io::Result<DocumentSaveLock> {
    let key = if exists {
        tokio::fs::canonicalize(target).await
    } else {
        let parent = target
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        tokio::fs::canonicalize(parent)
            .await
            .map(|parent| parent.join(target.file_name().unwrap_or_default()))
    }?;
    #[cfg(windows)]
    let key = PathBuf::from(key.to_string_lossy().to_lowercase());
    let mut locks = DOCUMENT_SAVE_LOCKS
        .get_or_init(|| Mutex::new(std::collections::HashMap::new()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(&key).and_then(std::sync::Weak::upgrade) {
        return Ok(lock);
    }
    let lock = std::sync::Arc::new(tokio::sync::Mutex::new(()));
    locks.insert(key, std::sync::Arc::downgrade(&lock));
    Ok(lock)
}

async fn write_file_bytes_atomic_inner(
    path: &Path,
    content: &[u8],
    expected: Option<&crate::file_version::FileVersion>,
) -> Result<bool, String> {
    use tokio::io::AsyncWriteExt;
    let mut target = path.to_path_buf();
    // 保留已有符号链接的语义，替换实际文档而不是链接本身。
    let metadata = match tokio::fs::symlink_metadata(&target).await {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                target = tokio::fs::canonicalize(&target)
                    .await
                    .map_err(|e| e.to_string())?;
                Some(
                    tokio::fs::metadata(&target)
                        .await
                        .map_err(|e| e.to_string())?,
                )
            } else {
                Some(meta)
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    if let Some(meta) = &metadata {
        if !meta.is_file() || meta.permissions().readonly() {
            return Err("目标不是可写文件，原文档未修改。".into());
        }
    }
    if expected.is_some() && metadata.is_none() {
        return Ok(false);
    }
    let save_lock = match document_save_lock(&target, metadata.is_some()).await {
        Ok(lock) => lock,
        Err(error) if expected.is_some() && error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(false);
        }
        Err(error) => return Err(error.to_string()),
    };
    let _save_guard = save_lock.lock().await;
    // 同目录的临时文件确保最终重命名位于同一文件系统；写入失败保留原文档。
    let temporary = target.with_file_name(format!(".zeditor-save-{}.tmp", uuid::Uuid::new_v4()));
    let result = async {
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .await?;
        file.write_all(content).await?;
        file.sync_all().await?;
        drop(file);
        if let Some(meta) = metadata {
            tokio::fs::set_permissions(&temporary, meta.permissions()).await?;
        }
        if let Some(expected) = expected {
            let current = match tokio::fs::read(&target).await {
                Ok(current) => current,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return Ok(false);
                }
                Err(error) => return Err(error),
            };
            if !expected.matches_bytes(&current) {
                let _ = tokio::fs::remove_file(&temporary).await;
                return Ok(false);
            }
        }
        tokio::fs::rename(&temporary, &target).await.map(|()| true)
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&temporary).await;
    }
    result.map_err(|error| error.to_string())
}

#[cfg(test)]
#[path = "document_io_probe.rs"]
mod document_io_probe;

#[tauri::command]
pub async fn get_file_content(path: String) -> Result<String, String> {
    read_utf8_text_file(&path, None).await
}

#[tauri::command]
pub async fn read_text_document(
    path: String,
    encoding: Option<String>,
) -> Result<crate::text_encoding::TextDocument, String> {
    ensure_fs_authorized(&path, "读取")?;
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|error| error.to_string())?;
    let mut document = crate::text_encoding::decode_text(&bytes, encoding.as_deref())?;
    document.file_version = Some(crate::file_version::FileVersion::from_bytes(&bytes));
    Ok(document)
}

#[tauri::command]
pub async fn get_file_version(
    path: String,
) -> Result<Option<crate::file_version::FileVersion>, String> {
    crate::file_version::read_file_version(&path).await
}

#[tauri::command]
pub async fn decode_text_document(
    data_base64: String,
    encoding: Option<String>,
) -> Result<crate::text_encoding::TextDocument, String> {
    let bytes = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|_| "文件数据不是有效的 Base64".to_string())?;
    crate::text_encoding::decode_text(&bytes, encoding.as_deref())
}

#[tauri::command]
pub async fn save_file_bytes(path: String, data_base64: String) -> Result<(), String> {
    ensure_fs_authorized(&path, "写入文件")?;
    let bytes = general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|_| "文件数据不是有效的 Base64".to_string())?;
    write_file_bytes_atomic(&path, &bytes).await
}

#[tauri::command]
pub async fn get_text_attachment_content(path: String) -> Result<String, String> {
    const MAX_TEXT_ATTACHMENT_BYTES: u64 = 2 * 1024 * 1024;
    read_utf8_text_file(&path, Some(MAX_TEXT_ATTACHMENT_BYTES)).await
}

#[tauri::command]
pub async fn read_file_base64(path: String) -> Result<String, String> {
    const MAX_ATTACHMENT_BYTES: u64 = 20 * 1024 * 1024;
    let size = tokio::fs::metadata(&path)
        .await
        .map_err(|e| format!("读取文件失败: {}", e))?
        .len();
    if size > MAX_ATTACHMENT_BYTES {
        return Err("附件过大，图片附件最多支持 20 MB。".into());
    }
    let data = tokio::fs::read(&path)
        .await
        .map_err(|e| format!("读取文件失败: {}", e))?;
    if data.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Err("读取过程中检测到附件大小超出 20 MB。".into());
    }
    let mime = guess_mime(Path::new(&path));
    let b64 = general_purpose::STANDARD.encode(&data);
    Ok(format!("data:{};base64,{}", mime, b64))
}
#[tauri::command]
pub async fn save_file_content(
    path: String,
    content: String,
    encoding: Option<String>,
) -> Result<(), String> {
    ensure_fs_authorized(&path, "写入文件")?;
    if encoding.as_deref().unwrap_or("utf-8") == "utf-8" {
        return write_utf8_text_file(&path, &content).await;
    }
    // 编码完成后才进入原子保存，不能表示的字符不会污染原文件。
    let bytes =
        crate::text_encoding::encode_text(&content, encoding.as_deref().unwrap_or("utf-8"))?;
    write_file_bytes_atomic(&path, &bytes).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckedSaveResult {
    pub status: String,
    pub file_version: Option<crate::file_version::FileVersion>,
    pub disk_exists: bool,
    pub current: Option<crate::text_encoding::TextDocument>,
}

/// Save a file-backed editor tab only if the on-disk bytes still match the
/// fingerprint captured when that tab was opened or last saved.
#[tauri::command]
pub async fn save_file_content_checked(
    path: String,
    content: String,
    encoding: Option<String>,
    expected_version: Option<crate::file_version::FileVersion>,
) -> Result<CheckedSaveResult, String> {
    ensure_fs_authorized(&path, "保存文件")?;
    let encoding_name = encoding.as_deref().unwrap_or("utf-8");
    let bytes = crate::text_encoding::encode_text(&content, encoding_name)?;

    let file_version = if let Some(expected) = expected_version.as_ref() {
        match crate::file_version::save_if_unchanged(&path, expected, &bytes).await? {
            crate::file_version::SaveIfUnchanged::Saved(version) => version,
            crate::file_version::SaveIfUnchanged::Conflict => {
                let current_bytes = match tokio::fs::read(&path).await {
                    Ok(bytes) => Some(bytes),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                    Err(error) => return Err(format!("无法读取外部修改：{error}")),
                };
                let disk_exists = current_bytes.is_some();
                let current_version = current_bytes
                    .as_ref()
                    .map(|bytes| crate::file_version::FileVersion::from_bytes(bytes));
                let current = current_bytes.as_ref().and_then(|bytes| {
                    crate::text_encoding::decode_text(bytes, Some(encoding_name))
                        .ok()
                        .map(|mut document| {
                            document.file_version = current_version.clone();
                            document
                        })
                });
                return Ok(CheckedSaveResult {
                    status: "conflict".into(),
                    file_version: current_version,
                    disk_exists,
                    current,
                });
            }
        }
    } else {
        write_file_bytes_atomic(&path, &bytes).await?;
        crate::file_version::FileVersion::from_bytes(&bytes)
    };

    Ok(CheckedSaveResult {
        status: "saved".into(),
        file_version: Some(file_version),
        disk_exists: true,
        current: None,
    })
}

fn get_recent_files_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_config_file(app, "recent_files.json")
}
static RECENT_FILES_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn get_recent_files(app: AppHandle) -> Result<Vec<RecentFile>, String> {
    let _guard = RECENT_FILES_LOCK
        .lock()
        .map_err(|_| "最近文件记录锁已损坏".to_string())?;
    let p = get_recent_files_path(&app)?;
    Ok(if p.exists() {
        serde_json::from_str(&std::fs::read_to_string(p).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    })
}
#[tauri::command]
pub async fn update_recent_file(
    app: AppHandle,
    path: String,
    title: String,
) -> Result<Vec<RecentFile>, String> {
    let _guard = RECENT_FILES_LOCK
        .lock()
        .map_err(|_| "最近文件记录锁已损坏".to_string())?;
    let rp = get_recent_files_path(&app)?;
    let mut recent: Vec<RecentFile> = if rp.exists() {
        serde_json::from_str(&std::fs::read_to_string(&rp).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    recent.retain(|f| f.path != path);
    recent.insert(
        0,
        RecentFile {
            path,
            title,
            last_opened: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
        },
    );
    recent.truncate(20);
    std::fs::write(
        &rp,
        serde_json::to_string_pretty(&recent).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(recent)
}
#[tauri::command]
pub async fn remove_recent_file(app: AppHandle, path: String) -> Result<Vec<RecentFile>, String> {
    let _guard = RECENT_FILES_LOCK
        .lock()
        .map_err(|_| "最近文件记录锁已损坏".to_string())?;
    let rp = get_recent_files_path(&app)?;
    let mut recent: Vec<RecentFile> = if rp.exists() {
        serde_json::from_str(&std::fs::read_to_string(&rp).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    recent.retain(|f| f.path != path);
    std::fs::write(
        &rp,
        serde_json::to_string_pretty(&recent).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(recent)
}

fn is_workspace_file(name: &str) -> bool {
    let normalized = name.to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "dockerfile" | "makefile" | "readme" | "license" | ".gitignore" | ".gitattributes"
    ) || normalized.starts_with(".env")
    {
        return true;
    }
    let extension = normalized.rsplit('.').next().unwrap_or("");
    if matches!(
        extension,
        "mdx"
            | "log"
            | "diff"
            | "patch"
            | "c"
            | "cc"
            | "cpp"
            | "cxx"
            | "h"
            | "hpp"
            | "m"
            | "mm"
            | "cs"
            | "dart"
            | "ex"
            | "exs"
            | "fs"
            | "fsx"
            | "go"
            | "groovy"
            | "java"
            | "js"
            | "cjs"
            | "mjs"
            | "jsx"
            | "jl"
            | "kt"
            | "kts"
            | "lua"
            | "php"
            | "pl"
            | "pm"
            | "py"
            | "r"
            | "rb"
            | "rs"
            | "scala"
            | "swift"
            | "ts"
            | "cts"
            | "mts"
            | "tsx"
            | "vb"
            | "vue"
            | "svelte"
            | "css"
            | "scss"
            | "sass"
            | "less"
            | "sh"
            | "bash"
            | "zsh"
            | "fish"
            | "bat"
            | "cmd"
            | "ps1"
            | "sql"
            | "ini"
            | "cfg"
            | "conf"
            | "properties"
            | "toml"
            | "yaml"
            | "yml"
            | "tsv"
            | "text"
            | "jsonl"
            | "jsonc"
            | "xsl"
            | "xsd"
            | "xhtml"
    ) {
        return true;
    }
    matches!(
        name.rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "md" | "markdown"
            | "txt"
            | "text"
            | "pdf"
            | "docx"
            | "pptx"
            | "xls"
            | "xlsx"
            | "html"
            | "htm"
            | "xhtml"
            | "csv"
            | "json"
            | "jsonl"
            | "xml"
            | "epub"
            | "zip"
            | "png"
            | "jpg"
            | "jpeg"
            | "wav"
            | "mp3"
            | "m4a"
            | "mp4"
            | "msg"
            | "rss"
            | "atom"
            | "ipynb"
    )
}

fn read_folder_nodes(path: String) -> Result<Vec<FileNode>, String> {
    let mut nodes = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|e| e.to_string())? {
        let e = entry.map_err(|e| e.to_string())?;
        let m = e.metadata().map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" || name == "target" {
            continue;
        }
        let is_dir = m.is_dir();
        if !is_dir && !is_workspace_file(&name) {
            continue;
        }
        nodes.push(FileNode {
            name,
            path: e.path().to_string_lossy().to_string(),
            is_directory: is_dir,
            children: if is_dir { Some(Vec::new()) } else { None },
        });
    }
    nodes.sort_by(|a, b| match (a.is_directory, b.is_directory) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(nodes)
}

#[tauri::command]
pub async fn read_folder(path: String) -> Result<Vec<FileNode>, String> {
    // 打开的文件夹注册为授权根：后续删除/重命名/复制等破坏性命令
    // 仅允许作用于授权根内部（见 ensure_fs_authorized）。
    // 不允许把磁盘根目录（C:\、/、UNC 共享根）或文件注册为工作区根：
    // 那样会让 ensure_fs_authorized 对整个磁盘放行，等同于任意路径授权。
    let canonical = std::fs::canonicalize(&path).map_err(|e| format!("无法访问文件夹：{e}"))?;
    let meta = std::fs::metadata(&canonical).map_err(|e| format!("无法访问文件夹：{e}"))?;
    if !meta.is_dir() {
        return Err("只能作为工作区打开文件夹".to_string());
    }
    if canonical.parent().is_none() {
        return Err("出于安全考虑，不能直接把磁盘根目录作为工作区打开".to_string());
    }
    register_authorized_root(&path);
    tokio::task::spawn_blocking(move || read_folder_nodes(path))
        .await
        .map_err(|error| format!("读取文件夹任务异常：{error}"))?
}

/// 只读列目录不会注册破坏性文件操作权限，供知识索引和迁移分析使用。
#[tauri::command]
pub async fn read_folder_readonly(path: String) -> Result<Vec<FileNode>, String> {
    tokio::task::spawn_blocking(move || read_folder_nodes(path))
        .await
        .map_err(|error| format!("读取文件夹任务异常：{error}"))?
}

/// 已授权的文件操作根目录（进程内有效）。
/// 目的：即使 webview 发生脚本注入，invoke 破坏性文件命令也只能触达
/// 用户明确打开过的工作区文件夹，无法任意删除/改写系统文件。
static AUTHORIZED_FS_ROOTS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// 运行期 AppHandle。用于向 Tauri FS 作用域查询“用户是否通过系统文件对话框
/// 选中过这个路径”（dialog 插件会把用户选中的文件/保存目标自动加入作用域）。
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

/// 记录运行期 AppHandle（由 `main` 的 setup 调用一次）。
pub fn init_app_handle(handle: AppHandle) {
    let _ = APP_HANDLE.set(handle);
}

/// 通过启动参数、单实例转发、macOS 打开事件或拖拽由操作系统交给我们的单个文件。
/// 与前端 IPC 参数不同，这些路径不是可伪造的渲染层输入，因此可作为单文件授权来源。
static AUTHORIZED_FS_FILES: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn lock_authorized_roots() -> std::sync::MutexGuard<'static, Vec<PathBuf>> {
    AUTHORIZED_FS_ROOTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn register_authorized_root(path: &str) {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        let mut roots = lock_authorized_roots();
        // 已被既有祖先目录涵盖时不重复占槽，避免展开 >16 个子目录把工作区根驱逐出去。
        if roots.iter().any(|root| canonical.starts_with(root)) {
            return;
        }
        // 新注册的是更高层祖先目录时，移除被它涵盖的子目录以节省槽位。
        roots.retain(|existing| !existing.starts_with(&canonical));
        roots.push(canonical);
        // 防御性上限，防止长期运行累积。
        if roots.len() > 16 {
            roots.remove(0);
        }
    }
}

fn register_authorized_file(path: &str) {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        if !canonical.is_file() {
            return;
        }
        let mut files = AUTHORIZED_FS_FILES
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !files.contains(&canonical) {
            files.push(canonical);
            if files.len() > 64 {
                files.remove(0);
            }
        }
    }
}

/// 登记操作系统交给前端的单个文件（启动 argv、单实例传参、拖拽等）。
pub fn authorize_os_opened_file(path: &str) {
    register_authorized_file(path);
}

/// 目标路径不存在时（如重命名/新建的目标），规范化其父目录再拼接文件名。
fn canonicalize_or_parent(path: &str) -> Result<PathBuf, String> {
    let mut existing = PathBuf::from(path);
    let mut remaining = Vec::new();
    // 用 symlink_metadata 判断存在性：exists() 会跟随符号链接，悬空链接会被
    // 当成“不存在”弹出，使其父目录通过授权、随后写操作跟随链接越出授权根。
    while std::fs::symlink_metadata(&existing).is_err() {
        let name = existing
            .file_name()
            .ok_or_else(|| "无效路径".to_string())?
            .to_os_string();
        remaining.push(name);
        if !existing.pop() {
            return Err("无法访问路径".to_string());
        }
    }
    let mut canonical =
        std::fs::canonicalize(&existing).map_err(|error| format!("无法访问路径：{error}"))?;
    for name in remaining.into_iter().rev() {
        canonical.push(name);
    }
    Ok(canonical)
}

fn ensure_fs_authorized(path: &str, operation: &str) -> Result<(), String> {
    let canonical = canonicalize_or_parent(path)?;
    let roots = lock_authorized_roots();
    if roots.iter().any(|root| canonical.starts_with(root)) {
        return Ok(());
    }
    let files = AUTHORIZED_FS_FILES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if files.contains(&canonical) {
        return Ok(());
    }
    // 用户通过系统文件对话框（打开 / 保存）选中的路径会被 dialog 插件加入
    // Tauri FS scope。这里查询作用域而不是轻信渲染层传入的路径，从而在不放弃
    // “仅用户主动选择过才可访问”的前提下，兼容单文件打开与另存为。
    if APP_HANDLE
        .get()
        .and_then(|handle| handle.try_fs_scope())
        .is_some_and(|scope| scope.is_allowed(&canonical))
    {
        return Ok(());
    }
    Err(format!(
        "出于安全考虑，{operation} 仅允许作用于已打开的工作区、用户选择的文件或操作系统传入的文件"
    ))
}

#[tauri::command]
pub async fn create_file(path: String, content: Option<String>) -> Result<(), String> {
    ensure_fs_authorized(&path, "新建文件")?;
    let parent = Path::new(&path)
        .parent()
        .ok_or_else(|| "无法获取父目录路径".to_string())?;
    tokio::fs::create_dir_all(parent)
        .await
        .map_err(|e| format!("创建父目录失败：{e}"))?;
    // 排他创建：同名文件已存在时拒绝，绝不截断覆盖已有文档。
    let mut file = match tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .await
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err("同名文件已存在，未覆盖原文件。".to_string());
        }
        Err(error) => return Err(format!("创建文件失败：{error}")),
    };
    let bytes = content.unwrap_or_default();
    let written = async {
        tokio::io::AsyncWriteExt::write_all(&mut file, bytes.as_bytes()).await?;
        file.sync_all().await
    }
    .await;
    if let Err(error) = written {
        drop(file);
        let _ = tokio::fs::remove_file(&path).await;
        return Err(format!("创建文件失败：{error}"));
    }
    Ok(())
}

/// 创建新文件但不覆盖已有内容；返回 false 表示目标已存在。
#[tauri::command]
pub async fn create_file_exclusive(path: String, content: String) -> Result<bool, String> {
    ensure_fs_authorized(&path, "新建文件")?;
    let target = Path::new(&path);
    let parent = target
        .parent()
        .ok_or_else(|| "无法获取父目录路径".to_string())?;
    tokio::fs::create_dir_all(parent)
        .await
        .map_err(|error| format!("创建父目录失败：{error}"))?;
    let mut file = match tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .await
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        Err(error) => return Err(format!("创建文件失败：{error}")),
    };
    tokio::io::AsyncWriteExt::write_all(&mut file, content.as_bytes())
        .await
        .map_err(|error| format!("写入文件失败：{error}"))?;
    tokio::io::AsyncWriteExt::flush(&mut file)
        .await
        .map_err(|error| format!("刷新文件失败：{error}"))?;
    Ok(true)
}

#[cfg(test)]
mod readonly_folder_tests {
    use super::*;

    #[tokio::test]
    async fn readonly_folder_scan_does_not_grant_write_permission() {
        let root = std::env::temp_dir().join(format!("zeditor-readonly-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("note.md"), "note").unwrap();
        assert_eq!(
            read_folder_readonly(root.to_str().unwrap().to_string())
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(create_file_exclusive(
            root.join("new.md").to_str().unwrap().to_string(),
            "x".to_string()
        )
        .await
        .is_err());
        let _ = std::fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod exclusive_create_tests {
    use super::*;

    #[tokio::test]
    async fn exclusive_create_never_overwrites_existing_file() {
        let root = std::env::temp_dir().join(format!("zeditor-exclusive-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        register_authorized_root(root.to_str().unwrap());
        let path = root.join("note.md");
        assert!(
            create_file_exclusive(path.to_str().unwrap().to_string(), "第一版".to_string())
                .await
                .unwrap()
        );
        assert!(
            !create_file_exclusive(path.to_str().unwrap().to_string(), "覆盖".to_string())
                .await
                .unwrap()
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "第一版");
        let nested = root.join(".zeditor/library");
        create_directory(nested.to_str().unwrap().to_string())
            .await
            .unwrap();
        assert!(nested.is_dir());
        let _ = std::fs::remove_dir_all(root);
    }
}

#[tauri::command]
pub async fn create_directory(path: String) -> Result<(), String> {
    ensure_fs_authorized(&path, "新建文件夹")?;
    tokio::fs::create_dir_all(&path)
        .await
        .map_err(|e| format!("创建文件夹失败：{e}"))
}

#[tauri::command]
pub async fn delete_fs_item(
    app: AppHandle,
    path: String,
) -> Result<crate::recycle::RecycleEntry, String> {
    ensure_fs_authorized(&path, "删除")?;
    let store = app_recycle_store(&app)?;
    tokio::task::spawn_blocking(move || store.recycle(Path::new(&path)))
        .await
        .map_err(|error| format!("回收站操作失败：{error}"))?
}

fn app_recycle_store(app: &AppHandle) -> Result<crate::recycle::RecycleStore, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位恢复区：{error}"))?;
    Ok(crate::recycle::RecycleStore::new(directory.join("recycle")))
}

#[tauri::command]
pub async fn list_recycled_items(
    app: AppHandle,
) -> Result<Vec<crate::recycle::RecycleEntry>, String> {
    let store = app_recycle_store(&app)?;
    tokio::task::spawn_blocking(move || store.list())
        .await
        .map_err(|error| format!("读取回收站失败：{error}"))?
}

#[tauri::command]
pub async fn restore_recycled_item(app: AppHandle, id: String) -> Result<String, String> {
    let store = app_recycle_store(&app)?;
    tokio::task::spawn_blocking(move || {
        let original = store.original_path(&id)?;
        ensure_fs_authorized(
            original.to_str().ok_or("恢复路径无法编码为 Unicode")?,
            "恢复",
        )?;
        store.restore(&id)
    })
    .await
    .map_err(|error| format!("恢复回收站项目失败：{error}"))?
}

#[tauri::command]
pub async fn rename_fs_item(old_path: String, new_path: String) -> Result<(), String> {
    ensure_fs_authorized(&old_path, "重命名")?;
    ensure_fs_authorized(&new_path, "重命名")?;
    // rename 在 POSIX 与 Windows 上都会静默替换已存在的目标；仅允许“同一文件仅改大小写”。
    if tokio::fs::symlink_metadata(&new_path).await.is_ok()
        && !is_same_existing_file(&old_path, &new_path)
    {
        return Err("目标位置已存在同名文件或文件夹，未覆盖。".to_string());
    }
    tokio::fs::rename(&old_path, &new_path)
        .await
        .map_err(|e| format!("重命名失败：{e}"))
}

/// 两个路径是否指向同一个已存在的文件系统对象（用于大小写不敏感卷上的仅改大小写重命名）。
fn is_same_existing_file(a: &str, b: &str) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

/// 允许写入 `.assets` 的媒体扩展名，与前端 `MEDIA_FILE_EXTENSIONS` 保持一致。
const MEDIA_EXTENSIONS: [&str; 18] = [
    "mp4", "m4v", "webm", "ogv", "mov", "mkv", "avi", "wmv", "flv", "mp3", "m4a", "aac", "wav",
    "oga", "ogg", "opus", "flac", "weba",
];

/// 单个媒体文件的大小上限：再大的素材应通过外链引用。
const MAX_MEDIA_BYTES: u64 = 512 * 1024 * 1024;

/// 允许写入 `.assets` 的图片扩展名，与前端 `IMAGE_FILE_EXTENSIONS` 保持一致。
const IMAGE_EXTENSIONS: [&str; 12] = [
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "ico", "tif", "tiff", "heic",
];

/// 单张图片的大小上限：再大的素材应通过外链引用。
const MAX_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

/// 媒体导入结果：绝对路径用于播放，相对路径写入 Markdown。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAssetImport {
    pub file_name: String,
    pub absolute_path: String,
    pub relative_path: String,
    pub size: u64,
}

fn is_media_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| MEDIA_EXTENSIONS.contains(&value.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| IMAGE_EXTENSIONS.contains(&value.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_remote_media_source(source: &str) -> bool {
    source.starts_with("http://")
        || source.starts_with("https://")
        || source.starts_with("data:")
        || source.starts_with("blob:")
        || source.starts_with("asset:")
        || source.starts_with("//")
}

// Windows 的 canonicalize 会带 `\\?\` 前缀，前端 convertFileSrc 无法直接使用。
fn path_without_verbatim_prefix(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

fn sanitize_media_file_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|character| match character {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => character,
        })
        .collect();
    let trimmed = cleaned.trim().to_string();
    if trimmed.is_empty() {
        "media".to_string()
    } else {
        trimmed
    }
}

fn document_dir_of(document_path: &str) -> Option<PathBuf> {
    let document = PathBuf::from(document_path);
    document
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .map(|parent| parent.to_path_buf())
}

/// 解析 `.assets` 目标目录：只允许文档同级下的单个目录名，避免 `..` 或绝对路径越权写入。
fn assets_target_dir(
    document_path: &str,
    assets_dir: Option<String>,
    label: &str,
) -> Result<(PathBuf, String), String> {
    let document_dir = document_dir_of(document_path)
        .ok_or_else(|| format!("请先保存文档，{label}文件将复制到文档同级的 .assets 目录"))?;
    let folder = assets_dir.unwrap_or_else(|| ".assets".to_string());
    let folder = folder.trim().to_string();
    let folder = if folder.is_empty() {
        ".assets".to_string()
    } else {
        folder
    };
    if folder.contains("..")
        || folder.contains('/')
        || folder.contains('\\')
        || Path::new(&folder).is_absolute()
        || is_unc_path(&folder)
        || is_drive_relative_path(&folder)
    {
        return Err(format!("{label}资源目录名称不合法"));
    }
    let mut components = Path::new(&folder).components();
    if !matches!(
        (components.next(), components.next()),
        (Some(std::path::Component::Normal(_)), None)
    ) {
        return Err(format!("{label}资源目录名称不合法"));
    }
    Ok((document_dir.join(&folder), folder))
}

fn sha256_of(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(bytes))
}

async fn sha256_file_prefixed(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncReadExt;
    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|error| format!("无法读取资源文件：{error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .await
            .map_err(|error| format!("读取资源文件失败：{error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// 在目标目录里挑一个不冲突的文件名。
/// 只有「内容 SHA-256 相同」的既有文件才复用（避免同名同大小覆盖不同内容）；
/// 返回值第二项标记是否复用既有文件（复用时调用方不得再次写入/覆盖）。
async fn reserve_asset_name(
    target_dir: &Path,
    safe_name: &str,
    source_sha256: &str,
    label: &str,
) -> Result<(String, bool), String> {
    let (stem, extension) = match safe_name.rfind('.') {
        Some(index) if index > 0 => (
            safe_name[..index].to_string(),
            safe_name[index..].to_string(),
        ),
        _ => (safe_name.to_string(), String::new()),
    };

    let mut candidate = safe_name.to_string();
    let mut counter = 1u32;
    loop {
        let target = target_dir.join(&candidate);
        match tokio::fs::symlink_metadata(&target).await {
            Ok(existing) if existing.file_type().is_file() => {
                if let Ok(existing_hash) = sha256_file_prefixed(&target).await {
                    if existing_hash.eq_ignore_ascii_case(source_sha256) {
                        return Ok((candidate, true));
                    }
                }
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok((candidate, false));
            }
            Err(_) => {}
        }
        {
            candidate = format!("{stem}-{counter}{extension}");
            counter += 1;
            if counter > 999 {
                return Err(format!("同名{label}文件过多，请重命名后再导入"));
            }
        }
    }
}

/// 把外部媒体文件复制到文档同级的 `.assets` 目录，返回可直接引用的相对路径。
#[tauri::command]
pub async fn import_media_asset(
    source_path: String,
    document_path: String,
    assets_dir: Option<String>,
) -> Result<MediaAssetImport, String> {
    ensure_fs_authorized(&document_path, "导入媒体资源")?;
    let source = PathBuf::from(&source_path);
    if !is_media_extension(&source) {
        return Err("仅支持导入视频或音频文件".to_string());
    }
    let source_meta = tokio::fs::metadata(&source)
        .await
        .map_err(|e| format!("无法读取媒体文件：{e}"))?;
    if !source_meta.is_file() {
        return Err("媒体源不是一个文件".to_string());
    }
    if source_meta.len() > MAX_MEDIA_BYTES {
        return Err("媒体文件超过 512MB，请改用外链引用".to_string());
    }

    let (target_dir, folder) = assets_target_dir(&document_path, assets_dir, "媒体")?;

    let original_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let safe_name = sanitize_media_file_name(&original_name);
    let source_hash = sha256_file_prefixed(&source).await?;
    let (candidate, reused) =
        reserve_asset_name(&target_dir, &safe_name, &source_hash, "媒体").await?;

    tokio::fs::create_dir_all(&target_dir)
        .await
        .map_err(|e| format!("创建媒体资源目录失败：{e}"))?;
    let target_path = target_dir.join(&candidate);
    if !reused {
        // 排他创建：即便与并发导入竞态，也绝不覆盖既有文件。
        let mut source_file = tokio::fs::File::open(&source)
            .await
            .map_err(|e| format!("无法打开媒体文件：{e}"))?;
        let mut target_file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target_path)
            .await
            .map_err(|e| format!("创建媒体资源文件失败（可能已被并发导入）：{e}"))?;
        let copied = tokio::io::copy(&mut source_file, &mut target_file).await;
        if let Err(error) = copied {
            drop(target_file);
            let _ = tokio::fs::remove_file(&target_path).await;
            return Err(format!("复制媒体文件失败：{error}"));
        }
        target_file
            .sync_all()
            .await
            .map_err(|e| format!("保存媒体文件失败：{e}"))?;
    }

    Ok(MediaAssetImport {
        file_name: candidate.clone(),
        absolute_path: path_without_verbatim_prefix(&target_path),
        relative_path: format!("{folder}/{candidate}"),
        size: source_meta.len(),
    })
}

/// 把 Markdown 中的媒体引用解析为可播放的本地绝对路径；无法解析的位置返回 null。
#[tauri::command]
pub async fn resolve_media_sources(
    document_path: String,
    sources: Vec<String>,
    url_encoded: Option<bool>,
) -> Result<Vec<Option<String>>, String> {
    let document_dir = document_dir_of(&document_path);
    let mut resolved = Vec::with_capacity(sources.len());

    for source in sources {
        let trimmed = source.trim();
        if trimmed.is_empty() || is_remote_media_source(trimmed) {
            resolved.push(None);
            continue;
        }
        // 无论是否视为绝对路径，先拦截 UNC 与驱动器相对路径，避免 Windows 对 \\host\share 触发外发 SMB。
        if is_unc_path(trimmed) || is_drive_relative_path(trimmed) {
            resolved.push(None);
            continue;
        }
        // Custom media directives store literal filenames. Only DOM image URLs
        // undergo URI decoding, otherwise '#' and '%20' change the target file.
        let absolute = Path::new(trimmed).is_absolute();
        let decoded = if !url_encoded.unwrap_or(false) {
            std::borrow::Cow::Borrowed(trimmed)
        } else {
            let path = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
            match urlencoding::decode(path) {
                Ok(value) => value,
                Err(_) => {
                    resolved.push(None);
                    continue;
                }
            }
        };
        let trimmed = decoded.as_ref();
        if trimmed.is_empty()
            || is_remote_media_source(trimmed)
            || is_unc_path(trimmed)
            || is_drive_relative_path(trimmed)
            || (!absolute && Path::new(trimmed).is_absolute())
        {
            resolved.push(None);
            continue;
        }
        let candidate = if Path::new(trimmed).is_absolute() {
            PathBuf::from(trimmed)
        } else {
            match &document_dir {
                Some(dir) => dir.join(trimmed.replace('\\', "/")),
                None => {
                    resolved.push(None);
                    continue;
                }
            }
        };
        match tokio::fs::metadata(&candidate).await {
            Ok(meta) if meta.is_file() => {
                resolved.push(Some(path_without_verbatim_prefix(&candidate)))
            }
            _ => resolved.push(None),
        }
    }

    Ok(resolved)
}

fn is_unc_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2 && matches!(bytes[0], b'\\' | b'/') && matches!(bytes[1], b'\\' | b'/')
}

/// 驱动器相对路径（`C:file.md`）：相对应用工作目录而非文档位置，语义不明。
fn is_drive_relative_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && !matches!(bytes.get(2), Some(b'\\') | Some(b'/'))
}

/// Windows 根相对路径（`/docs/x.md`）：位于文档所在盘符的根目录。
fn is_windows_root_relative(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && matches!(bytes[0], b'/' | b'\\')
        && !matches!(bytes.get(1), Some(b'/') | Some(b'\\'))
}

/// 文档所在盘符前缀（`D:`）；文档位于 UNC 路径上时返回 None。
fn document_drive_prefix(document_path: &str) -> Option<String> {
    match Path::new(document_path).components().next() {
        Some(std::path::Component::Prefix(prefix)) => {
            let text = prefix.as_os_str().to_string_lossy().to_string();
            if text.starts_with("\\\\") {
                None
            } else {
                Some(text)
            }
        }
        _ => None,
    }
}

/// 链接检查：批量验证文档中的本地链接 / 图片目标是否存在。
///
/// 返回与 targets 等长的状态列表：`"file"` | `"dir"` | `"missing"` | `"error"`。
/// `"error"` 表示运行时无法判断（权限被拒、非法路径等），前端按「沉默优于错误」
/// 跳过；相对路径基于文档所在目录解析，UNC 网络路径永不查找。
#[tauri::command]
pub async fn check_link_targets(
    document_path: String,
    targets: Vec<String>,
) -> Result<Vec<String>, String> {
    let document_dir = document_dir_of(&document_path);
    let mut results = Vec::with_capacity(targets.len());

    for target in targets {
        let trimmed = target.trim();
        // UNC 网络路径会联系远端主机并可能泄露登录凭据；驱动器相对路径
        // （`C:file.md`）相对应用工作目录，两者都不做文件查找。
        if trimmed.is_empty() || is_unc_path(trimmed) || is_drive_relative_path(trimmed) {
            results.push("error".to_string());
            continue;
        }
        let candidate = if Path::new(trimmed).is_absolute() {
            PathBuf::from(trimmed)
        } else if is_windows_root_relative(trimmed) {
            // `/docs/x.md`：位于文档自身所在的驱动器（与 VMark 行为一致）。
            match document_drive_prefix(&document_path) {
                Some(prefix) => PathBuf::from(format!("{prefix}{trimmed}")),
                None => {
                    results.push("error".to_string());
                    continue;
                }
            }
        } else {
            match &document_dir {
                Some(dir) => dir.join(trimmed.replace('\\', "/")),
                None => {
                    results.push("error".to_string());
                    continue;
                }
            }
        };
        match tokio::fs::metadata(&candidate).await {
            Ok(meta) if meta.is_file() => results.push("file".to_string()),
            Ok(_) => results.push("dir".to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                results.push("missing".to_string())
            }
            // 探测异常（权限、非法路径等）按「无法判断」处理，不误报缺失。
            Err(_) => results.push("error".to_string()),
        }
    }

    Ok(results)
}

/// 把外部图片复制到文档同级的 `.assets` 目录，返回可直接引用的相对路径。
#[tauri::command]
pub async fn import_image_asset(
    source_path: String,
    document_path: String,
    assets_dir: Option<String>,
) -> Result<MediaAssetImport, String> {
    ensure_fs_authorized(&document_path, "导入图片资源")?;
    let source = PathBuf::from(&source_path);
    if !is_image_extension(&source) {
        return Err("仅支持导入图片文件".to_string());
    }
    let source_meta = tokio::fs::metadata(&source)
        .await
        .map_err(|e| format!("无法读取图片文件：{e}"))?;
    if !source_meta.is_file() {
        return Err("图片源不是一个文件".to_string());
    }
    if source_meta.len() > MAX_IMAGE_BYTES {
        return Err("图片文件超过 64MB，请改用外链引用".to_string());
    }

    let (target_dir, folder) = assets_target_dir(&document_path, assets_dir, "图片")?;
    let original_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let safe_name = sanitize_media_file_name(&original_name);
    let source_hash = sha256_file_prefixed(&source).await?;
    let (candidate, reused) =
        reserve_asset_name(&target_dir, &safe_name, &source_hash, "图片").await?;

    tokio::fs::create_dir_all(&target_dir)
        .await
        .map_err(|e| format!("创建图片资源目录失败：{e}"))?;
    let target_path = target_dir.join(&candidate);
    if !reused {
        let mut source_file = tokio::fs::File::open(&source)
            .await
            .map_err(|e| format!("无法打开图片文件：{e}"))?;
        let mut target_file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target_path)
            .await
            .map_err(|e| format!("创建图片资源文件失败（可能已被并发导入）：{e}"))?;
        let copied = tokio::io::copy(&mut source_file, &mut target_file).await;
        if let Err(error) = copied {
            drop(target_file);
            let _ = tokio::fs::remove_file(&target_path).await;
            return Err(format!("复制图片文件失败：{error}"));
        }
        target_file
            .sync_all()
            .await
            .map_err(|e| format!("保存图片文件失败：{e}"))?;
    }

    Ok(MediaAssetImport {
        file_name: candidate.clone(),
        absolute_path: path_without_verbatim_prefix(&target_path),
        relative_path: format!("{folder}/{candidate}"),
        size: source_meta.len(),
    })
}

/// 把剪贴板图片数据直接写进文档同级的 `.assets` 目录，不经过临时文件。
#[tauri::command]
pub async fn import_image_bytes(
    data_base64: String,
    extension: String,
    document_path: String,
    assets_dir: Option<String>,
) -> Result<MediaAssetImport, String> {
    ensure_fs_authorized(&document_path, "导入剪贴板图片")?;
    let extension = extension
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    if !IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Err("不支持的图片格式".to_string());
    }
    if data_base64.len() as u64 > MAX_IMAGE_BYTES * 4 / 3 + 4 {
        return Err("图片超过 64MB，请改用外链引用".to_string());
    }
    let bytes = general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|error| format!("图片数据解析失败：{error}"))?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("图片超过 64MB，请改用外链引用".to_string());
    }

    let (target_dir, folder) = assets_target_dir(&document_path, assets_dir, "图片")?;
    let timestamp = chrono::Local::now().format("%Y%m%d-%H%M%S%.3f");
    let unique = uuid::Uuid::new_v4().simple().to_string();
    let safe_name = sanitize_media_file_name(&format!(
        "粘贴图片-{timestamp}-{}.{extension}",
        &unique[..8]
    ));
    let source_hash = sha256_of(&bytes);
    let (candidate, reused) =
        reserve_asset_name(&target_dir, &safe_name, &source_hash, "图片").await?;

    tokio::fs::create_dir_all(&target_dir)
        .await
        .map_err(|e| format!("创建图片资源目录失败：{e}"))?;
    let target_path = target_dir.join(&candidate);
    if !reused {
        let mut target_file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target_path)
            .await
            .map_err(|e| format!("创建图片文件失败（可能已被并发导入）：{e}"))?;
        use tokio::io::AsyncWriteExt;
        if let Err(error) = target_file.write_all(&bytes).await {
            drop(target_file);
            let _ = tokio::fs::remove_file(&target_path).await;
            return Err(format!("写入图片文件失败：{error}"));
        }
        target_file
            .sync_all()
            .await
            .map_err(|e| format!("保存图片文件失败：{e}"))?;
    }

    Ok(MediaAssetImport {
        file_name: candidate.clone(),
        absolute_path: path_without_verbatim_prefix(&target_path),
        relative_path: format!("{folder}/{candidate}"),
        size: bytes.len() as u64,
    })
}

/// `.assets` 中的图片资源条目：供文档资源面板列表展示与管理。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAssetInfo {
    pub file_name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub size: u64,
    pub modified_at: i64,
}

/// 列出文档同级 `.assets` 目录下的图片资源（文件名/相对路径/绝对路径/大小/修改时间），供资源面板。
/// 目录不存在时返回空列表；引用计数由前端按编辑器内容计算，不在此处读文档。
#[tauri::command]
pub async fn list_image_assets(
    document_path: String,
    assets_dir: Option<String>,
) -> Result<Vec<ImageAssetInfo>, String> {
    ensure_fs_authorized(&document_path, "读取")?;
    let (target_dir, folder) = assets_target_dir(&document_path, assets_dir, "图片")?;
    let mut results: Vec<ImageAssetInfo> = Vec::new();
    let mut entries = match tokio::fs::read_dir(&target_dir).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(results),
        Err(error) => return Err(format!("无法读取图片资源目录：{error}")),
    };
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|error| format!("遍历图片资源目录失败：{error}"))?
    {
        let path = entry.path();
        let meta = match tokio::fs::metadata(&path).await {
            Ok(meta) if meta.is_file() => meta,
            _ => continue,
        };
        if !is_image_extension(&path) {
            continue;
        }
        let file_name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default();
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0);
        results.push(ImageAssetInfo {
            file_name: file_name.clone(),
            relative_path: format!("{folder}/{file_name}"),
            absolute_path: path_without_verbatim_prefix(&path),
            size: meta.len(),
            modified_at,
        });
    }
    results.sort_by(|left, right| left.file_name.cmp(&right.file_name));
    Ok(results)
}

/// 删除图片资源文件。文件名先净化，再规范化校验仍位于资源目录内，防止路径穿越与符号链接越界；
/// 文档内引用清理由前端完成。
#[tauri::command]
pub async fn delete_image_asset(
    document_path: String,
    asset_name: String,
    assets_dir: Option<String>,
) -> Result<(), String> {
    ensure_fs_authorized(&document_path, "删除")?;
    let (target_dir, _folder) = assets_target_dir(&document_path, assets_dir, "图片")?;
    if asset_name.trim().is_empty() {
        return Err("图片资源名称不合法".to_string());
    }
    let safe_name = sanitize_media_file_name(&asset_name);
    let target_path = target_dir.join(&safe_name);
    let canonical_dir = tokio::fs::canonicalize(&target_dir)
        .await
        .map_err(|error| format!("无法解析图片资源目录：{error}"))?;
    let canonical_target = tokio::fs::canonicalize(&target_path)
        .await
        .map_err(|_| "图片资源不存在或无法访问".to_string())?;
    if !canonical_target.starts_with(&canonical_dir) {
        return Err("图片资源路径越界，已拒绝删除".to_string());
    }
    if !is_image_extension(&canonical_target) {
        return Err("仅允许删除图片资源文件".to_string());
    }
    ensure_fs_authorized(&canonical_target.to_string_lossy(), "删除图片资源")?;
    tokio::fs::remove_file(&canonical_target)
        .await
        .map_err(|error| format!("删除图片资源失败：{error}"))?;
    Ok(())
}

/// 无损 WebP 编码（VP8L）：image crate 纯 Rust 实现，无 libwebp C 依赖，跨平台 CI 安全。
/// 要求 Rgba8 像素数据，返回 WebP 文件字节（RIFF....WEBP 容器）。
fn encode_webp_lossless(source: &::image::DynamicImage) -> Result<Vec<u8>, String> {
    use ::image::codecs::webp::WebPEncoder;
    use ::image::ExtendedColorType;
    use std::io::Cursor;
    let rgba = source.to_rgba8();
    let (width, height) = rgba.dimensions();
    let mut buffer = Cursor::new(Vec::new());
    WebPEncoder::new_lossless(&mut buffer)
        .encode(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
        .map_err(|error| format!("WebP 编码失败：{error}"))?;
    Ok(buffer.into_inner())
}

/// 图片资源优化结果：无损 WebP 转换前后的字节对比。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptimizeResult {
    pub original_file_name: String,
    pub webp_file_name: String,
    pub original_size: u64,
    pub webp_size: u64,
    pub saved_bytes: i64,
}

/// 原子写入 WebP：临时文件独占创建并同步后改名替换，拒绝覆盖符号链接或目录。
fn write_webp_atomically(webp_path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write as _;
    if let Ok(metadata) = std::fs::symlink_metadata(webp_path) {
        if metadata.file_type().is_symlink() || !metadata.file_type().is_file() {
            return Err("WebP 目标路径不是普通文件，已拒绝写入".to_string());
        }
    }
    let parent = webp_path
        .parent()
        .ok_or_else(|| "WebP 目标目录无效".to_string())?;
    let file_name = webp_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "WebP 目标文件名无效".to_string())?;
    let temp_path = parent.join(format!(".{file_name}.{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> Result<(), String> {
        let mut temp = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|error| format!("WebP 临时文件创建失败：{error}"))?;
        temp.write_all(bytes)
            .map_err(|error| format!("WebP 临时文件写入失败：{error}"))?;
        temp.sync_all()
            .map_err(|error| format!("WebP 临时文件同步失败：{error}"))?;
        drop(temp);
        std::fs::rename(&temp_path, webp_path)
            .map_err(|error| format!("WebP 资源替换失败：{error}"))
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp_path);
    }
    result
}

/// 将 `.assets` 中的图片资源转为无损 WebP（VP8L），另存为 `<stem>.webp` 并保留原文件。
/// 文件名先净化、再规范化校验仍位于资源目录内，防止路径穿越与符号链接越界；
/// 解码/编码为 CPU 密集，放 spawn_blocking 避免阻塞异步运行时。
#[tauri::command]
pub async fn optimize_image_asset(
    document_path: String,
    asset_name: String,
    assets_dir: Option<String>,
) -> Result<ImageOptimizeResult, String> {
    ensure_fs_authorized(&document_path, "优化")?;
    let (target_dir, _folder) = assets_target_dir(&document_path, assets_dir, "图片")?;
    if asset_name.trim().is_empty() {
        return Err("图片资源名称不合法".to_string());
    }
    let safe_name = sanitize_media_file_name(&asset_name);
    if safe_name.to_ascii_lowercase().ends_with(".webp") {
        return Err("图片已是 WebP 格式，无需优化".to_string());
    }
    let target_path = target_dir.join(&safe_name);
    let canonical_dir = tokio::fs::canonicalize(&target_dir)
        .await
        .map_err(|error| format!("无法解析图片资源目录：{error}"))?;
    let canonical_target = tokio::fs::canonicalize(&target_path)
        .await
        .map_err(|_| "图片资源不存在或无法访问".to_string())?;
    if !canonical_target.starts_with(&canonical_dir) {
        return Err("图片资源路径越界，已拒绝优化".to_string());
    }
    if !is_image_extension(&canonical_target) {
        return Err("仅允许优化图片资源文件".to_string());
    }
    ensure_fs_authorized(&canonical_target.to_string_lossy(), "优化图片资源")?;
    let stem = canonical_target
        .file_stem()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if stem.is_empty() {
        return Err("图片资源名称不合法".to_string());
    }
    let webp_file_name = format!("{stem}.webp");
    let webp_path = canonical_dir.join(&webp_file_name);
    let (original_size, webp_size) = tokio::task::spawn_blocking(move || {
        let decoded =
            ::image::open(&canonical_target).map_err(|error| format!("图片解码失败：{error}"))?;
        let webp_bytes = encode_webp_lossless(&decoded)?;
        let original_size = std::fs::metadata(&canonical_target)
            .map(|meta| meta.len())
            .unwrap_or(0);
        write_webp_atomically(&webp_path, &webp_bytes)?;
        Ok::<(u64, u64), String>((original_size, webp_bytes.len() as u64))
    })
    .await
    .map_err(|error| format!("优化任务失败：{error}"))??;
    Ok(ImageOptimizeResult {
        original_file_name: safe_name,
        webp_file_name,
        original_size,
        webp_size,
        saved_bytes: original_size as i64 - webp_size as i64,
    })
}

#[cfg(test)]
mod image_asset_tests {
    use super::*;

    fn setup_authorized_dir(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("zeditor-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        register_authorized_root(root.to_str().unwrap());
        root
    }

    #[test]
    fn encode_webp_lossless_roundtrips() {
        let img = ::image::DynamicImage::new_rgba8(32, 24);
        let webp = encode_webp_lossless(&img).unwrap();
        assert_eq!(&webp[0..4], b"RIFF");
        assert_eq!(&webp[8..12], b"WEBP");
        let decoded =
            ::image::load(std::io::Cursor::new(webp), ::image::ImageFormat::WebP).unwrap();
        assert_eq!(decoded.width(), 32);
        assert_eq!(decoded.height(), 24);
    }

    #[tokio::test]
    async fn optimize_image_asset_creates_webp_and_preserves_original() {
        let root = setup_authorized_dir("imgopt");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let png_path = assets.join("pic.png");
        ::image::DynamicImage::new_rgba8(64, 48)
            .save(&png_path)
            .unwrap();
        let result = optimize_image_asset(
            doc.to_str().unwrap().to_string(),
            "pic.png".to_string(),
            None,
        )
        .await
        .unwrap();
        assert_eq!(result.original_file_name, "pic.png");
        assert_eq!(result.webp_file_name, "pic.webp");
        assert!(assets.join("pic.webp").exists());
        assert!(png_path.exists());
        assert!(result.webp_size > 0);
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn optimize_image_asset_rejects_already_webp() {
        let root = setup_authorized_dir("imgoptwebp");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        std::fs::write(assets.join("pic.webp"), b"webp").unwrap();
        let result = optimize_image_asset(
            doc.to_str().unwrap().to_string(),
            "pic.webp".to_string(),
            None,
        )
        .await;
        assert!(result.is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn optimize_image_asset_rejects_non_regular_webp_target() {
        let root = setup_authorized_dir("imgoptsafe");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let png_path = assets.join("pic.png");
        ::image::DynamicImage::new_rgba8(8, 8)
            .save(&png_path)
            .unwrap();
        // 在目标位置放一个目录，模拟被不可信内容占用的 <stem>.webp。
        std::fs::create_dir_all(assets.join("pic.webp")).unwrap();
        let result = optimize_image_asset(
            doc.to_str().unwrap().to_string(),
            "pic.png".to_string(),
            None,
        )
        .await;
        assert!(result.is_err(), "非普通文件的 WebP 目标必须被拒绝覆盖");
        assert!(png_path.exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn list_image_assets_returns_only_images_in_assets_dir() {
        let root = setup_authorized_dir("imglist");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("a.png"), b"png").unwrap();
        std::fs::write(assets.join("b.jpg"), b"jpg").unwrap();
        std::fs::write(assets.join("note.txt"), b"text").unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let list = list_image_assets(doc.to_str().unwrap().to_string(), None)
            .await
            .unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|item| item.file_name == "a.png"));
        assert!(list.iter().any(|item| item.file_name == "b.jpg"));
        assert!(list.iter().all(|item| !item.file_name.ends_with(".txt")));
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn list_image_assets_missing_dir_returns_empty() {
        let root = setup_authorized_dir("imgempty");
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let list = list_image_assets(doc.to_str().unwrap().to_string(), None)
            .await
            .unwrap();
        assert!(list.is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn delete_image_asset_removes_existing_file() {
        let root = setup_authorized_dir("imgdel");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let img = assets.join("a.png");
        std::fs::write(&img, b"png").unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        delete_image_asset(doc.to_str().unwrap().to_string(), "a.png".to_string(), None)
            .await
            .unwrap();
        assert!(!img.exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn delete_image_asset_rejects_parent_traversal() {
        let root = setup_authorized_dir("imgtrav");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let result =
            delete_image_asset(doc.to_str().unwrap().to_string(), "..".to_string(), None).await;
        assert!(result.is_err());
        assert!(root.exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn delete_image_asset_missing_file_errors() {
        let root = setup_authorized_dir("imgmiss");
        let assets = root.join(".assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = root.join("note.md");
        std::fs::write(&doc, b"# note").unwrap();
        let result = delete_image_asset(
            doc.to_str().unwrap().to_string(),
            "ghost.png".to_string(),
            None,
        )
        .await;
        assert!(result.is_err());
        let _ = std::fs::remove_dir_all(root);
    }
}

#[tauri::command]
pub async fn copy_fs_item(source: String, destination: String) -> Result<(), String> {
    ensure_fs_authorized(&source, "复制")?;
    ensure_fs_authorized(&destination, "复制")?;
    let src_meta = tokio::fs::symlink_metadata(&source)
        .await
        .map_err(|e| format!("无法读取源文件信息：{e}"))?;
    if src_meta.file_type().is_symlink() {
        return Err("不支持复制符号链接，请复制其指向的实际文件或文件夹。".to_string());
    }
    if !src_meta.is_dir() && !src_meta.is_file() {
        return Err("仅支持复制普通文件或文件夹。".to_string());
    }
    // 目标已存在时拒绝：同路径复制会以截断方式打开目标，把源文件清空。
    if tokio::fs::symlink_metadata(&destination).await.is_ok() {
        return Err("目标位置已存在同名文件或文件夹，未覆盖。".to_string());
    }
    if src_meta.is_dir() {
        // 复制到自身或子目录会无限递归生成嵌套目录。
        let canonical_source = tokio::fs::canonicalize(&source)
            .await
            .map_err(|e| format!("无法解析源路径：{e}"))?;
        let destination_parent = canonicalize_or_parent(&destination)?;
        if destination_parent.starts_with(&canonical_source) {
            return Err("不能把文件夹复制到它自身或其子文件夹中。".to_string());
        }
        copy_dir_recursive(Path::new(&source), Path::new(&destination)).await
    } else {
        copy_file_exclusive(Path::new(&source), Path::new(&destination)).await
    }
}

/// 复制单个普通文件，目标用 `create_new` 创建以拒绝覆盖，并在失败时清理半成品。
async fn copy_file_exclusive(src: &Path, dst: &Path) -> Result<(), String> {
    let mut source = tokio::fs::File::open(src)
        .await
        .map_err(|e| format!("打开源文件失败：{e}"))?;
    let mut target = match tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dst)
        .await
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err("目标位置已存在同名文件或文件夹，未覆盖。".to_string());
        }
        Err(error) => return Err(format!("创建目标文件失败：{error}")),
    };
    let copied = tokio::io::copy(&mut source, &mut target).await;
    if let Err(error) = copied {
        drop(target);
        let _ = tokio::fs::remove_file(dst).await;
        return Err(format!("复制文件失败：{error}"));
    }
    if let Err(error) = target.sync_all().await {
        drop(target);
        let _ = tokio::fs::remove_file(dst).await;
        return Err(format!("刷新目标文件失败：{error}"));
    }
    Ok(())
}

const COPY_MAX_DEPTH: usize = 64;
const COPY_MAX_ENTRIES: u64 = 20_000;

async fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    let mut copied_entries = 0u64;
    copy_dir_recursive_inner(src, dst, 0, &mut copied_entries).await
}

async fn copy_dir_recursive_inner(
    src: &Path,
    dst: &Path,
    depth: usize,
    copied_entries: &mut u64,
) -> Result<(), String> {
    if depth > COPY_MAX_DEPTH {
        return Err(format!("文件夹层级超过 {COPY_MAX_DEPTH} 层，已停止复制。"));
    }
    // create_new 语义：目标目录已存在时直接失败，避免与并发写入混用。
    tokio::fs::create_dir(dst)
        .await
        .map_err(|e| format!("创建目标目录失败（可能已存在）：{e}"))?;
    let mut entries = tokio::fs::read_dir(src)
        .await
        .map_err(|e| format!("读取源目录失败：{e}"))?;
    while let Some(entry) = entries.next_entry().await.map_err(|e| e.to_string())? {
        let src_path = entry.path();
        // 必须用 symlink_metadata / file_type：DirEntry::metadata() 会跟随符号链接，
        // 使原先的 is_symlink() 判断永远为 false。
        let file_type = entry.file_type().await.map_err(|e| e.to_string())?;
        // 跳过符号链接：跟随复制可能造成目录循环或越过授权根复制。
        if file_type.is_symlink() {
            continue;
        }
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            Box::pin(copy_dir_recursive_inner(
                &src_path,
                &dst_path,
                depth + 1,
                copied_entries,
            ))
            .await?;
        } else if file_type.is_file() {
            *copied_entries += 1;
            if *copied_entries > COPY_MAX_ENTRIES {
                return Err(format!("复制条目超过 {COPY_MAX_ENTRIES} 个，已停止复制。"));
            }
            copy_file_exclusive(&src_path, &dst_path)
                .await
                .map_err(|e| {
                    format!("复制文件 {} 失败：{e}", entry.file_name().to_string_lossy())
                })?;
        }
        // FIFO、socket、设备文件等特殊文件类型直接跳过，绝不复制。
    }
    Ok(())
}

static RECENT_FOLDERS_LOCK: Mutex<()> = Mutex::new(());

fn get_recent_folders_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_config_file(app, "recent_folders.json")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFolder {
    pub path: String,
    pub title: String,
    pub last_opened: u64,
}

#[tauri::command]
pub async fn get_recent_folders(app: AppHandle) -> Result<Vec<RecentFolder>, String> {
    let _guard = RECENT_FOLDERS_LOCK
        .lock()
        .map_err(|_| "最近文件夹记录锁已损坏".to_string())?;
    let p = get_recent_folders_path(&app)?;
    Ok(if p.exists() {
        serde_json::from_str(&std::fs::read_to_string(p).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    })
}

#[tauri::command]
pub async fn update_recent_folder(
    app: AppHandle,
    path: String,
    title: String,
) -> Result<Vec<RecentFolder>, String> {
    let _guard = RECENT_FOLDERS_LOCK
        .lock()
        .map_err(|_| "最近文件夹记录锁已损坏".to_string())?;
    let rp = get_recent_folders_path(&app)?;
    let mut recent: Vec<RecentFolder> = if rp.exists() {
        serde_json::from_str(&std::fs::read_to_string(&rp).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    recent.retain(|f| f.path != path);
    recent.insert(
        0,
        RecentFolder {
            path,
            title,
            last_opened: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
        },
    );
    recent.truncate(30);
    std::fs::write(
        &rp,
        serde_json::to_string_pretty(&recent).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(recent)
}

#[tauri::command]
pub async fn remove_recent_folder(
    app: AppHandle,
    path: String,
) -> Result<Vec<RecentFolder>, String> {
    let _guard = RECENT_FOLDERS_LOCK
        .lock()
        .map_err(|_| "最近文件夹记录锁已损坏".to_string())?;
    let rp = get_recent_folders_path(&app)?;
    let mut recent: Vec<RecentFolder> = if rp.exists() {
        serde_json::from_str(&std::fs::read_to_string(&rp).map_err(|e| e.to_string())?)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    recent.retain(|f| f.path != path);
    std::fs::write(
        &rp,
        serde_json::to_string_pretty(&recent).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(recent)
}

/// 清空最近文件夹列表（菜单「清除最近文件夹」）。
#[tauri::command]
pub async fn clear_recent_folders(app: AppHandle) -> Result<(), String> {
    let _guard = RECENT_FOLDERS_LOCK
        .lock()
        .map_err(|_| "最近文件夹记录锁已损坏".to_string())?;
    let rp = get_recent_folders_path(&app)?;
    if rp.exists() {
        std::fs::write(&rp, "[]").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 判断路径是否为目录：拖放接入工作区时区分「文件夹」与「文件」。
#[tauri::command]
pub fn is_directory(path: String) -> Result<bool, String> {
    std::fs::metadata(&path)
        .map(|metadata| metadata.is_dir())
        .map_err(|e| e.to_string())
}

/// 搜索代数：每次发起检索自增一次，用于让旧扫描立刻中止。
/// 没有它时连续输入会叠加多次全盘扫描，把磁盘与 CPU 打满，表现为整个应用卡死。
static WORKSPACE_SEARCH_GENERATION: AtomicU64 = AtomicU64::new(0);
/// 普通检索读盘阶段的耗时上限（替换操作不设限，避免只替换了前缀）。
const WORKSPACE_SEARCH_TIME_BUDGET: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Deserialize)]
pub struct WorkspaceSearchOptions {
    pub roots: Vec<String>,
    pub query: String,
    pub case_sensitive: bool,
    pub use_regex: bool,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub ignore_dirs: Vec<String>,
    pub replace_with: Option<String>,
    #[serde(default)]
    pub apply_replace: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceSearchMatch {
    pub path: String,
    pub line_number: usize,
    pub column: usize,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceSearchDiff {
    pub path: String,
    pub replacements: usize,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceSearchResponse {
    pub matches: Vec<WorkspaceSearchMatch>,
    pub diffs: Vec<WorkspaceSearchDiff>,
    /// 文件名/路径命中的文件（纯内存匹配，不读磁盘，用于「工作区文件」分组）。
    pub files: Vec<String>,
    pub scanned_files: usize,
    pub truncated: bool,
    pub applied: bool,
}

fn is_searchable_workspace_file(path: &Path, extensions: &[String]) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !extensions.is_empty() {
        return extensions.iter().any(|value| {
            value
                .trim_start_matches('.')
                .eq_ignore_ascii_case(&extension)
        });
    }
    matches!(
        extension.as_str(),
        "md" | "markdown"
            | "txt"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "csv"
            | "html"
            | "htm"
            | "xml"
            | "js"
            | "jsx"
            | "ts"
            | "tsx"
            | "css"
            | "rs"
            | "py"
            | "go"
            | "java"
            | "c"
            | "cpp"
            | "h"
    )
}

/// 工作区检索的候选文件（仅元数据，不读内容）。
struct WorkspaceFileEntry {
    path: PathBuf,
    modified: std::time::SystemTime,
}

/// 文件清单缓存：文件名检索与内容检索的候选排序都基于它。
/// 没有缓存时每敲一个字符都要重新遍历整个工作区（实测 14.8 万目录项），
/// 这正是「搜索极慢、整机卡死」的直接原因。
struct WorkspaceFileCache {
    key: String,
    entries: Vec<WorkspaceFileEntry>,
    built: Instant,
    truncated: bool,
}

static WORKSPACE_FILE_CACHE: Mutex<Option<WorkspaceFileCache>> = Mutex::new(None);
/// 缓存有效期：够覆盖一次连续输入，又能在新建文件后较快刷新。
const WORKSPACE_FILE_CACHE_TTL: Duration = Duration::from_secs(10);
/// 普通内容检索的硬预算：文件数上限 + 耗时上限，超限即返回部分结果。
const WORKSPACE_CONTENT_FILE_LIMIT: usize = 1500;
/// 遍历安全上限，防止异常深/异常的目录结构拖垮遍历。
const WORKSPACE_WALK_LIMIT: usize = 400_000;

fn workspace_ignored_dirs(extra: &[String]) -> std::collections::HashSet<String> {
    [".git", "node_modules", "target", "dist", ".idea", ".vscode"]
        .into_iter()
        .map(String::from)
        .chain(extra.iter().map(|value| value.trim().to_string()))
        .collect()
}

fn workspace_file_cache_key(
    roots: &[String],
    extensions: &[String],
    ignore_dirs: &[String],
) -> String {
    format!(
        "{}\u{1}{}\u{1}{}",
        roots.join("\u{2}"),
        extensions.join(","),
        ignore_dirs.join(",")
    )
}

/// 仅遍历元数据收集候选文件；被更新的检索取代时返回 None（不写入缓存）。
fn collect_workspace_files(
    roots: &[String],
    extensions: &[String],
    ignored: &std::collections::HashSet<String>,
    generation: u64,
) -> Option<(Vec<WorkspaceFileEntry>, bool)> {
    let mut pending: Vec<PathBuf> = roots.iter().map(PathBuf::from).collect();
    let mut files = Vec::new();
    let mut seen_dirs = std::collections::HashSet::new();
    let mut seen_files = std::collections::HashSet::new();
    let mut visited = 0usize;
    let mut truncated = false;
    while let Some(path) = pending.pop() {
        visited += 1;
        if visited > WORKSPACE_WALK_LIMIT {
            truncated = true;
            break;
        }
        // 每遍历 512 个节点检查一次代数，避免旧遍历继续占用磁盘。
        if visited.is_multiple_of(512)
            && WORKSPACE_SEARCH_GENERATION.load(Ordering::Relaxed) != generation
        {
            return None;
        }
        let metadata = match std::fs::symlink_metadata(&path) {
            Ok(value) => value,
            Err(_) => continue,
        };
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            // 多个根或重叠根（如父目录 + 子目录）时，每个目录只遍历一次。
            let dir_key = {
                #[cfg(windows)]
                {
                    path.to_string_lossy().to_ascii_lowercase()
                }
                #[cfg(not(windows))]
                {
                    path.to_string_lossy().into_owned()
                }
            };
            if !seen_dirs.insert(dir_key) {
                continue;
            }
            if path
                .file_name()
                .and_then(|value| value.to_str())
                .map(|name| ignored.contains(name))
                .unwrap_or(false)
            {
                continue;
            }
            if let Ok(entries) = std::fs::read_dir(&path) {
                pending.extend(entries.flatten().map(|entry| entry.path()));
            }
            continue;
        }
        if !metadata.is_file()
            || metadata.len() > 5 * 1024 * 1024
            || !is_searchable_workspace_file(&path, extensions)
        {
            continue;
        }
        let file_key = {
            #[cfg(windows)]
            {
                path.to_string_lossy().to_ascii_lowercase()
            }
            #[cfg(not(windows))]
            {
                path.to_string_lossy().into_owned()
            }
        };
        if !seen_files.insert(file_key) {
            continue;
        }
        files.push(WorkspaceFileEntry {
            path,
            modified: metadata.modified().unwrap_or(std::time::UNIX_EPOCH),
        });
    }
    Some((files, truncated))
}

/// 命中缓存则复用，否则重新遍历；返回候选文件与是否为缓存命中。
fn workspace_candidate_files(
    options: &WorkspaceSearchOptions,
    ignored: &std::collections::HashSet<String>,
    generation: u64,
) -> Result<(Vec<WorkspaceFileEntry>, bool, bool), String> {
    let key = workspace_file_cache_key(&options.roots, &options.extensions, &options.ignore_dirs);
    // 批量替换绝不能复用旧清单：10 秒内新建/删除/重命名的文件若不在旧清单里，
    // 会导致部分文件被静默跳过。只读搜索仍可使用缓存加速。
    if !options.apply_replace {
        if let Ok(guard) = WORKSPACE_FILE_CACHE.lock() {
            if let Some(cache) = guard.as_ref() {
                if cache.key == key && cache.built.elapsed() < WORKSPACE_FILE_CACHE_TTL {
                    let entries = cache
                        .entries
                        .iter()
                        .map(|entry| WorkspaceFileEntry {
                            path: entry.path.clone(),
                            modified: entry.modified,
                        })
                        .collect();
                    return Ok((entries, true, cache.truncated));
                }
            }
        }
    }
    let (entries, truncated) =
        match collect_workspace_files(&options.roots, &options.extensions, ignored, generation) {
            Some(value) => value,
            None => return Err("搜索已取消".into()),
        };
    if !options.apply_replace {
        if let Ok(mut guard) = WORKSPACE_FILE_CACHE.lock() {
            *guard = Some(WorkspaceFileCache {
                key,
                entries: entries
                    .iter()
                    .map(|entry| WorkspaceFileEntry {
                        path: entry.path.clone(),
                        modified: entry.modified,
                    })
                    .collect(),
                built: Instant::now(),
                truncated,
            });
        }
    }
    Ok((entries, false, truncated))
}

fn short_workspace_diff(before: &str, after: &str, path: &Path) -> String {
    let before_lines: Vec<_> = before.lines().collect();
    let after_lines: Vec<_> = after.lines().collect();
    let mut output = format!("文件：{}\n", path.display());
    let mut shown = 0usize;
    for (index, (old, new)) in before_lines.iter().zip(after_lines.iter()).enumerate() {
        if old == new {
            continue;
        }
        output.push_str(&format!(
            "第 {} 行\n  原文：{}\n  替换后：{}\n",
            index + 1,
            old,
            new
        ));
        shown += 1;
        if shown >= 8 {
            break;
        }
    }
    if before_lines.len() != after_lines.len() && shown < 8 {
        output.push_str("提示：替换前后行数发生变化。\n");
    }
    output
}

fn workspace_match_column(line: &str, byte_offset: usize) -> usize {
    line[..byte_offset].encode_utf16().count() + 1
}

fn replace_workspace_matches(
    matcher: &regex::Regex,
    original: &str,
    replace_with: &str,
    use_regex: bool,
) -> String {
    if use_regex {
        matcher.replace_all(original, replace_with).into_owned()
    } else {
        matcher
            .replace_all(original, regex::NoExpand(replace_with))
            .into_owned()
    }
}

/// 批量替换中途失败时的尽力回滚：按逆序把已写入文件恢复为替换前内容。
/// 回滚本身失败时无法再恢复，只能由调用方报告原始错误。
fn rollback_applied_replacements(applied: &[(PathBuf, String)]) {
    let handle = tokio::runtime::Handle::current();
    for (path, original) in applied.iter().rev() {
        let _ = handle.block_on(write_file_bytes_atomic_path(path, original.as_bytes()));
    }
}

#[tauri::command]
pub async fn workspace_search(
    options: WorkspaceSearchOptions,
) -> Result<WorkspaceSearchResponse, String> {
    tokio::task::spawn_blocking(move || -> Result<WorkspaceSearchResponse, String> {
        // 先抢占新代数：任何仍在运行的旧扫描都会在下一次循环检查时立即退出。
        let generation = WORKSPACE_SEARCH_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
        let query = options.query.trim().to_string();
        if query.is_empty() {
            return Err("搜索内容不能为空".into());
        }
        if options.roots.is_empty() {
            return Err("请先在资源管理器中打开一个文件夹".into());
        }
        for root in &options.roots {
            ensure_fs_authorized(
                root,
                if options.apply_replace {
                    "批量替换"
                } else {
                    "工作区搜索"
                },
            )?;
        }
        let pattern = if options.use_regex {
            query
        } else {
            regex::escape(&query)
        };
        let matcher = regex::RegexBuilder::new(&pattern)
            .case_insensitive(!options.case_sensitive)
            .multi_line(true)
            .build()
            .map_err(|error| format!("正则表达式无效：{error}"))?;
        let ignored = workspace_ignored_dirs(&options.ignore_dirs);
        // 候选清单（命中缓存时纯内存）：文件名匹配与内容检索排序都基于它。
        let (candidates, _cache_hit, walk_truncated) =
            workspace_candidate_files(&options, &ignored, generation)?;
        if options.apply_replace && walk_truncated {
            return Err(
                "工作区目录项数量超过安全上限，无法保证批量替换覆盖全部文件，已取消本次替换。"
                    .to_string(),
            );
        }
        // 文件名/路径命中：内存匹配，不读磁盘，因此输入即时就能出结果。
        let mut files = Vec::new();
        for entry in &candidates {
            if files.len() >= 200 {
                break;
            }
            let text = entry.path.to_string_lossy();
            if matcher.is_match(&text) {
                files.push(text.to_string());
            }
        }
        // 内容检索的候选顺序：路径命中关键字的文件优先，其次按最近修改时间倒序，
        // 这样「正在编辑 / 近期文件」优先进入预算窗口，而不是被 DFS 顺序随机丢掉。
        let mut ordered = candidates
            .iter()
            .map(|entry| (matcher.is_match(&entry.path.to_string_lossy()), entry))
            .collect::<Vec<_>>();
        ordered.sort_by(|left, right| {
            right
                .0
                .cmp(&left.0)
                .then_with(|| right.1.modified.cmp(&left.1.modified))
        });
        let mut matches = Vec::new();
        let mut diffs = Vec::new();
        let mut scanned_files = 0usize;
        let mut truncated = walk_truncated;
        // 记录已经落盘的原内容；任一步失败时尽力回滚先前写入，避免半替换状态。
        let mut applied_originals: Vec<(PathBuf, String)> = Vec::new();
        // 读盘阶段单独计时：文件清单遍历/缓存构建不应吃掉内容检索的预算。
        let content_started = Instant::now();
        for (_, entry) in ordered {
            // 已被更新的检索取代：立即放弃本次扫描（过期响应会被前端丢弃）。
            // 批量写盘替换（apply_replace）绝不能中途取消，避免留下半替换工作区。
            if !options.apply_replace
                && WORKSPACE_SEARCH_GENERATION.load(Ordering::Relaxed) != generation
            {
                return Err("搜索已取消".into());
            }
            // 普通检索受文件数与耗时双重上限约束，超限返回部分结果；
            // 替换操作不能截断，否则只会替换到工作区的一部分。
            if options.replace_with.is_none()
                && (scanned_files >= WORKSPACE_CONTENT_FILE_LIMIT
                    || content_started.elapsed() > WORKSPACE_SEARCH_TIME_BUDGET)
            {
                truncated = true;
                break;
            }
            let path = &entry.path;
            scanned_files += 1;
            let original = match std::fs::read_to_string(path) {
                Ok(value) => value,
                Err(_) => continue,
            };
            if !truncated {
                for (line_index, line) in original.lines().enumerate() {
                    for found in matcher.find_iter(line) {
                        if matches.len() >= 2000 {
                            truncated = true;
                            break;
                        }
                        matches.push(WorkspaceSearchMatch {
                            path: path.to_string_lossy().to_string(),
                            line_number: line_index + 1,
                            column: workspace_match_column(line, found.start()),
                            line: line.to_string(),
                        });
                    }
                    if truncated {
                        break;
                    }
                }
            }
            if let Some(replace_with) = &options.replace_with {
                let changed =
                    replace_workspace_matches(&matcher, &original, replace_with, options.use_regex);
                if changed != original {
                    let replacements = matcher.find_iter(&original).count();
                    diffs.push(WorkspaceSearchDiff {
                        path: path.to_string_lossy().to_string(),
                        replacements,
                        diff: short_workspace_diff(&original, &changed, path),
                    });
                    if options.apply_replace {
                        // 写入前拒绝符号链接，避免替换工作时绕过边界写到链接目标。
                        let is_symlink = std::fs::symlink_metadata(path)
                            .map(|meta| meta.file_type().is_symlink())
                            .unwrap_or(true);
                        if is_symlink {
                            rollback_applied_replacements(&applied_originals);
                            return Err(format!(
                                "{} 在替换前变成了符号链接或已不可访问，已取消本次替换。",
                                path.display()
                            ));
                        }
                        // 复用统一原子写路径：同一文档保存锁 + 保留权限 + 同目录临时文件 + sync_all + rename。
                        let write_res = tokio::runtime::Handle::current()
                            .block_on(write_file_bytes_atomic_path(path, changed.as_bytes()));
                        if let Err(error) = write_res {
                            rollback_applied_replacements(&applied_originals);
                            return Err(format!("写入 {} 失败：{error}", path.display()));
                        }
                        applied_originals.push((path.clone(), original));
                    }
                }
            }
            // Plain searches can stop once the result cap is reached. Replace
            // operations must keep scanning so "apply" never silently updates
            // only an arbitrary prefix of the workspace.
            if truncated && options.replace_with.is_none() {
                break;
            }
        }
        if options.apply_replace {
            // 批量替换后旧文件清单（mtime/存在性）已失效，清掉 10 秒缓存。
            if let Ok(mut guard) = WORKSPACE_FILE_CACHE.lock() {
                *guard = None;
            }
        }
        Ok(WorkspaceSearchResponse {
            matches,
            diffs,
            files,
            scanned_files,
            truncated,
            applied: options.apply_replace && options.replace_with.is_some(),
        })
    })
    .await
    .map_err(|error| format!("工作区搜索任务异常：{error}"))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSearchResult {
    pub title: String,
    pub url: String,
    pub content: String,
    pub score: Option<f64>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSearchResponse {
    pub provider: String,
    pub query: String,
    pub answer: Option<String>,
    pub results: Vec<WebSearchResult>,
    pub accessed_at: String,
}

#[tauri::command]
pub async fn web_search(
    query: String,
    settings: WebSearchSettings,
) -> Result<WebSearchResponse, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err("搜索关键词不能为空".into());
    }
    if !settings.enabled {
        return Err("请先在设置中启用网络搜索".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("创建搜索客户端失败: {e}"))?;
    let accessed_at = chrono::Local::now().to_rfc3339();

    match settings.provider.as_str() {
        "tavily" => {
            if settings.tavily_api_key.trim().is_empty() {
                return Err("请先填写 Tavily API Key".into());
            }
            let payload = serde_json::json!({
                "query": query,
                "search_depth": settings.tavily_search_depth,
                "include_answer": settings.tavily_include_answer,
                "include_raw_content": false,
                "max_results": settings.tavily_max_results.clamp(1, 20),
            });
            let response = client
                .post("https://api.tavily.com/search")
                .bearer_auth(&settings.tavily_api_key)
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("Tavily 搜索失败: {e}"))?;
            let status = response.status();
            let body: serde_json::Value = response
                .json()
                .await
                .map_err(|e| format!("解析 Tavily 响应失败: {e}"))?;
            if !status.is_success() {
                return Err(format!("Tavily 搜索失败 ({status}): {}", body));
            }
            let results = body["results"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|item| WebSearchResult {
                    title: item["title"].as_str().unwrap_or("").to_string(),
                    url: item["url"].as_str().unwrap_or("").to_string(),
                    content: item["content"].as_str().unwrap_or("").to_string(),
                    score: item["score"].as_f64(),
                    published_at: item["published_date"].as_str().map(ToString::to_string),
                })
                .collect();
            Ok(WebSearchResponse {
                provider: "tavily".into(),
                query,
                answer: body["answer"].as_str().map(ToString::to_string),
                results,
                accessed_at,
            })
        }
        "searxng" => {
            let base = settings.searxng_url.trim().trim_end_matches('/');
            if base.is_empty() {
                return Err("请先填写 SearXNG 地址".into());
            }
            let endpoint = if base.ends_with("/search") {
                base.to_string()
            } else {
                format!("{base}/search")
            };
            let mut request = client.get(endpoint).query(&[
                ("q", query.as_str()),
                ("format", "json"),
                (
                    "language",
                    if settings.searxng_language == "auto" {
                        "all"
                    } else {
                        settings.searxng_language.as_str()
                    },
                ),
                ("categories", settings.searxng_categories.as_str()),
                ("safesearch", &settings.searxng_safesearch.to_string()),
                ("time_range", settings.searxng_time_range.as_str()),
            ]);
            if !settings.searxng_api_key.trim().is_empty() {
                request = request.bearer_auth(&settings.searxng_api_key);
            }
            let response = request
                .send()
                .await
                .map_err(|e| format!("SearXNG 搜索失败: {e}"))?;
            let status = response.status();
            let body: serde_json::Value = response
                .json()
                .await
                .map_err(|e| format!("解析 SearXNG 响应失败: {e}"))?;
            if !status.is_success() {
                return Err(format!("SearXNG 搜索失败 ({status}): {}", body));
            }
            let limit = settings.searxng_max_results.clamp(1, 20) as usize;
            let results = body["results"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .take(limit)
                .map(|item| WebSearchResult {
                    title: item["title"].as_str().unwrap_or("").to_string(),
                    url: item["url"].as_str().unwrap_or("").to_string(),
                    content: item["content"]
                        .as_str()
                        .or_else(|| item["snippet"].as_str())
                        .unwrap_or("")
                        .to_string(),
                    score: item["score"].as_f64(),
                    published_at: item["publishedDate"]
                        .as_str()
                        .or_else(|| item["published_date"].as_str())
                        .map(ToString::to_string),
                })
                .collect();
            Ok(WebSearchResponse {
                provider: "searxng".into(),
                query,
                answer: None,
                results,
                accessed_at,
            })
        }
        _ => Err("不支持的网络搜索服务商".into()),
    }
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP: {}", e))?;
    let current = VERSION.to_string();
    if let Ok(mut slot) = UPDATE_DOWNLOAD_EXPECTATION.lock() {
        *slot = None;
    }
    let resp = match client
        .get("https://api.github.com/repos/zhcx/zeditor/releases/latest")
        .header("User-Agent", "Zeditor")
        .header("Accept", "application/vnd.github.v3+json")
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => resp,
        Ok(resp) => {
            return check_updates_from_atom(
                &client,
                current,
                format!("GitHub API: {}", resp.status()),
            )
            .await
        }
        Err(error) => {
            return check_updates_from_atom(&client, current, format!("GitHub API: {}", error))
                .await
        }
    };
    let rel: serde_json::Value = resp.json().await.map_err(|e| format!("JSON: {}", e))?;
    let latest = rel["tag_name"]
        .as_str()
        .ok_or("GitHub API response is missing tag_name")?
        .trim_start_matches('v')
        .to_string();
    let has_update = compare_versions(&latest, &current)?;

    let selected_asset = rel["assets"].as_array().and_then(|assets| {
        select_release_asset(assets, std::env::consts::OS, std::env::consts::ARCH)
    });
    let asset_download_url = selected_asset
        .and_then(|asset| asset["browser_download_url"].as_str())
        .unwrap_or("")
        .to_string();
    let asset_name = selected_asset
        .and_then(|asset| asset["name"].as_str())
        .unwrap_or("")
        .to_string();
    let asset_size = selected_asset
        .and_then(|asset| asset["size"].as_u64())
        .unwrap_or(0);
    let asset_digest = selected_asset
        .and_then(|asset| asset["digest"].as_str())
        .map(ToString::to_string);
    if let Some(digest) = asset_digest
        .as_deref()
        .and_then(parse_sha256_digest)
        .filter(|_| !asset_download_url.is_empty())
    {
        if let Ok(mut slot) = UPDATE_DOWNLOAD_EXPECTATION.lock() {
            *slot = Some((asset_download_url.clone(), digest));
        }
    }

    Ok(UpdateInfo {
        has_update,
        current_version: current,
        latest_version: latest,
        download_url: rel["html_url"]
            .as_str()
            .unwrap_or("https://github.com/zhcx/zeditor/releases")
            .into(),
        asset_download_url,
        asset_name,
        asset_size,
        asset_digest,
        auto_install_supported: cfg!(target_os = "windows"),
        release_notes: rel["body"].as_str().unwrap_or("暂无更新说明").into(),
        published_at: rel["published_at"].as_str().unwrap_or("").into(),
    })
}

fn select_release_asset<'a>(
    assets: &'a [serde_json::Value],
    target_os: &str,
    target_arch: &str,
) -> Option<&'a serde_json::Value> {
    let matches = |asset: &&serde_json::Value| {
        let name = asset["name"].as_str().unwrap_or("").to_ascii_lowercase();
        match (target_os, target_arch) {
            ("windows", "x86_64") => {
                name.ends_with("_x64-setup.exe") || name.ends_with("_x64_en-us.msi")
            }
            // 通用包（universal-apple-darwin）同时适用于两种芯片。
            ("macos", "aarch64") => {
                name.ends_with("_aarch64.dmg") || name.ends_with("_universal.dmg")
            }
            ("macos", "x86_64") => name.ends_with("_x64.dmg") || name.ends_with("_universal.dmg"),
            ("linux", "x86_64") => {
                name.ends_with("_amd64.appimage")
                    || name.ends_with("_amd64.deb")
                    || name.ends_with("-1.x86_64.rpm")
            }
            _ => false,
        }
    };
    let candidates: Vec<&serde_json::Value> = assets.iter().filter(matches).collect();
    if target_os == "windows" {
        candidates
            .iter()
            .copied()
            .find(|asset| asset["name"].as_str().unwrap_or("").ends_with(".exe"))
            .or_else(|| candidates.first().copied())
    } else {
        candidates.first().copied()
    }
}

async fn check_updates_from_atom(
    client: &reqwest::Client,
    current: String,
    api_error: String,
) -> Result<UpdateInfo, String> {
    let feed = client
        .get("https://github.com/zhcx/zeditor/releases.atom")
        .header("User-Agent", "Zeditor")
        .send()
        .await
        .map_err(|error| format!("{}; Release feed: {}", api_error, error))?;
    if !feed.status().is_success() {
        return Err(format!("{}; Release feed: {}", api_error, feed.status()));
    }

    let latest = extract_latest_tag_from_atom(
        &feed
            .text()
            .await
            .map_err(|error| format!("Release feed body: {}", error))?,
    )?;
    let has_update = compare_versions(&latest, &current)?;
    let download_url = format!("https://github.com/zhcx/zeditor/releases/tag/v{}", latest);

    Ok(UpdateInfo {
        has_update,
        current_version: current,
        latest_version: latest,
        download_url,
        asset_download_url: String::new(),
        asset_name: String::new(),
        asset_size: 0,
        asset_digest: None,
        auto_install_supported: cfg!(target_os = "windows"),
        release_notes: "GitHub API 暂时不可用，已通过 Release feed 检测到该版本。请前往 Release 页面下载安装包。".into(),
        published_at: String::new(),
    })
}

fn extract_latest_tag_from_atom(feed: &str) -> Result<String, String> {
    const TAG_PREFIX: &str = "/releases/tag/";
    let tag_start = feed
        .find(TAG_PREFIX)
        .ok_or("Release feed does not contain a release tag")?
        + TAG_PREFIX.len();
    let tag = feed[tag_start..]
        .split(['\"', '\'', '<', '&'])
        .next()
        .unwrap_or("")
        .trim_start_matches('v');
    if tag.is_empty() {
        return Err("Release feed contains an empty release tag".into());
    }
    tag.split('.').try_for_each(|part| {
        part.parse::<u32>()
            .map(|_| ())
            .map_err(|_| format!("Invalid release tag: {}", tag))
    })?;
    Ok(tag.to_string())
}

fn compare_versions(latest: &str, current: &str) -> Result<bool, String> {
    // 复用 semver crate（已是依赖），替代此前的手写逐段比较。
    let latest = semver::Version::parse(latest).map_err(|e| format!("无效版本号 {latest}：{e}"))?;
    let current =
        semver::Version::parse(current).map_err(|e| format!("无效版本号 {current}：{e}"))?;
    Ok(latest > current)
}

// ── Wiki 链接（Obsidian 双向链接） ───────────────────────────────

/// 扫描 wiki 链接时跳过的目录：与资源管理器 / 工作区搜索保持一致的忽略集合。
fn wiki_ignored_dir(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "target" | "dist" | ".obsidian" | ".trash" | ".idea" | ".vscode"
    )
}

fn ensure_markdown_extension(target: &str) -> String {
    let lower = target.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".markdown") {
        target.to_string()
    } else {
        format!("{target}.md")
    }
}

fn collect_markdown_files(
    root: &Path,
    out: &mut Vec<PathBuf>,
    budget: &mut usize,
    entry_budget: &mut usize,
    depth: usize,
) {
    if depth > 8 || *budget == 0 || *entry_budget == 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        if *budget == 0 || *entry_budget == 0 {
            return;
        }
        *entry_budget -= 1;
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if file_type.is_dir() {
            let name = entry.file_name().to_string_lossy().to_string();
            if wiki_ignored_dir(&name) {
                continue;
            }
            collect_markdown_files(&path, out, budget, entry_budget, depth + 1);
        } else if file_type.is_file() {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.ends_with(".md") || name.ends_with(".markdown") {
                *budget = budget.saturating_sub(1);
                out.push(path);
            }
        }
    }
}

/// 在文档目录与工作区根里按文件名查找笔记；文档目录优先。
fn collect_wiki_files(roots: &[String], document_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut files = Vec::new();
    // 文件数量限制不约束只有图片/空目录的工作区；所有目录项也必须计入预算。
    let mut entry_budget = 30_000usize;
    if let Some(dir) = document_dir {
        let mut local_budget = 400usize;
        collect_markdown_files(dir, &mut files, &mut local_budget, &mut entry_budget, 0);
    }
    let mut budget = 3000usize;
    for root in roots {
        let path = Path::new(root);
        if path.is_dir() {
            collect_markdown_files(path, &mut files, &mut budget, &mut entry_budget, 0);
        }
    }

    let mut seen = std::collections::HashSet::new();
    files.retain(|path| seen.insert(path.clone()));
    files
}

fn wiki_target_variants(target: &str) -> Vec<String> {
    if target.to_ascii_lowercase().ends_with(".md")
        || target.to_ascii_lowercase().ends_with(".markdown")
    {
        vec![target.to_string()]
    } else {
        vec![
            ensure_markdown_extension(target),
            format!("{target}.markdown"),
        ]
    }
}

fn resolve_wiki_path(
    document: &Path,
    target: &str,
    roots: &[String],
    files: &[PathBuf],
) -> Option<PathBuf> {
    let raw_target = target.trim();
    if raw_target.is_empty() {
        return Some(document.to_path_buf());
    }
    // 拦截绝对路径、UNC 路径、驱动器相对路径与 `..` 穿越，防止 Windows 触发外发 SMB 或越出工作区。
    if is_unc_path(raw_target)
        || is_drive_relative_path(raw_target)
        || Path::new(raw_target).is_absolute()
    {
        return None;
    }
    let target = raw_target.replace('\\', "/");
    if target.starts_with('/') || target.split('/').any(|segment| segment == "..") {
        return None;
    }
    let variants = wiki_target_variants(&target);
    let bases = document
        .parent()
        .map(Path::to_path_buf)
        .into_iter()
        .chain(roots.iter().map(PathBuf::from));
    for base in bases {
        let canonical_base = std::fs::canonicalize(&base).ok();
        for variant in &variants {
            let candidate = base.join(variant);
            if candidate.is_file() {
                match (&canonical_base, std::fs::canonicalize(&candidate)) {
                    (Some(root), Ok(resolved)) if resolved.starts_with(root) => {}
                    // canonicalize 失败或越根：fail-closed，绝不返回未经确认的候选。
                    _ => continue,
                }
                return Some(candidate);
            }
        }
    }
    // 显式路径是用户的消歧信息；路径不存在时不能丢掉目录去打开其他同名文件。
    if target.contains('/') {
        return None;
    }
    let local = document.parent();
    for variant in variants {
        let matches: Vec<_> = files
            .iter()
            .filter(|path| {
                let name = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or_default();
                if cfg!(any(windows, target_os = "macos")) {
                    name.eq_ignore_ascii_case(&variant)
                } else {
                    name == variant
                }
            })
            .collect();
        let local_matches: Vec<_> = matches
            .iter()
            .filter(|path| local.is_some_and(|dir| path.starts_with(dir)))
            .collect();
        if local_matches.len() == 1 {
            return Some((**local_matches[0]).clone());
        }
        if local_matches.len() > 1 {
            return None;
        }
        if matches.len() == 1 {
            return Some(matches[0].clone());
        }
        if matches.len() > 1 {
            return None;
        }
    }
    None
}

/// CommonMark 行首缩进：仅统计 ASCII 空格（1 列）与 Tab（4 列），
/// 不把中文全角空格（U+3000，3 字节）误判为 4 列缩进代码块。
fn markdown_ascii_indent(line: &str) -> (usize, &str) {
    let mut cols = 0usize;
    let mut byte_idx = 0usize;
    for byte in line.bytes() {
        match byte {
            b' ' => {
                cols += 1;
                byte_idx += 1;
            }
            b'\t' => {
                cols += 4 - (cols % 4);
                byte_idx += 1;
            }
            _ => break,
        }
    }
    (cols, &line[byte_idx..])
}

/// 把 `[[笔记]]` 解析成绝对路径：文档目录 → 工作区根 → 按文件名递归查找。
#[tauri::command]
pub async fn resolve_wiki_link(
    document_path: String,
    target: String,
    roots: Vec<String>,
) -> Result<Option<String>, String> {
    let target = target.trim().replace('\\', "/");
    if target.is_empty() {
        return Ok(if document_path.is_empty() {
            None
        } else {
            Some(document_path)
        });
    }

    ensure_fs_authorized(&document_path, "解析维基链接")?;
    for root in &roots {
        ensure_fs_authorized(root, "解析维基链接")?;
    }

    tokio::task::spawn_blocking(move || {
        let document = PathBuf::from(&document_path);
        // 常见相对路径无需扫描整个工作区。
        if let Some(path) = resolve_wiki_path(&document, &target, &roots, &[]) {
            return Some(path);
        }
        if target.contains('/') {
            return None;
        }
        let files = collect_wiki_files(&roots, document.parent());
        resolve_wiki_path(&document, &target, &roots, &files)
    })
    .await
    .map(|path| path.map(|value| value.to_string_lossy().to_string()))
    .map_err(|error| error.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct WikiBacklink {
    pub path: String,
    pub title: String,
    pub line: u32,
    pub excerpt: String,
    pub count: u32,
}

/// 从一行文本里取出所有 `[[…]]` 的内部内容。
#[cfg(test)]
fn extract_wiki_links(line: &str) -> Vec<String> {
    markdown_wiki_links(line)
        .into_iter()
        .flat_map(|(_, links)| links)
        .collect()
}

/// 返回可见 Markdown 中的链接及源行号，排除围栏、缩进代码、行内代码、转义和注释。
fn markdown_wiki_links(content: &str) -> Vec<(usize, Vec<String>)> {
    let mut result = Vec::new();
    let mut fence: Option<(u8, usize, usize)> = None;
    let mut code_ticks = 0;
    let mut comment = false;
    let mut source_offset = 0;
    for (index, raw_line) in content.split_inclusive('\n').enumerate() {
        let mut line = raw_line.trim_end_matches(['\r', '\n']);
        let mut line_offset = source_offset;
        source_offset += raw_line.len();
        let mut quote_depth = 0;
        let quote_limit = fence.map(|(_, _, depth)| depth).unwrap_or(usize::MAX);
        while quote_depth < quote_limit {
            let trimmed = line.trim_start_matches(' ');
            let indent = line.len() - trimmed.len();
            if indent > 3 || !trimmed.starts_with('>') {
                break;
            }
            let prefix = indent
                + 1
                + usize::from(
                    trimmed
                        .as_bytes()
                        .get(1)
                        .is_some_and(|byte| *byte == b' ' || *byte == b'\t'),
                );
            line = &line[prefix..];
            line_offset += prefix;
            quote_depth += 1;
        }
        if fence.is_some_and(|(_, _, depth)| quote_depth < depth) {
            fence = None;
        }
        let (indent, trimmed) = markdown_ascii_indent(line);
        if indent <= 3
            && (trimmed.starts_with('`') || trimmed.starts_with('~'))
            && !comment
            && code_ticks == 0
        {
            let marker = trimmed.as_bytes()[0];
            let length = trimmed.bytes().take_while(|byte| *byte == marker).count();
            if let Some((open_marker, open_length, _)) = fence {
                if marker == open_marker
                    && length >= open_length
                    && trimmed[length..].trim().is_empty()
                {
                    fence = None;
                }
                continue;
            }
            if length >= 3 && (marker != b'`' || !trimmed[length..].contains('`')) {
                fence = Some((marker, length, quote_depth));
                continue;
            }
        }
        if fence.is_some() || (indent >= 4 && code_ticks == 0 && !comment) {
            continue;
        }
        let mut visible = String::new();
        let mut cursor = 0;
        while cursor < line.len() {
            let rest = &line[cursor..];
            if comment {
                if let Some(end) = rest.find("-->") {
                    cursor += end + 3;
                    comment = false;
                } else {
                    break;
                }
            } else if code_ticks == 0 && rest.starts_with("<!--") {
                comment = true;
                cursor += 4;
                visible.push(' ');
            } else if rest.starts_with('`') {
                let count = rest.bytes().take_while(|byte| *byte == b'`').count();
                if code_ticks == 0
                    && has_closing_wiki_code_ticks(&content[line_offset + cursor + count..], count)
                {
                    code_ticks = count;
                } else if code_ticks == count {
                    code_ticks = 0;
                }
                cursor += count;
                visible.push(' ');
            } else if code_ticks == 0 && rest.starts_with('\\') {
                cursor += 1;
                if let Some(next) = line[cursor..].chars().next() {
                    cursor += next.len_utf8();
                }
                visible.push(' ');
            } else {
                let next = rest.chars().next().unwrap();
                if code_ticks == 0 {
                    visible.push(next);
                }
                cursor += next.len_utf8();
            }
        }
        let links = extract_visible_wiki_links(&visible);
        if !links.is_empty() {
            result.push((index, links));
        }
    }
    result
}

fn has_closing_wiki_code_ticks(tail: &str, wanted: usize) -> bool {
    for (index, line) in tail.lines().enumerate() {
        if index > 0 && line.trim().is_empty() {
            break;
        }
        let mut rest = line;
        while let Some(start) = rest.find('`') {
            rest = &rest[start..];
            let length = rest.bytes().take_while(|byte| *byte == b'`').count();
            if length == wanted {
                return true;
            }
            rest = &rest[length..];
        }
    }
    false
}

fn extract_visible_wiki_links(line: &str) -> Vec<String> {
    let mut links = Vec::new();
    let mut rest = line;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else {
            break;
        };
        let body = &after[..end];
        if !body.is_empty() && !body.contains(['[', ']']) {
            links.push(body.to_string());
        }
        rest = &after[end + 2..];
    }
    links
}

/// `[[目标#标题|别名]]` 是否指向某个笔记名（不含扩展名、忽略大小写）。
fn wiki_target_matches(body: &str, note_name: &str) -> bool {
    let target = body.split('|').next().unwrap_or(body);
    let target = target
        .split('#')
        .next()
        .unwrap_or(target)
        .trim()
        .replace('\\', "/");
    if target.is_empty() {
        return false;
    }
    let file_name = target
        .rsplit('/')
        .next()
        .unwrap_or(&target)
        .to_ascii_lowercase();
    let stem = file_name
        .strip_suffix(".markdown")
        .or_else(|| file_name.strip_suffix(".md"))
        .unwrap_or(&file_name);
    stem == note_name
}

/// 反向链接：扫描工作区与文档目录，找出链接到当前笔记的 Markdown 文件。
#[tauri::command]
pub async fn find_wiki_backlinks(
    document_path: String,
    roots: Vec<String>,
) -> Result<Vec<WikiBacklink>, String> {
    ensure_fs_authorized(&document_path, "查找反向链接")?;
    for root in &roots {
        ensure_fs_authorized(root, "查找反向链接")?;
    }

    tokio::task::spawn_blocking(move || {
        let document = PathBuf::from(&document_path);
        let Some(note_name) = document
            .file_stem()
            .and_then(|stem| stem.to_str())
            .map(|stem| stem.to_ascii_lowercase())
        else {
            return Vec::new();
        };
        let mut files = collect_wiki_files(&roots, document.parent());
        files.sort();
        files.dedup();
        let document_identity = std::fs::canonicalize(&document).unwrap_or(document.clone());
        let mut backlinks = Vec::new();
        for file in &files {
            if std::fs::canonicalize(file).unwrap_or(file.clone()) == document_identity {
                continue;
            }
            let Ok(metadata) = std::fs::metadata(file) else {
                continue;
            };
            if metadata.len() > 2 * 1024 * 1024 {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(file) else {
                continue;
            };

            let mut first_line = 0u32;
            let mut excerpt = String::new();
            let mut count = 0u32;
            for (index, links) in markdown_wiki_links(&content) {
                let hits = links
                    .iter()
                    .filter(|body| {
                        if !wiki_target_matches(body, &note_name) {
                            return false;
                        }
                        let target = body
                            .split('|')
                            .next()
                            .unwrap_or(body)
                            .split('#')
                            .next()
                            .unwrap_or("")
                            .trim();
                        resolve_wiki_path(file, target, &roots, &files)
                            .and_then(|path| std::fs::canonicalize(path).ok())
                            .is_some_and(|path| path == document_identity)
                    })
                    .count();
                if hits == 0 {
                    continue;
                }
                if count == 0 {
                    first_line = (index + 1) as u32;
                    excerpt = content
                        .lines()
                        .nth(index)
                        .unwrap_or("")
                        .trim()
                        .chars()
                        .take(160)
                        .collect();
                }
                count += hits as u32;
            }
            if count == 0 {
                continue;
            }
            backlinks.push(WikiBacklink {
                path: file.to_string_lossy().to_string(),
                title: file
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_default(),
                line: first_line,
                excerpt,
                count,
            });
        }

        backlinks.sort_by(|left, right| left.path.cmp(&right.path));
        backlinks
    })
    .await
    .map_err(|error| error.to_string())
}

/// Rewrites a link body after the caller has verified — via actual path
/// resolution, not just the basename — that it points at the renamed note.
/// Preserves `#anchor` and `|alias`. On a move (`same_dir == false`),
/// path-form links are skipped and counted because their prefix is stale.
/// Returns `(replacement_text, rewritten_count, skipped_count)`.
fn rewrite_matched_link_body(body: &str, new_stem: &str, same_dir: bool) -> (String, usize, usize) {
    let (target_part, alias) = match body.split_once('|') {
        Some((target, alias)) => (target, Some(alias)),
        None => (body, None),
    };
    let (target, anchor) = match target_part.split_once('#') {
        Some((target, anchor)) => (target, Some(anchor)),
        None => (target_part, None),
    };
    let target_norm = target.trim().replace('\\', "/");
    let file_name = target_norm
        .rsplit('/')
        .next()
        .unwrap_or(&target_norm)
        .to_ascii_lowercase();
    let has_path = target_norm.contains('/');
    if has_path && !same_dir {
        // Cross-directory move: a path-form link's prefix no longer resolves.
        return (format!("[[{}]]", body), 0, 1);
    }
    let ext = if file_name.ends_with(".markdown") {
        ".markdown"
    } else if file_name.ends_with(".md") {
        ".md"
    } else {
        ""
    };
    let dir_prefix = if has_path {
        match target_norm.rfind('/') {
            Some(idx) => &target_norm[..=idx],
            None => "",
        }
    } else {
        ""
    };
    let mut new_body = format!("{}{}{}", dir_prefix, new_stem, ext);
    if let Some(anchor) = anchor {
        new_body.push('#');
        new_body.push_str(anchor);
    }
    if let Some(alias) = alias {
        new_body.push('|');
        new_body.push_str(alias);
    }
    (format!("[[{}]]", new_body), 1, 0)
}

/// Rewrite `[[old]]` to `[[new]]` wiki-link references across Markdown content.
///
/// Mirrors `markdown_wiki_links`' visibility state machine (block-quote prefixes,
/// fenced code, indented code, inline code, HTML comments, backslash escapes) so only
/// *visible* links are rewritten and code/comment/escaped content is never touched.
/// Returns `(new_content, rewritten_count, skipped_path_link_count)`.
#[cfg(test)]
fn rewrite_wiki_links_in_content(
    content: &str,
    old_note_name: &str,
    new_stem: &str,
    same_dir: bool,
) -> (String, usize, usize) {
    if old_note_name.is_empty() {
        return (content.to_string(), 0, 0);
    }
    rewrite_wiki_links_with(content, new_stem, same_dir, |body| {
        wiki_target_matches(body, old_note_name)
    })
}

/// Shared Markdown state machine for wiki-link rewriting. `is_target` decides
/// whether a visible `[[body]]` points at the note being renamed.
fn rewrite_wiki_links_with<F>(
    content: &str,
    new_stem: &str,
    same_dir: bool,
    mut is_target: F,
) -> (String, usize, usize)
where
    F: FnMut(&str) -> bool,
{
    let mut result = String::with_capacity(content.len() + 64);
    let mut fence: Option<(u8, usize, usize)> = None;
    let mut code_ticks = 0usize;
    let mut comment = false;
    let mut source_offset = 0usize;
    let mut rewritten = 0usize;
    let mut skipped = 0usize;

    for raw_line in content.split_inclusive('\n') {
        let body_part = raw_line.trim_end_matches(['\r', '\n']);
        let trailing = &raw_line[body_part.len()..];
        let mut line = body_part;
        let mut line_offset = source_offset;
        source_offset += raw_line.len();

        // Strip block-quote prefixes (mirror markdown_wiki_links), keeping them for output.
        let mut prefix = String::new();
        let mut quote_depth = 0usize;
        let quote_limit = fence.map(|(_, _, depth)| depth).unwrap_or(usize::MAX);
        while quote_depth < quote_limit {
            let trimmed = line.trim_start_matches(' ');
            let indent = line.len() - trimmed.len();
            if indent > 3 || !trimmed.starts_with('>') {
                break;
            }
            let skip = indent
                + 1
                + usize::from(
                    trimmed
                        .as_bytes()
                        .get(1)
                        .is_some_and(|b| *b == b' ' || *b == b'\t'),
                );
            prefix.push_str(&line[..skip]);
            line = &line[skip..];
            line_offset += skip;
            quote_depth += 1;
        }
        if fence.is_some_and(|(_, _, depth)| quote_depth < depth) {
            fence = None;
        }

        // Fenced-code open/close detection (mirror markdown_wiki_links).
        let (indent, trimmed) = markdown_ascii_indent(line);
        let mut fence_action = false;
        if indent <= 3
            && (trimmed.starts_with('`') || trimmed.starts_with('~'))
            && !comment
            && code_ticks == 0
        {
            let marker = trimmed.as_bytes()[0];
            let length = trimmed.bytes().take_while(|b| *b == marker).count();
            if let Some((open_marker, open_length, _)) = fence {
                if marker == open_marker
                    && length >= open_length
                    && trimmed[length..].trim().is_empty()
                {
                    fence = None;
                }
                fence_action = true;
            }
            if !fence_action && length >= 3 && (marker != b'`' || !trimmed[length..].contains('`'))
            {
                fence = Some((marker, length, quote_depth));
                fence_action = true;
            }
        }

        // Fence / indented-code lines: reproduce verbatim, never rewrite inside them.
        let inside_fence_or_code = fence.is_some() || (indent >= 4 && code_ticks == 0 && !comment);
        if fence_action || inside_fence_or_code {
            result.push_str(&prefix);
            result.push_str(line);
            result.push_str(trailing);
            continue;
        }

        // Visible line: mutate character-by-character, copying code/comment/escape verbatim.
        result.push_str(&prefix);
        let mut cursor = 0usize;
        while cursor < line.len() {
            let rest = &line[cursor..];
            if comment {
                if let Some(end) = rest.find("-->") {
                    result.push_str(&rest[..end + 3]);
                    cursor += end + 3;
                    comment = false;
                } else {
                    result.push_str(rest);
                    cursor = line.len();
                }
            } else if code_ticks == 0 && rest.starts_with("<!--") {
                comment = true;
                result.push_str("<!--");
                cursor += 4;
            } else if rest.starts_with('`') {
                let count = rest.bytes().take_while(|byte| *byte == b'`').count();
                if code_ticks == 0
                    && has_closing_wiki_code_ticks(&content[line_offset + cursor + count..], count)
                {
                    code_ticks = count;
                } else if code_ticks == count {
                    code_ticks = 0;
                }
                result.push_str(&rest[..count]);
                cursor += count;
            } else if code_ticks == 0 && rest.as_bytes().first() == Some(&0x5C) {
                // Backslash escape: copy the escape char and the following char verbatim so
                // escaped brackets are not treated as links.
                result.push_str(&rest[..1]);
                cursor += 1;
                if let Some(next) = line[cursor..].chars().next() {
                    result.push(next);
                    cursor += next.len_utf8();
                }
            } else if code_ticks == 0 && rest.starts_with("[[") {
                let after = &rest[2..];
                match after.find("]]") {
                    Some(end) if end > 0 => {
                        let body = &after[..end];
                        let clean = !body
                            .chars()
                            .any(|c| matches!(c, '[' | ']' | '`' | '<' | '>'));
                        if clean {
                            let (replacement, count, skip) = if is_target(body) {
                                rewrite_matched_link_body(body, new_stem, same_dir)
                            } else {
                                (format!("[[{}]]", body), 0, 0)
                            };
                            result.push_str(&replacement);
                            rewritten += count;
                            skipped += skip;
                            cursor += 2 + end + 2;
                        } else {
                            result.push_str("[[");
                            cursor += 2;
                        }
                    }
                    _ => {
                        result.push_str("[[");
                        cursor += 2;
                    }
                }
            } else {
                let next = rest.chars().next().unwrap();
                result.push(next);
                cursor += next.len_utf8();
            }
        }
        result.push_str(trailing);
    }
    (result, rewritten, skipped)
}

/// Result of a wiki-reference update after renaming/moving a note.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WikiReferenceUpdate {
    /// Files whose `[[old]]` references were rewritten (or would be, when `applied` is false).
    pub updated_files: Vec<String>,
    /// Total number of rewritten links.
    pub updated_links: usize,
    /// Path-form links skipped because a cross-directory move would stale their prefix.
    pub skipped_path_links: usize,
    /// Whether the files were actually written (false = dry-run count only).
    pub applied: bool,
}

fn same_fs_identity(left: &Path, right: &Path) -> bool {
    let left = std::fs::canonicalize(left).unwrap_or_else(|_| left.to_path_buf());
    let right = std::fs::canonicalize(right).unwrap_or_else(|_| right.to_path_buf());
    if cfg!(windows) {
        left.to_string_lossy().to_ascii_lowercase() == right.to_string_lossy().to_ascii_lowercase()
    } else {
        left == right
    }
}

/// Whether a wiki-link body actually resolves to `old_path`.
///
/// The rename has usually already happened when this is called, so `old_path`
/// no longer exists: a direct path-form target that points at it must still
/// count (it would be broken after the rename), while a same-named note in a
/// different folder must NOT be rewritten. `files` must include `old_path` so
/// the basename-only resolution rules can still find the pre-rename target.
fn wiki_link_points_to_old(
    source_file: &Path,
    body: &str,
    roots: &[String],
    files: &[PathBuf],
    old_path: &Path,
) -> bool {
    let target = body
        .split('|')
        .next()
        .unwrap_or(body)
        .split('#')
        .next()
        .unwrap_or("")
        .trim();
    if target.is_empty() {
        return false;
    }
    if resolve_wiki_path(source_file, target, roots, files)
        .is_some_and(|resolved| same_fs_identity(&resolved, old_path))
    {
        return true;
    }

    // The direct path branch in resolve_wiki_path requires the candidate to
    // still exist, which is false for the renamed source. Mirror its rules and
    // compare the candidates with the old identity.
    let raw = target.replace('\\', "/");
    if is_unc_path(&raw) || is_drive_relative_path(&raw) || Path::new(&raw).is_absolute() {
        return false;
    }
    if raw.starts_with('/') || raw.split('/').any(|segment| segment == "..") {
        return false;
    }
    let variants = wiki_target_variants(&raw);
    let bases = source_file
        .parent()
        .map(Path::to_path_buf)
        .into_iter()
        .chain(roots.iter().map(PathBuf::from));
    for base in bases {
        for variant in &variants {
            let candidate = base.join(variant);
            if same_fs_identity(&candidate, old_path) {
                return true;
            }
        }
    }
    false
}

/// After renaming/moving a note, batch-rewrite `[[old]]` to `[[new]]` references across the
/// workspace roots. With `apply == false` this only counts (for a confirmation dialog); with
/// `apply == true` it performs compare-and-swap writes via `write_file_bytes_atomic_if_unchanged`.
/// Only links that actually resolve to the renamed note are rewritten; visible links inside
/// code blocks, inline code, comments and escapes are preserved verbatim.
#[tauri::command]
pub async fn update_wiki_references(
    old_path: String,
    new_path: String,
    roots: Vec<String>,
    apply: bool,
) -> Result<WikiReferenceUpdate, String> {
    ensure_fs_authorized(&old_path, "更新维基引用")?;
    ensure_fs_authorized(&new_path, "更新维基引用")?;
    for root in &roots {
        ensure_fs_authorized(root, "更新维基引用")?;
    }
    let join_result = tokio::task::spawn_blocking(move || {
        let old = PathBuf::from(&old_path);
        let new = PathBuf::from(&new_path);
        let new_stem = new
            .file_stem()
            .and_then(|stem| stem.to_str())
            .ok_or_else(|| "New path has no valid file name".to_string())?;
        let same_dir = old
            .parent()
            .zip(new.parent())
            .is_some_and(|(left, right)| same_fs_identity(left, right));
        let mut files = collect_wiki_files(&roots, new.parent());
        files.sort();
        files.dedup();
        // The rename has already removed `old`; include it so basename-based
        // resolution can still decide whether a `[[old]]` link pointed here.
        let mut resolution_files = files.clone();
        resolution_files.push(old.clone());
        resolution_files.sort();
        resolution_files.dedup();
        let mut changed: Vec<(PathBuf, String, String)> = Vec::new();
        let mut updated_links = 0usize;
        let mut skipped = 0usize;
        for file in &files {
            let metadata = match std::fs::metadata(file) {
                Ok(metadata) => metadata,
                Err(_) => continue,
            };
            if metadata.len() > 2 * 1024 * 1024 {
                continue;
            }
            let content = match std::fs::read_to_string(file) {
                Ok(content) => content,
                Err(_) => continue,
            };
            let (new_content, count, skip) =
                rewrite_wiki_links_with(&content, new_stem, same_dir, |body| {
                    wiki_link_points_to_old(file, body, &roots, &resolution_files, &old)
                });
            if new_content == content {
                continue;
            }
            if count > 0 {
                changed.push((file.clone(), new_content, content));
                updated_links += count;
            }
            skipped += skip;
        }
        Ok::<(Vec<(PathBuf, String, String)>, usize, usize), String>((
            changed,
            updated_links,
            skipped,
        ))
    })
    .await
    .map_err(|error| error.to_string())?;
    let (changed, updated_links, skipped) = join_result?;

    let mut updated_files = Vec::new();
    if apply {
        // `(path, original content, written content)` for best-effort rollback.
        let mut applied: Vec<(String, String, String)> = Vec::new();
        for (path, content, original) in &changed {
            let path_str = path.to_string_lossy().to_string();
            ensure_fs_authorized(&path_str, "更新维基引用")?;
            // Compare against the disk content we read above: `original`.
            let expected = crate::file_version::FileVersion::from_bytes(original.as_bytes());
            let write_result =
                write_file_bytes_atomic_if_unchanged(&path_str, content.as_bytes(), &expected)
                    .await;
            let rollback = |applied: &[(String, String, String)]| {
                let applied = applied.to_vec();
                async move {
                    for (path, original, written) in applied.into_iter().rev() {
                        let expected =
                            crate::file_version::FileVersion::from_bytes(written.as_bytes());
                        let _ = write_file_bytes_atomic_if_unchanged(
                            &path,
                            original.as_bytes(),
                            &expected,
                        )
                        .await;
                    }
                }
            };
            match write_result {
                Ok(true) => {
                    applied.push((path_str.clone(), original.clone(), content.clone()));
                    updated_files.push(path_str);
                }
                Ok(false) => {
                    rollback(&applied).await;
                    return Err(format!(
                        "{path_str} 在更新期间被其他程序修改，已取消本次维基引用更新。"
                    ));
                }
                Err(error) => {
                    rollback(&applied).await;
                    return Err(format!("写入 {path_str} 失败：{error}"));
                }
            }
        }
    } else {
        updated_files = changed
            .iter()
            .map(|(path, _, _)| path.to_string_lossy().to_string())
            .collect();
    }
    Ok(WikiReferenceUpdate {
        updated_files,
        updated_links,
        skipped_path_links: skipped,
        applied: apply,
    })
}

#[cfg(test)]
mod wiki_link_tests {
    use super::{
        collect_markdown_files, ensure_markdown_extension, extract_wiki_links, find_wiki_backlinks,
        resolve_wiki_link, rewrite_wiki_links_in_content, wiki_target_matches,
    };

    #[test]
    fn rewrites_wiki_links_preserving_anchor_and_alias() {
        let (out, count, skipped) = rewrite_wiki_links_in_content(
            "见 [[Note]] 和 [[Note#heading|alias]] 和 [[Other]].",
            "note",
            "Note-new",
            true,
        );
        assert_eq!(count, 2);
        assert_eq!(skipped, 0);
        assert!(out.contains("[[Note-new]]"));
        assert!(out.contains("[[Note-new#heading|alias]]"));
        assert!(out.contains("[[Other]]"));
        assert!(!out.contains("[[Note]]"));
    }

    #[test]
    fn rewrites_path_links_when_same_dir() {
        let (out, count, _) = rewrite_wiki_links_in_content(
            "Link [[folder/Note]] and [[folder/Note.md]].",
            "note",
            "Note-new",
            true,
        );
        assert_eq!(count, 2);
        assert!(out.contains("[[folder/Note-new]]"));
        assert!(out.contains("[[folder/Note-new.md]]"));
    }

    #[test]
    fn skips_path_links_when_moved() {
        let (out, count, skipped) = rewrite_wiki_links_in_content(
            "Link [[Note]] and [[folder/Note]].",
            "note",
            "Note-new",
            false,
        );
        assert_eq!(count, 1);
        assert_eq!(skipped, 1);
        assert!(out.contains("[[Note-new]]"));
        assert!(out.contains("[[folder/Note]]"));
    }

    #[test]
    fn does_not_rewrite_inside_code_blocks() {
        let content = "```\n[[Note]]\n```\n[[Note]]";
        let (out, count, _) = rewrite_wiki_links_in_content(content, "note", "Note-new", true);
        assert_eq!(count, 1);
        assert!(out.contains("```\n[[Note]]\n```"));
        assert!(out.contains("\n[[Note-new]]"));
    }

    #[test]
    fn does_not_rewrite_inside_inline_code() {
        let (out, count, _) = rewrite_wiki_links_in_content(
            "Inline `[[Note]]` code and [[Note]].",
            "note",
            "Note-new",
            true,
        );
        assert_eq!(count, 1);
        assert!(out.contains("`[[Note]]`"));
        assert!(out.contains("[[Note-new]]"));
    }

    #[test]
    fn rewrites_inside_blockquote_and_skips_fenced_code() {
        let content = "> ~~~md\n> [[Note]]\n> ~~~\n> [[Note]]";
        let (out, count, _) = rewrite_wiki_links_in_content(content, "note", "Note-new", true);
        assert_eq!(count, 1);
        assert!(out.contains("> ~~~md\n> [[Note]]\n> ~~~"));
        assert!(out.contains("> [[Note-new]]"));
    }

    #[test]
    fn does_not_rewrite_escaped_links() {
        let backslash = char::from(0x5Cu8);
        let escaped = format!("{}[[Note]]", backslash);
        let content = format!("Escaped {} and [[Note]].", escaped);
        let (out, count, _) = rewrite_wiki_links_in_content(&content, "note", "Note-new", true);
        assert_eq!(count, 1);
        assert!(out.contains(&escaped));
        assert!(out.contains("[[Note-new]]"));
    }

    #[test]
    fn preserves_blockquote_prefix_and_trailing_newline() {
        let (out, count, _) =
            rewrite_wiki_links_in_content("> [[Note]] in quote\n", "note", "Note-new", true);
        assert_eq!(count, 1);
        assert_eq!(out, "> [[Note-new]] in quote\n");
    }

    #[test]
    fn parses_wiki_targets_with_anchors_and_aliases() {
        assert!(wiki_target_matches("笔记#标题|别名", "笔记"));
        assert!(wiki_target_matches("folder/笔记.md", "笔记"));
        assert!(!wiki_target_matches("另一篇", "笔记"));
        assert_eq!(extract_wiki_links("见 [[A]] 和 [[B#C]]"), vec!["A", "B#C"]);
        assert!(extract_wiki_links("`[[示例]]` 和 \\[[转义]]").is_empty());
        assert_eq!(extract_wiki_links("an unmatched ` marker [[A]]"), vec!["A"]);
        assert!(extract_wiki_links("`multi\n[[示例]]\nline`").is_empty());
        assert_eq!(
            extract_wiki_links("> ~~~md\n> [[示例]]\n> ~~~\n> [[A]]"),
            vec!["A"]
        );
    }

    #[test]
    fn adds_markdown_extension_once() {
        assert_eq!(ensure_markdown_extension("笔记"), "笔记.md");
        assert_eq!(ensure_markdown_extension("笔记.md"), "笔记.md");
        assert_eq!(
            ensure_markdown_extension("notes/笔记.MARKDOWN"),
            "notes/笔记.MARKDOWN"
        );
    }

    #[tokio::test]
    async fn resolves_relative_and_workspace_notes() {
        let root = std::env::temp_dir().join(format!("zeditor-wiki-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("notes")).unwrap();
        std::fs::write(root.join("notes/目标.md"), "# 目标\n").unwrap();
        std::fs::write(root.join("current.md"), "# 当前\n\n[[目标]]\n").unwrap();
        super::register_authorized_root(&root.to_string_lossy());

        let resolved = resolve_wiki_link(
            root.join("current.md").to_string_lossy().into(),
            "目标".into(),
            vec![root.to_string_lossy().into()],
        )
        .await
        .unwrap();
        assert_eq!(
            std::fs::canonicalize(resolved.unwrap()).unwrap(),
            std::fs::canonicalize(root.join("notes/目标.md")).unwrap()
        );

        let backlinks = find_wiki_backlinks(
            root.join("notes/目标.md").to_string_lossy().into(),
            vec![root.to_string_lossy().into()],
        )
        .await
        .unwrap();
        assert_eq!(backlinks.len(), 1);
        assert_eq!(backlinks[0].line, 3);
        assert!(backlinks[0].excerpt.contains("[[目标]]"));

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn resolves_markdown_extension_without_discarding_explicit_directories() {
        let root = std::env::temp_dir().join(format!("zeditor-wiki-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("notes")).unwrap();
        std::fs::write(root.join("notes/Long.markdown"), "# Long\n").unwrap();
        std::fs::write(root.join("notes/Other.md"), "# Other\n").unwrap();
        super::register_authorized_root(&root.to_string_lossy());
        let source = root.join("current.md").to_string_lossy().into_owned();
        let roots = vec![root.to_string_lossy().into_owned()];
        let resolved = resolve_wiki_link(source.clone(), "Long".into(), roots.clone())
            .await
            .unwrap();
        assert!(
            resolved.is_some(),
            "bare note names must also find .markdown files"
        );
        assert_eq!(
            resolve_wiki_link(source, "missing/Other".into(), roots)
                .await
                .unwrap(),
            None
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn backlinks_respect_target_paths_and_exclude_code() {
        let root = std::env::temp_dir().join(format!("zeditor-wiki-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("a")).unwrap();
        std::fs::create_dir_all(root.join("b")).unwrap();
        std::fs::write(root.join("a/Note.md"), "# A\n").unwrap();
        std::fs::write(root.join("b/Note.md"), "# B\n").unwrap();
        std::fs::write(root.join("source.md"), "[[a/Note]]\n`[[b/Note]]`\n```md\n[[b/Note]]\n```\n    [[b/Note]]\n<!-- [[b/Note]] -->\n\\[[b/Note]]\n").unwrap();
        super::register_authorized_root(&root.to_string_lossy());
        let roots = vec![root.to_string_lossy().into_owned()];
        let actual = find_wiki_backlinks(
            root.join("b/Note.md").to_string_lossy().into_owned(),
            roots.clone(),
        )
        .await
        .unwrap();
        assert!(
            actual.is_empty(),
            "another folder's target and code examples are not incoming links: {actual:?}"
        );
        let valid =
            find_wiki_backlinks(root.join("a/Note.md").to_string_lossy().into_owned(), roots)
                .await
                .unwrap();
        assert_eq!(valid.len(), 1);
        assert_eq!(valid[0].count, 1);
        assert_eq!(valid[0].line, 1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn duplicate_bare_names_require_context_or_an_explicit_path() {
        let root = std::env::temp_dir().join(format!("zeditor-wiki-test-{}", uuid::Uuid::new_v4()));
        for dir in ["a", "b"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
            std::fs::write(root.join(dir).join("Note.md"), "# Note").unwrap();
        }
        super::register_authorized_root(&root.to_string_lossy());
        let roots = vec![root.to_string_lossy().into_owned()];
        assert_eq!(
            resolve_wiki_link(
                root.join("source.md").to_string_lossy().into_owned(),
                "Note".into(),
                roots.clone()
            )
            .await
            .unwrap(),
            None
        );
        let local = resolve_wiki_link(
            root.join("a/source.md").to_string_lossy().into_owned(),
            "Note".into(),
            roots,
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(
            std::fs::canonicalize(local).unwrap(),
            std::fs::canonicalize(root.join("a/Note.md")).unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn scanning_non_markdown_files_consumes_the_directory_entry_budget() {
        let root = std::env::temp_dir().join(format!("zeditor-wiki-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        for index in 0..20 {
            std::fs::write(root.join(format!("{index}.txt")), "text").unwrap();
        }
        let mut files = Vec::new();
        let mut file_budget = 100;
        let mut entry_budget = 5;
        collect_markdown_files(&root, &mut files, &mut file_budget, &mut entry_budget, 0);
        assert_eq!(entry_budget, 0);
        assert_eq!(file_budget, 100);
        assert!(files.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn wiki_commands_reject_paths_outside_authorized_roots() {
        let root =
            std::env::temp_dir().join(format!("zeditor-wiki-unauth-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("Note.md"), "# Note\n").unwrap();
        std::fs::write(root.join("current.md"), "[[Note]]\n").unwrap();

        let error = resolve_wiki_link(
            root.join("current.md").to_string_lossy().into_owned(),
            "Note".into(),
            vec![root.to_string_lossy().into_owned()],
        )
        .await
        .expect_err("unauthorized wiki link resolution must be rejected");
        assert!(error.contains("出于安全考虑"), "{error}");

        let error = find_wiki_backlinks(
            root.join("Note.md").to_string_lossy().into_owned(),
            vec![root.to_string_lossy().into_owned()],
        )
        .await
        .expect_err("unauthorized backlink scan must be rejected");
        assert!(error.contains("出于安全考虑"), "{error}");

        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn wiki_reference_update_rewrites_only_links_that_resolve_to_the_renamed_note() {
        let root =
            std::env::temp_dir().join(format!("zeditor-wiki-rename-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("a")).unwrap();
        std::fs::create_dir_all(root.join("b")).unwrap();
        std::fs::write(root.join("a/Note.md"), "# A\n").unwrap();
        std::fs::write(root.join("b/Note.md"), "# B\n").unwrap();
        std::fs::write(root.join("source.md"), "[[a/Note]] [[b/Note]] [[Note]]\n").unwrap();
        super::register_authorized_root(&root.to_string_lossy());

        let roots = vec![root.to_string_lossy().into_owned()];
        let old = root.join("a/Note.md").to_string_lossy().into_owned();
        let new = root
            .join("a/Note-renamed.md")
            .to_string_lossy()
            .into_owned();
        std::fs::rename(&old, &new).unwrap();
        // 重命名后的笔记自身也可能保留指向旧名的自引用。
        std::fs::write(&new, "# A\n[[a/Note]]\n").unwrap();

        let preview = super::update_wiki_references(old.clone(), new.clone(), roots.clone(), false)
            .await
            .unwrap();
        assert_eq!(preview.updated_links, 2);
        assert_eq!(preview.updated_files.len(), 2);
        // 预览不得落盘。
        assert_eq!(
            std::fs::read_to_string(root.join("source.md")).unwrap(),
            "[[a/Note]] [[b/Note]] [[Note]]\n"
        );

        let applied = super::update_wiki_references(old, new, roots, true)
            .await
            .unwrap();
        assert!(applied.applied);
        assert_eq!(applied.updated_links, 2);

        let source = std::fs::read_to_string(root.join("source.md")).unwrap();
        assert_eq!(source, "[[a/Note-renamed]] [[b/Note]] [[Note]]\n");
        // 同名不同目录的文件，以及名字有歧义的裸链接，都不应被误改。
        assert_eq!(
            std::fs::read_to_string(root.join("b/Note.md")).unwrap(),
            "# B\n"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("a/Note-renamed.md")).unwrap(),
            "# A\n[[a/Note-renamed]]\n"
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod update_tests {
    use super::{extract_latest_tag_from_atom, validate_update_download, Settings};

    #[test]
    fn typography_preferences_survive_and_old_settings_receive_defaults() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["appearance"]["ui_font_size"] = serde_json::json!(18);
        value["appearance"]["letter_spacing"] = serde_json::json!(1.2);
        let saved: Settings = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(saved.appearance.ui_font_size, 18);
        assert_eq!(saved.appearance.letter_spacing, 1.2);
        value["appearance"]
            .as_object_mut()
            .unwrap()
            .remove("ui_font_size");
        value["appearance"]
            .as_object_mut()
            .unwrap()
            .remove("letter_spacing");
        let old: Settings = serde_json::from_value(value).unwrap();
        assert_eq!(old.appearance.ui_font_size, 13);
        assert_eq!(old.appearance.letter_spacing, 0.6);
    }

    #[tokio::test]
    async fn encoded_file_commands_round_trip_and_failed_conversion_preserves_file() {
        let temp = std::env::temp_dir();
        let root = temp.join(format!("zeditor-encoding-test-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir(&root).await.unwrap();
        super::register_authorized_root(&root.to_string_lossy());
        let path = root.join("note.md");
        let text = "中文 😀";
        for encoding in ["utf-8-bom", "utf-16le-bom", "utf-16be", "gb18030"] {
            super::save_file_content(
                path.to_string_lossy().into(),
                text.into(),
                Some(encoding.into()),
            )
            .await
            .unwrap();
            let decoded =
                super::read_text_document(path.to_string_lossy().into(), Some(encoding.into()))
                    .await
                    .unwrap();
            assert_eq!(decoded.content, text);
            assert_eq!(decoded.encoding, encoding);
            let bytes = tokio::fs::read(&path).await.unwrap();
            let base64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes);
            let memory = super::decode_text_document(base64.clone(), Some(encoding.into()))
                .await
                .unwrap();
            assert_eq!(memory.content, text);
            assert_eq!(memory.encoding, encoding);
            super::save_file_bytes(path.to_string_lossy().into(), base64)
                .await
                .unwrap();
            assert_eq!(tokio::fs::read(&path).await.unwrap(), bytes);
        }
        let before = tokio::fs::read(&path).await.unwrap();
        assert!(super::save_file_content(
            path.to_string_lossy().into(),
            text.into(),
            Some("gbk".into())
        )
        .await
        .is_err());
        assert_eq!(tokio::fs::read(&path).await.unwrap(), before);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        assert_eq!(root.parent(), Some(temp.as_path()));
        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[test]
    fn display_settings_round_trip_and_legacy_defaults() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        let display_switches = [
            "readable_line_length",
            "fold_headings",
            "fold_indentation",
            "indent_guides",
            "show_view_state_button",
        ];
        let editor = value["editor"].as_object_mut().unwrap();
        editor.remove("line_width");
        for name in display_switches {
            editor.remove(name);
        }
        let restored: Settings = serde_json::from_value(value).unwrap();
        let mut saved = serde_json::to_value(restored).unwrap();
        assert_eq!(saved["editor"]["line_width"], 80);
        for name in display_switches {
            assert_eq!(saved["editor"][name], true);
            saved["editor"][name] = serde_json::json!(false);
        }
        saved["editor"]["line_width"] = serde_json::json!(65);
        let saved =
            serde_json::to_value(serde_json::from_value::<Settings>(saved).unwrap()).unwrap();
        assert_eq!(saved["editor"]["line_width"], 65);
        for name in display_switches {
            assert_eq!(saved["editor"][name], false);
        }
    }

    #[test]
    fn frontend_feature_switches_survive_settings_round_trip() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["workflow"] = serde_json::json!({
            "render_in_preview": false,
            "preserve_format": false,
        });
        value["editor"]["inline_popups"] = serde_json::json!(false);
        value["ai"]["proofread_with_ai"] = serde_json::json!(false);
        let restored: Settings = serde_json::from_value(value).unwrap();
        let saved = serde_json::to_value(restored).unwrap();
        assert_eq!(saved["workflow"]["render_in_preview"], false);
        assert_eq!(saved["workflow"]["preserve_format"], false);
        assert_eq!(saved["editor"]["inline_popups"], false);
        assert_eq!(saved["ai"]["proofread_with_ai"], false);
    }

    #[test]
    fn old_settings_default_new_feature_switches_to_enabled() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value.as_object_mut().unwrap().remove("workflow");
        value["editor"]
            .as_object_mut()
            .unwrap()
            .remove("inline_popups");
        value["ai"]
            .as_object_mut()
            .unwrap()
            .remove("proofread_with_ai");
        let saved =
            serde_json::to_value(serde_json::from_value::<Settings>(value).unwrap()).unwrap();
        assert_eq!(saved["workflow"]["render_in_preview"], true);
        assert_eq!(saved["workflow"]["preserve_format"], true);
        assert_eq!(saved["editor"]["inline_popups"], true);
        assert_eq!(saved["ai"]["proofread_with_ai"], true);
    }

    #[tokio::test]
    async fn save_replaces_the_complete_file_without_truncating_open_readers() {
        use tokio::io::AsyncReadExt;
        let root = std::env::temp_dir().join(format!("zeditor-save-test-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&root).await.unwrap();
        let path = root.join("note.md");
        tokio::fs::write(&path, "original").await.unwrap();
        let mut reader = tokio::fs::File::open(&path).await.unwrap();
        super::write_utf8_text_file(path.to_str().unwrap(), "updated")
            .await
            .unwrap();
        let mut original = String::new();
        reader.read_to_string(&mut original).await.unwrap();
        drop(reader);
        let saved = tokio::fs::read_to_string(&path).await.unwrap();
        let entries = std::fs::read_dir(&root).unwrap().count();
        tokio::fs::remove_dir_all(&root).await.unwrap();
        assert_eq!(original, "original");
        assert_eq!(saved, "updated");
        assert_eq!(entries, 1, "保存后不应残留临时文件");
    }

    #[test]
    fn editor_input_engine_survives_settings_round_trip() {
        for engine in ["editContext", "textarea"] {
            let mut value = serde_json::to_value(Settings::default()).unwrap();
            value["editor"]["input_engine"] = serde_json::json!(engine);
            value["editor"]["pin_toolbar"] = serde_json::json!(true);
            let restored: Settings = serde_json::from_value(value).unwrap();
            let saved = serde_json::to_value(restored).unwrap();
            assert_eq!(saved["editor"]["input_engine"], engine);
            assert_eq!(saved["editor"]["pin_toolbar"], true);
        }
    }

    #[test]
    fn old_editor_settings_default_to_native_input() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["editor"]
            .as_object_mut()
            .unwrap()
            .remove("input_engine");
        let restored: Settings = serde_json::from_value(value).unwrap();
        assert_eq!(
            serde_json::to_value(restored).unwrap()["editor"]["input_engine"],
            "editContext"
        );
    }

    #[test]
    fn old_settings_without_agent_configuration_receive_safe_defaults() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value.as_object_mut().unwrap().remove("agent");
        let restored: Settings = serde_json::from_value(value).unwrap();
        assert!(!restored.agent.enabled);
        assert_eq!(restored.agent.backend, "claude_code");
        assert_eq!(restored.agent.backends.len(), 3);
    }

    #[test]
    fn settings_without_webdav_use_defaults() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value.as_object_mut().unwrap().remove("webdav");
        let restored: Settings = serde_json::from_value(value).unwrap();
        assert!(!restored.webdav.enabled);
        assert_eq!(restored.webdav.remote_root, "/Zeditor");
    }

    #[test]
    fn extracts_the_first_release_tag_from_an_atom_feed() {
        let feed = r#"
            <feed>
              <entry><link href="https://github.com/zhcx/zeditor/releases/tag/v0.3.7" /></entry>
              <entry><link href="https://github.com/zhcx/zeditor/releases/tag/v0.3.6" /></entry>
            </feed>
        "#;

        assert_eq!(extract_latest_tag_from_atom(feed).unwrap(), "0.3.7");
    }

    #[test]
    fn accepts_only_safe_installers_from_this_projects_releases() {
        assert!(validate_update_download(
            "https://github.com/zhcx/zeditor/releases/download/v0.3.7/Zeditor_0.3.7_x64-setup.exe",
            "Zeditor_0.3.7_x64-setup.exe",
        )
        .is_ok());
        assert!(validate_update_download(
            "http://github.com/zhcx/zeditor/releases/download/v1/app.exe",
            "app.exe"
        )
        .is_err());
        assert!(validate_update_download("https://example.com/app.exe", "app.exe").is_err());
        assert!(validate_update_download(
            "https://github.com/other/repo/releases/download/v1/app.exe",
            "app.exe"
        )
        .is_err());
        assert!(validate_update_download(
            "https://github.com/zhcx/zeditor/releases/download/v1/app.exe",
            "..\\app.exe"
        )
        .is_err());
        assert!(validate_update_download(
            "https://github.com/zhcx/zeditor/releases/download/v1/app.zip",
            "app.zip"
        )
        .is_err());
    }
}

#[cfg(test)]
mod workspace_search_tests {
    use super::{
        is_workspace_file, replace_workspace_matches, workspace_match_column, workspace_search,
        WorkspaceSearchOptions,
    };

    #[test]
    fn explorer_keeps_source_and_configuration_files_visible() {
        for name in [
            "main.ts",
            "Component.tsx",
            "Cargo.toml",
            "Dockerfile",
            ".gitignore",
            ".env.local",
            "query.sql",
        ] {
            assert!(is_workspace_file(name), "{name}");
        }
    }

    #[test]
    fn literal_replacements_preserve_dollar_signs() {
        let matcher = regex::Regex::new("price").unwrap();
        assert_eq!(
            replace_workspace_matches(&matcher, "price", "$10", false),
            "$10"
        );
    }

    #[test]
    fn regex_replacements_still_expand_capture_groups() {
        let matcher = regex::Regex::new("(price)").unwrap();
        assert_eq!(
            replace_workspace_matches(&matcher, "price", "$1 list", true),
            "price list"
        );
    }

    #[test]
    fn columns_match_javascript_utf16_offsets() {
        let line = "中😀target";
        assert_eq!(
            workspace_match_column(line, line.find("target").unwrap()),
            4
        );
    }

    #[tokio::test]
    async fn capped_results_do_not_partially_apply_workspace_replacements() {
        let root = std::env::temp_dir().join(format!("zeditor-search-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).expect("create search fixture");
        super::register_authorized_root(&root.to_string_lossy());
        let content = "needle\n".repeat(1_100);
        let first = root.join("first.md");
        let second = root.join("second.md");
        std::fs::write(&first, &content).expect("write first fixture");
        std::fs::write(&second, &content).expect("write second fixture");

        let response = workspace_search(WorkspaceSearchOptions {
            roots: vec![root.to_string_lossy().into_owned()],
            query: "needle".into(),
            case_sensitive: true,
            use_regex: false,
            extensions: vec!["md".into()],
            ignore_dirs: Vec::new(),
            replace_with: Some("replaced".into()),
            apply_replace: true,
        })
        .await
        .expect("workspace replacement succeeds");

        assert!(response.truncated);
        assert!(response.applied);
        assert_eq!(response.diffs.len(), 2);
        assert!(!std::fs::read_to_string(&first)
            .expect("read first result")
            .contains("needle"));
        assert!(!std::fs::read_to_string(&second)
            .expect("read second result")
            .contains("needle"));
        std::fs::remove_dir_all(root).ok();
    }
}

#[cfg(test)]
mod link_check_tests {
    #[cfg(target_os = "windows")]
    use super::document_drive_prefix;
    use super::{is_drive_relative_path, is_unc_path, is_windows_root_relative, Settings};

    #[test]
    fn unc_and_drive_relative_paths_are_rejected() {
        assert!(is_unc_path(r"\\server\share\a.md"));
        assert!(is_unc_path("//server/share/a.md"));
        assert!(!is_unc_path("docs/a.md"));
        assert!(is_drive_relative_path("C:file.md"));
        assert!(!is_drive_relative_path("C:\\file.md"));
        assert!(!is_drive_relative_path("C:/file.md"));
        assert!(!is_drive_relative_path("src/a.md"));
    }

    #[test]
    fn windows_root_relative_paths_map_to_document_drive() {
        assert!(is_windows_root_relative("/docs/a.md"));
        assert!(is_windows_root_relative("\\docs\\a.md"));
        assert!(!is_windows_root_relative("//server/share"));
        assert!(!is_windows_root_relative("./a.md"));
        #[cfg(target_os = "windows")]
        {
            assert_eq!(
                document_drive_prefix("D:\\notes\\a.md").as_deref(),
                Some("D:")
            );
            assert_eq!(document_drive_prefix(r"\\server\share\a.md"), None);
        }
    }

    #[test]
    fn old_settings_default_to_link_check_enabled() {
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        value["editor"]
            .as_object_mut()
            .unwrap()
            .remove("check_local_links");
        let restored: Settings = serde_json::from_value(value).unwrap();
        assert_eq!(
            serde_json::to_value(restored).unwrap()["editor"]["check_local_links"],
            true
        );
    }
}

/// 由 Rust 侧 check_for_updates 从 GitHub Release 元数据缓存的期望摘要。
/// 渲染进程不能自行提供/绕过该摘要：只能对同一下载地址使用刚查到的 SHA-256。
static UPDATE_DOWNLOAD_EXPECTATION: Mutex<Option<(String, String)>> = Mutex::new(None);
/// 最近一次下载成功、但尚未被 finalize_update_install 消费的安装包（规范化路径）。
static PENDING_UPDATE_INSTALLER: Mutex<Option<PathBuf>> = Mutex::new(None);

fn parse_sha256_digest(value: &str) -> Option<String> {
    let hex = value.trim().strip_prefix("sha256:")?.trim();
    if hex.len() == 64 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Some(hex.to_ascii_lowercase())
    } else {
        None
    }
}

fn validate_update_download(download_url: &str, file_name: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(download_url).map_err(|_| "更新下载地址无效".to_string())?;
    let valid_release = url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.path().starts_with("/zhcx/zeditor/releases/download/")
        && url.query().is_none()
        && url.fragment().is_none();
    if !valid_release {
        return Err("更新安装包必须来自 Zeditor 的 GitHub Release".into());
    }

    let path = Path::new(file_name);
    let safe_name = !file_name.is_empty()
        && path.file_name().and_then(|value| value.to_str()) == Some(file_name)
        && !file_name.contains(['/', '\\', ':']);
    let supported = path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("exe") || extension.eq_ignore_ascii_case("msi")
        });
    if !safe_name || !supported {
        return Err("更新安装包文件名无效，仅支持安全的 .exe 或 .msi 文件".into());
    }

    Ok(url)
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    file_name: String,
    asset_size: Option<u64>,
) -> Result<String, String> {
    const MAX_UPDATE_BYTES: u64 = 1024 * 1024 * 1024;
    let download_url = validate_update_download(&download_url, &file_name)?;
    let expected_digest =
        {
            let slot = UPDATE_DOWNLOAD_EXPECTATION
                .lock()
                .map_err(|_| "更新校验状态已损坏，请重启应用".to_string())?;
            match slot.as_ref() {
                Some((url, digest)) if url == download_url.as_str() => digest.clone(),
                _ => return Err(
                    "未获取到该更新包的 SHA-256 校验信息，已拒绝自动安装；请重新检查更新后再试。"
                        .into(),
                ),
            }
        };
    let temp_dir = std::env::temp_dir().join("zeditor_update");
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时目录失败: {}", e))?;
    let installer_path = temp_dir.join(&file_name);
    let part_path = temp_dir.join(format!("{}.{}.part", file_name, uuid::Uuid::new_v4()));
    if let Ok(mut slot) = PENDING_UPDATE_INSTALLER.lock() {
        *slot = None;
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .connect_timeout(Duration::from_secs(15))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("更新下载重定向次数过多");
            }
            let url = attempt.url();
            let host = url.host_str().unwrap_or("").to_ascii_lowercase();
            let allowed = matches!(
                host.as_str(),
                "github.com"
                    | "objects.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            );
            if url.scheme() != "https" || !allowed {
                attempt.error("更新下载被重定向到不受信任的地址")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| format!("HTTP: {}", e))?;

    // 下载到唯一临时文件，只有大小与 SHA-256 都校验通过才原子改名为最终安装包；
    // 任一步失败都清理临时文件，避免留下未验证的 half-written 可执行文件。
    let download_result: Result<u64, String> = async {
        use sha2::{Digest, Sha256};
        let resp = client
            .get(download_url)
            .header("User-Agent", "Zeditor")
            .send()
            .await
            .map_err(|e| format!("下载请求失败: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("下载失败: HTTP {}", resp.status()));
        }
        let total_size = resp.content_length().unwrap_or(0);
        if total_size > MAX_UPDATE_BYTES {
            return Err("更新安装包超过 1 GiB 安全限制".into());
        }

        let mut downloaded: u64 = 0;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&part_path)
            .map_err(|e| format!("创建临时文件失败: {}", e))?;
        let mut hasher = Sha256::new();
        let mut stream = resp.bytes_stream();
        use futures_util::StreamExt;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("下载数据失败: {}", e))?;
            std::io::Write::write_all(&mut file, &chunk)
                .map_err(|e| format!("写入文件失败: {}", e))?;
            hasher.update(&chunk);
            downloaded += chunk.len() as u64;
            if downloaded > MAX_UPDATE_BYTES {
                return Err("更新安装包超过 1 GiB 安全限制".into());
            }
            let progress = if total_size > 0 {
                ((downloaded as f64 / total_size as f64) * 100.0) as u32
            } else {
                0
            };
            app.emit(
                "update-download-progress",
                serde_json::json!({
                    "downloaded": downloaded,
                    "total": total_size,
                    "progress": progress,
                }),
            )
            .ok();
        }
        file.sync_all()
            .map_err(|e| format!("保存更新包失败: {}", e))?;
        drop(file);

        // 下载完整性：与 Release 元数据声明的 asset_size 一致（如已知）。
        if let Some(expected) = asset_size.filter(|value| *value > 0) {
            if downloaded != expected {
                return Err(format!(
                    "更新包大小校验失败：期望 {expected} 字节，实际 {downloaded} 字节"
                ));
            }
        }
        let actual = hex::encode(hasher.finalize());
        if actual != expected_digest {
            return Err("更新包 SHA-256 校验失败，文件可能被篡改或下载不完整，已拒绝安装。".into());
        }
        Ok(downloaded)
    }
    .await;
    if let Err(error) = download_result {
        let _ = std::fs::remove_file(&part_path);
        return Err(error);
    }
    if installer_path.exists() {
        std::fs::remove_file(&installer_path).map_err(|e| format!("清理旧安装包失败: {}", e))?;
    }
    std::fs::rename(&part_path, &installer_path).map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("保存安装包失败: {}", e)
    })?;

    let installer = installer_path.to_string_lossy().to_string();
    if let Ok(mut slot) = PENDING_UPDATE_INSTALLER.lock() {
        *slot = std::fs::canonicalize(&installer_path).ok();
    }
    // 只通知前端；安装与退由前端在保存未落盘内容后调用
    // finalize_update_install 触发。此前在 emit 之后立即启动安装器并
    // process::exit，事件尚未送达前端，未保存的编辑会直接丢失。
    app.emit(
        "update-download-complete",
        serde_json::json!({ "path": &installer }),
    )
    .ok();
    Ok(installer)
}

/// 前端确认（保存未落盘内容）后调用：启动更新安装器并退出应用。
#[tauri::command]
pub async fn finalize_update_install(app: AppHandle, installer_path: String) -> Result<(), String> {
    // 校验安装包位于受控临时目录且扩展名合法，防止任意路径执行。
    let canonical =
        std::fs::canonicalize(&installer_path).map_err(|e| format!("无法访问安装包：{e}"))?;
    let update_dir = std::env::temp_dir().join("zeditor_update");
    let update_dir = std::fs::canonicalize(&update_dir).unwrap_or(update_dir);
    if !canonical.starts_with(&update_dir) {
        return Err("安装包路径无效".into());
    }
    {
        let mut slot = PENDING_UPDATE_INSTALLER
            .lock()
            .map_err(|_| "更新安装状态已损坏，请重启应用".to_string())?;
        if slot.as_deref() != Some(canonical.as_path()) {
            return Err("安装包不是本次应用内下载的更新文件，已拒绝执行".into());
        }
        // 一次性消费：完成校验后立即清空，避免被重复调用。
        *slot = None;
    }
    let lower = canonical.to_string_lossy().to_ascii_lowercase();
    if !(lower.ends_with(".exe") || lower.ends_with(".msi")) {
        return Err("仅支持 .exe 或 .msi 安装包".into());
    }

    // Launch the installer directly. `cmd /c start` is unreliable when the
    // path contains spaces and can leave the update UI appearing unresponsive.
    #[cfg(target_os = "windows")]
    {
        // 剥离 `\\?\` 扩展前缀，避免 msiexec.exe /i 无法打开安装包（错误 1619）。
        let installer = path_without_verbatim_prefix(&canonical);
        let mut command = if lower.ends_with(".msi") {
            let system_root = std::env::var_os("SystemRoot")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
            let mut command =
                std::process::Command::new(system_root.join("System32").join("msiexec.exe"));
            command.args(["/i", &installer]);
            command
        } else {
            std::process::Command::new(&installer)
        };
        command
            .spawn()
            .map_err(|e| format!("启动安装程序失败: {}", e))?;
        // 退出应用，安装程序才能替换文件。
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = &app;
        Err("自动安装仅支持 Windows".to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LinkPreviewInfo {
    pub exists: bool,
    pub title: String,
    pub snippet: String,
    pub is_markdown: bool,
}

/// 预览悬浮卡片数据：本地链接指向的文件是否存在，并读取标题 / 开头摘要。
/// 只读取 Markdown / 文本类文件的前若干字符用于摘要，避免大文件一次性载入。
#[tauri::command]
pub async fn link_preview(path: String) -> Result<LinkPreviewInfo, String> {
    ensure_fs_authorized(&path, "读取本地链接预览")?;
    tokio::task::spawn_blocking(move || link_preview_blocking(path))
        .await
        .map_err(|error| format!("链接预览任务异常：{error}"))?
}

fn link_preview_blocking(path: String) -> Result<LinkPreviewInfo, String> {
    let target = PathBuf::from(&path);
    let default_title = target
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("")
        .to_string();

    if is_unc_path(&path) || is_drive_relative_path(&path) {
        return Ok(LinkPreviewInfo {
            exists: false,
            title: default_title,
            snippet: String::new(),
            is_markdown: false,
        });
    }

    let Ok(meta) = std::fs::metadata(&target) else {
        return Ok(LinkPreviewInfo {
            exists: false,
            title: default_title,
            snippet: String::new(),
            is_markdown: false,
        });
    };
    if !meta.is_file() {
        return Ok(LinkPreviewInfo {
            exists: false,
            title: default_title,
            snippet: String::new(),
            is_markdown: false,
        });
    }

    let ext = target
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_markdown = matches!(
        ext.as_str(),
        "md" | "mkd" | "markdown" | "rmd" | "mdx" | "txt" | "text" | "log"
    );

    let mut title = default_title;
    let mut snippet = String::new();

    if is_markdown {
        // 使用 Read::take 严格限读前 24KB，防止大文件 OOM。
        if let Ok(file) = std::fs::File::open(&target) {
            use std::io::Read;
            let mut bytes = Vec::with_capacity(24_000);
            if file.take(24_000).read_to_end(&mut bytes).is_ok() {
                let slice = &bytes[..bytes.len().min(24_000)];
                let content = String::from_utf8_lossy(slice);
                let mut heading_found = false;
                for raw in content.lines() {
                    let line = raw.trim();
                    if line.is_empty() {
                        continue;
                    }
                    if line.starts_with('#') {
                        if !heading_found {
                            let text = line.trim_start_matches('#').trim();
                            if !text.is_empty() {
                                title = text.to_string();
                            }
                            heading_found = true;
                        }
                        continue;
                    }
                    if line.starts_with("```") || line.starts_with("~~~") || line.starts_with('|') {
                        continue;
                    }
                    if snippet.is_empty() {
                        let trimmed: String = line.chars().take(180).collect();
                        snippet = trimmed;
                    }
                    if heading_found && !snippet.is_empty() {
                        break;
                    }
                }
            }
        }
    }

    Ok(LinkPreviewInfo {
        exists: true,
        title,
        snippet,
        is_markdown,
    })
}

// =============================================================================
// 远程图片安全下载（docx 导出）：SSRF 防护下沉到 Rust 出口。
//
// 前端 docxImages.ts 只能挡住明显的本地字面量，无法防御 DNS rebinding 与
// 「公网跳内网」的重定向。这里在 Rust 侧完成：解析主机 → 拒绝私网/回环/链路
// 本地/云元数据等地址 → 将连接钉到已校验的 IP（钉住解析结果，杜绝 rebinding）
// → 手动跟随最多 5 跳重定向且每跳重新校验 → 限制大小与类型 → 以 data URL 返回。
// =============================================================================

const MAX_REMOTE_IMAGE_BYTES: usize = 20 * 1024 * 1024;

/// 判断一个 IP 是否属于禁止访问的本地 / 内网 / 保留地址段。
pub(crate) fn is_blocked_remote_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_multicast()
                || octets[0] == 0
                || (octets[0] == 100 && (64..=127).contains(&octets[1]))
                || (octets[0] == 192 && octets[1] == 0 && octets[2] == 0)
                || (octets[0] == 198 && (octets[1] == 18 || octets[1] == 19))
                || (octets[0] == 198 && octets[1] == 51 && octets[2] == 100)
                || (octets[0] == 203 && octets[1] == 0 && octets[2] == 113)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_blocked_remote_ip(IpAddr::V4(v4));
            }
            let segments = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segments[0] & 0xfe00) == 0xfc00 // fc00::/7 唯一本地地址
                || (segments[0] & 0xffc0) == 0xfe80 // fe80::/10 链路本地
        }
    }
}

/// 校验远程图片 URL 的协议、用户信息与主机名语义（不涉及 DNS 解析）。
fn validate_remote_image_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "远程图片地址无效。".to_string())?;
    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("远程图片仅支持 http/https 地址。".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("远程图片地址不允许包含用户信息。".into());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "远程图片地址缺少主机名。".to_string())?;
    let host_lower = host.trim_end_matches('.').to_ascii_lowercase();
    if host_lower.is_empty() {
        return Err("远程图片地址缺少主机名。".into());
    }
    const BLOCKED_SUFFIXES: [&str; 4] = [".localhost", ".local", ".internal", ".home.arpa"];
    if host_lower == "localhost"
        || BLOCKED_SUFFIXES
            .iter()
            .any(|suffix| host_lower.ends_with(suffix))
    {
        return Err("已拒绝访问本地/内网远程图片地址。".into());
    }
    if let Ok(ip) = host_lower.parse::<std::net::IpAddr>() {
        if is_blocked_remote_ip(ip) {
            return Err("已拒绝访问本地/内网远程图片地址。".into());
        }
    }
    Ok(url)
}

/// 解析主机名并确认所有解析结果均为公网地址，返回第一个可用 IP。
async fn resolve_public_image_ip(host: &str, port: u16) -> Result<std::net::IpAddr, String> {
    let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| "无法解析远程图片主机名。".to_string())?
        .collect();
    if addrs.is_empty() {
        return Err("无法解析远程图片主机名。".to_string());
    }
    for addr in &addrs {
        if is_blocked_remote_ip(addr.ip()) {
            return Err("已拒绝访问本地/内网远程图片地址。".to_string());
        }
    }
    Ok(addrs[0].ip())
}

enum RemoteImageOutcome {
    Redirect(reqwest::Url),
    Image { mime: String, bytes: Vec<u8> },
}

async fn fetch_remote_image_once(url: reqwest::Url) -> Result<RemoteImageOutcome, String> {
    let host = url
        .host_str()
        .ok_or_else(|| "远程图片地址缺少主机名。".to_string())?
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "远程图片地址缺少端口。".to_string())?;
    // 先解析成公网 IP，再把连接钉到该 IP，DNS rebinding 无从下手。
    let ip = resolve_public_image_ip(&host, port).await?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .resolve(&host, std::net::SocketAddr::new(ip, port))
        .build()
        .map_err(|_| "无法创建图片下载客户端。".to_string())?;

    let response = client
        .get(url.clone())
        .header(reqwest::header::ACCEPT, "image/*,*/*;q=0.8")
        .send()
        .await
        .map_err(|error| format!("远程图片下载失败：{error}"))?;

    let status = response.status();
    if status.is_redirection() {
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| "远程图片重定向缺少地址。".to_string())?;
        let next = url
            .join(location)
            .map_err(|_| "远程图片重定向地址无效。".to_string())?;
        return Ok(RemoteImageOutcome::Redirect(next));
    }
    if !status.is_success() {
        return Err(format!("远程图片下载失败（HTTP {}）。", status.as_u16()));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !mime.starts_with("image/") {
        return Err("远程地址返回的不是图片。".to_string());
    }

    let mut bytes: Vec<u8> = Vec::new();
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| format!("读取远程图片失败：{error}"))?;
        if bytes.len() + chunk.len() > MAX_REMOTE_IMAGE_BYTES {
            return Err("远程图片超过 20 MiB。".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }

    Ok(RemoteImageOutcome::Image { mime, bytes })
}

/// 安全下载远程图片并返回 data URL，供 docx 导出内联使用。
#[tauri::command]
pub async fn fetch_remote_image(url: String) -> Result<String, String> {
    let mut current = validate_remote_image_url(&url)?;
    for _ in 0..5 {
        match fetch_remote_image_once(current.clone()).await? {
            RemoteImageOutcome::Image { mime, bytes } => {
                let encoded = general_purpose::STANDARD.encode(&bytes);
                return Ok(format!("data:{mime};base64,{encoded}"));
            }
            RemoteImageOutcome::Redirect(next) => {
                current = validate_remote_image_url(next.as_str())?;
            }
        }
    }
    Err("远程图片重定向次数过多。".to_string())
}

#[cfg(test)]
mod remote_image_ssrf_tests {
    use super::*;
    use std::net::IpAddr;

    fn blocked(raw: &str) -> bool {
        is_blocked_remote_ip(raw.parse::<IpAddr>().unwrap())
    }

    #[test]
    fn blocks_loopback_private_and_metadata() {
        for raw in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.5.4",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "::1",
            "::",
            "fc00::1",
            "fe80::1",
        ] {
            assert!(blocked(raw), "{raw} 应被拦截");
        }
    }

    #[test]
    fn allows_public_addresses() {
        for raw in [
            "8.8.8.8",
            "1.1.1.1",
            "93.184.216.34",
            "2606:4700:4700::1111",
        ] {
            assert!(!blocked(raw), "{raw} 不应被拦截");
        }
    }

    #[test]
    fn rejects_local_and_private_urls() {
        assert!(validate_remote_image_url("http://127.0.0.1/a.png").is_err());
        assert!(validate_remote_image_url("http://localhost/a.png").is_err());
        assert!(validate_remote_image_url("http://foo.internal/a.png").is_err());
        assert!(validate_remote_image_url("ftp://example.com/a.png").is_err());
        assert!(validate_remote_image_url("http://user:pass@example.com/a.png").is_err());
        assert!(validate_remote_image_url("https://example.com/a.png").is_ok());
    }
}

#[cfg(test)]
mod single_file_authorization_tests {
    use super::*;

    #[test]
    fn os_opened_file_grants_exactly_that_file_only() {
        let root =
            std::env::temp_dir().join(format!("zeditor-single-file-auth-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let opened = root.join("opened.md");
        let sibling = root.join("sibling.md");
        std::fs::write(&opened, b"# opened").unwrap();
        std::fs::write(&sibling, b"# sibling").unwrap();

        // 未登记的单个文件既不在根目录白名单，也没有被操作系统/对话框交给应用。
        assert!(ensure_fs_authorized(opened.to_str().unwrap(), "读取").is_err());
        assert!(ensure_fs_authorized(sibling.to_str().unwrap(), "读取").is_err());

        authorize_os_opened_file(opened.to_str().unwrap());

        assert!(ensure_fs_authorized(opened.to_str().unwrap(), "读取").is_ok());
        assert!(
            ensure_fs_authorized(sibling.to_str().unwrap(), "读取").is_err(),
            "登记单个文件不能顺带授权同目录其他文件"
        );
        assert!(
            ensure_fs_authorized(root.to_str().unwrap(), "读取").is_err(),
            "登记单个文件不能把整个目录变成授权根"
        );
        let _ = std::fs::remove_dir_all(root);
    }
}
