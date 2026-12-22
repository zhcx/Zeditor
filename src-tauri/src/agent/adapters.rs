use super::{
    process,
    types::{AgentApprovalMode, AgentBackendId},
};
#[cfg(windows)]
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::process::Command;

pub struct AdapterLaunch {
    pub command: Command,
    pub protocol: AdapterProtocol,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdapterProtocol {
    ClaudeJson,
    CodexAppServer,
    OpenCodeJson,
    PiRpc,
    DshJson,
}

pub struct AdapterLaunchConfig<'a> {
    pub backend: AgentBackendId,
    pub executable: &'a Path,
    pub cwd: &'a Path,
    pub prompt: &'a str,
    pub model: Option<&'a str>,
    pub profile: Option<&'a str>,
    pub reasoning_effort: Option<&'a str>,
    pub context_paths: &'a [PathBuf],
    pub approval_mode: AgentApprovalMode,
    pub read_only: bool,
    /// DSH headless 没有实时审批通道；只有经过显式确认的「完全访问」才允许
    /// 以 danger-full-access 启动，否则一律收敛到 workspace-write。
    pub dsh_full_access_confirmed: bool,
    pub backend_session_id: Option<&'a str>,
    pub permission_bridge: Option<(&'a Path, &'a Path)>,
}

/// Windows 下剥离 `\\?\` 与 `\\?\UNC\` 扩展前缀，避免 cmd.exe 或子进程不识别 verbatim cwd。
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{stripped}"))
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    use super::*;

    #[cfg(windows)]
    #[test]
    fn claude_hook_command_does_not_pass_cmd_metacharacters_to_shell() {
        let exe = Path::new(r"C:\Users\a%b\claude.exe");
        let dir = Path::new(r"C:\Temp\req&x\o'brien");
        let command = super::claude_hook_command(exe, dir);
        assert!(command.contains("-EncodedCommand"));
        assert!(!command.contains('%'));
        let encoded = command.rsplit(' ').next().unwrap();
        let bytes = BASE64.decode(encoded).unwrap();
        let units: Vec<u16> = bytes
            .chunks(2)
            .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        let script = String::from_utf16(&units).unwrap();
        assert_eq!(
            script,
            r"& 'C:\Users\a%b\claude.exe' --agent-permission-hook 'C:\Temp\req&x\o''brien'"
        );
    }
}

pub fn build_launch(config: AdapterLaunchConfig<'_>) -> Result<AdapterLaunch, String> {
    let AdapterLaunchConfig {
        backend,
        executable,
        cwd,
        prompt,
        model,
        profile,
        reasoning_effort,
        context_paths,
        approval_mode,
        read_only,
        dsh_full_access_confirmed,
        backend_session_id,
        permission_bridge,
    } = config;
    let mut command = process::tokio_executable_command(executable)?;
    let clean_cwd = strip_windows_verbatim_prefix(cwd);
    command
        .current_dir(&clean_cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let protocol = match backend {
        AgentBackendId::ClaudeCode => {
            command.args([
                "-p",
                "--output-format",
                "stream-json",
                "--input-format",
                "text",
                "--verbose",
            ]);
            command.args([
                "--permission-mode",
                if read_only {
                    "plan"
                } else if approval_mode == AgentApprovalMode::AllowAllSession {
                    "bypassPermissions"
                } else {
                    "manual"
                },
            ]);
            if let Some(value) = model.filter(|value| !value.is_empty()) {
                command.args(["--model", value]);
            }
            if let Some(value) = profile.filter(|value| !value.is_empty()) {
                command.args(["--agent", value]);
            }
            if let Some(value) = reasoning_effort.filter(|value| !value.is_empty()) {
                command.args(["--effort", value]);
            }
            if let Some(value) = backend_session_id.filter(|value| !value.is_empty()) {
                command.args(["--resume", value]);
            }
            if let Some((exe, request_dir)) = permission_bridge {
                let hook_command = claude_hook_command(exe, request_dir);
                let settings = json!({
                    "hooks": {
                        "PreToolUse": [{
                            "matcher": "Bash|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch|mcp__.*",
                            "hooks": [{"type": "command", "command": hook_command, "timeout": 86400}]
                        }]
                    }
                });
                let settings_path = request_dir.join("claude-settings.json");
                std::fs::create_dir_all(request_dir)
                    .map_err(|error| format!("无法创建 Claude Code 审批配置目录：{error}"))?;
                std::fs::write(
                    &settings_path,
                    serde_json::to_vec(&settings).map_err(|error| error.to_string())?,
                )
                .map_err(|error| format!("无法写入 Claude Code 审批配置：{error}"))?;
                command.arg("--settings").arg(settings_path);
            }
            command
                .arg("--")
                .arg(prompt_with_context(prompt, cwd, context_paths));
            AdapterProtocol::ClaudeJson
        }
        AgentBackendId::Codex => {
            if let Some(value) = profile.filter(|value| !value.is_empty()) {
                command.args(["--profile", value]);
            }
            command.args(["app-server", "--stdio"]);
            AdapterProtocol::CodexAppServer
        }
        AgentBackendId::Opencode => {
            command.args(["run", "--format", "json"]);
            if let Some(value) = model.filter(|value| !value.is_empty()) {
                command.args(["--model", value]);
            }
            command
                .arg("--")
                .arg(prompt_with_context(prompt, cwd, context_paths));
            command.env(
                "OPENCODE_CONFIG_CONTENT",
                opencode_permissions(approval_mode, read_only).to_string(),
            );
            AdapterProtocol::OpenCodeJson
        }
        AgentBackendId::Pi => {
            // RPC 模式：提示词与模型/推理等级都通过 stdin JSONL 命令下发，
            // CLI 只负责把进程拉起来（见 mod.rs 的 pi 命令序列）。
            command.args(["--mode", "rpc"]);
            if let Some(value) = model.filter(|value| !value.is_empty()) {
                command.args(["--model", value]);
            }
            // 恢复历史会话：启动时直接用 `--session <文件路径>` 打开目标会话，
            // 而不是启动后再下发 RPC `switch_session`。后者会让 pi 扩展持有的
            // 上下文失效并打印「ctx is stale after session replacement」告警，
            // 且多一次往返；放在启动参数里可同时消除告警和冷启动外的额外延迟。
            if let Some(value) = backend_session_id.filter(|value| !value.is_empty()) {
                command.args(["--session", value]);
            }
            // 非交互模式下 pi 用「项目信任」决定是否加载项目上下文文件、
            // 扩展与技能。只读会话保持干净基线，其余加载项目资源。
            command.arg(if read_only {
                "--no-approve"
            } else {
                "--approve"
            });
            AdapterProtocol::PiRpc
        }
        AgentBackendId::Dsh => {
            // `dsh headless` 是一次性任务后端：跑完一条任务、打印结果、退出。
            // 默认 provider 是 deepseek-official，需要 DEEPSEEK_API_KEY；通过
            // --patch overlay 把默认模型改到本机 Magpie 网关（复用
            // $DSH_HOME/.env 里的 MAGPIE_GATEWAY_KEY），这样无需额外配置即可用。
            let overlay_dir = permission_bridge
                .map(|(_, dir)| dir.to_path_buf())
                .unwrap_or_else(|| {
                    std::env::temp_dir().join(format!("zeditor-dsh-{}", std::process::id()))
                });
            std::fs::create_dir_all(&overlay_dir)
                .map_err(|error| format!("无法创建 DeepSeek Harness 配置目录：{error}"))?;
            let overlay_path = overlay_dir.join("dsh-overlay.yml");
            std::fs::write(&overlay_path, dsh_overlay(model, reasoning_effort))
                .map_err(|error| format!("无法写入 DeepSeek Harness 配置：{error}"))?;
            command.arg("headless");
            command.arg("--patch").arg(&overlay_path);
            let permission_mode = if read_only {
                "read-only"
            } else if approval_mode == AgentApprovalMode::AllowAllSession
                && dsh_full_access_confirmed
            {
                "danger-full-access"
            } else {
                "workspace-write"
            };
            // headless 没有实时审批通道，一律 never 由策略自动决定。
            command.args([
                "--permission-mode",
                permission_mode,
                "--approval-policy",
                "never",
            ]);
            if let Some(value) = backend_session_id.filter(|value| !value.is_empty()) {
                command.args(["--session-id", value]);
            }
            command.arg("--json");
            command
                .arg("--")
                .arg(prompt_with_context(prompt, cwd, context_paths));
            AdapterProtocol::DshJson
        }
    };
    command.kill_on_drop(true);
    Ok(AdapterLaunch { command, protocol })
}

pub fn prompt_with_context(prompt: &str, cwd: &Path, context_paths: &[PathBuf]) -> String {
    if context_paths.is_empty() {
        return prompt.to_string();
    }
    let files = context_paths
        .iter()
        .map(|path| path.strip_prefix(cwd).unwrap_or(path).to_string_lossy())
        .map(|path| format!("- {path}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!("{prompt}\n\nRelevant files selected by the user:\n{files}")
}

/// Claude Code hook 的命令行会交给系统 shell 执行。Windows 的 cmd.exe 会对
/// `%` 等字符做延迟展开，单纯加双引号无法安全承载任意路径，因此将实际调用
/// 放进 PowerShell 的 `-EncodedCommand`（UTF-16LE + Base64，字符集天然安全），
/// 脚本内的路径使用 PowerShell 单引号字符串转义。非 Windows 使用 sh 的
/// 单引号转义。
fn claude_hook_command(exe: &Path, request_dir: &Path) -> String {
    #[cfg(windows)]
    {
        let powershell = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let exe = exe.to_string_lossy().replace('\'', "''");
        let request_dir = request_dir.to_string_lossy().replace('\'', "''");
        let script = format!("& '{exe}' --agent-permission-hook '{request_dir}'");
        let mut utf16 = Vec::with_capacity(script.len() * 2);
        for unit in script.encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        format!(
            "\"{}\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {}",
            powershell.display(),
            BASE64.encode(utf16)
        )
    }
    #[cfg(not(windows))]
    {
        fn sh_quote(value: &str) -> String {
            format!("'{}'", value.replace('\'', "'\\''"))
        }
        format!(
            "{} --agent-permission-hook {}",
            sh_quote(&exe.to_string_lossy()),
            sh_quote(&request_dir.to_string_lossy())
        )
    }
}

/// DeepSeek Harness 的 `--patch` overlay：把默认模型指向本机 Magpie 网关的
/// 一个可用模型（复用 `$DSH_HOME/.env` 的 MAGPIE_GATEWAY_KEY），避免默认
/// provider deepseek-official 需要 DEEPSEEK_API_KEY 的问题。
pub(crate) fn dsh_overlay(model: Option<&str>, reasoning_effort: Option<&str>) -> String {
    let model = model
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("workbuddy/deepseek-v4.1-flash");
    // 使用 JSON 字符串编码（始终为合法 YAML 1.2 双引号标量），避免 Rust `{:?}` 产生非法 `\'` / `\u{...}` 转义。
    let model_yaml = serde_json::to_string(model)
        .unwrap_or_else(|_| "\"workbuddy/deepseek-v4.1-flash\"".to_string());
    let mut yaml = format!(
        "- id: agent-default-model\n  config:\n    provider: magpie\n    model: {model_yaml}\n"
    );
    if let Some(effort) = reasoning_effort
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if let Ok(effort_yaml) = serde_json::to_string(effort) {
            yaml.push_str(&format!("    reasoningEffort: {effort_yaml}\n"));
        }
    }
    yaml
}

/// 桥接（一次性文本任务）专用的 DSH overlay：在默认模型配置之外，停用全部
/// 内建工具插件（保留 `tools` 服务本体，否则 agent-loop 无法启动），让模型
/// 只能以纯文本作答，避免校对/伴写等场景误触发工具而被桥上中止。
pub(crate) fn dsh_bridge_overlay() -> String {
    let mut yaml = dsh_overlay(None, None);
    yaml.push_str(
        "\
- id: tool-plugin-manager
  disabled: true
- id: tool-working-directory
  disabled: true
- id: tool-bash
  disabled: true
- id: tool-pwsh
  disabled: true
- id: tool-jobs
  disabled: true
- id: tool-fs
  disabled: true
- id: tool-fs-search
  disabled: true
- id: tool-skill
  disabled: true
- id: tool-agent-team
  disabled: true
- id: tool-subagent-control
  disabled: true
- id: tool-subagent
  disabled: true
- id: tool-subagent-fork
  disabled: true
- id: tool-workflow
  disabled: true
- id: tool-result-pruner
  disabled: true
- id: tool-todo
  disabled: true
- id: tool-goal
  disabled: true
- id: tool-web
  disabled: true
",
    );
    yaml
}

pub fn opencode_permissions(mode: AgentApprovalMode, read_only: bool) -> Value {
    let ask = if mode == AgentApprovalMode::AllowAllSession {
        "allow"
    } else {
        "ask"
    };
    json!({
        "permission": {
            "read": "allow",
            "edit": if read_only { "deny" } else { "allow" },
            "bash": if read_only { json!("deny") } else { json!({
                "*": ask,
                "git push*": "deny"
            }) },
            "webfetch": ask,
            "websearch": ask,
            "external_directory": "deny"
        }
    })
}

pub fn codex_initialize() -> Value {
    json!({"id": 1, "method": "initialize", "params": {
        "clientInfo": {"name": "zeditor", "title": "Zeditor", "version": env!("CARGO_PKG_VERSION")},
        "capabilities": {"experimentalApi": true}
    }})
}

pub fn codex_initialized() -> Value {
    json!({"method": "initialized", "params": {}})
}

pub fn codex_thread_start(cwd: &Path, model: Option<&str>) -> Value {
    let mut params = json!({"cwd": cwd, "ephemeral": false});
    if let Some(value) = model.filter(|value| !value.is_empty()) {
        params["model"] = json!(value);
    }
    json!({"id": 2, "method": "thread/start", "params": params})
}

pub fn codex_thread_resume(thread_id: &str) -> Value {
    json!({"id": 2, "method": "thread/resume", "params": {"threadId": thread_id}})
}

pub struct CodexTurnConfig<'a> {
    pub thread_id: &'a str,
    pub prompt: &'a str,
    pub cwd: &'a Path,
    pub model: Option<&'a str>,
    pub reasoning_effort: Option<&'a str>,
    pub context_paths: &'a [PathBuf],
    pub mode: AgentApprovalMode,
    pub read_only: bool,
}

pub fn codex_turn_start(config: CodexTurnConfig<'_>) -> Value {
    let CodexTurnConfig {
        thread_id,
        prompt,
        cwd,
        model,
        reasoning_effort,
        context_paths,
        mode,
        read_only,
    } = config;
    let mut input = vec![json!({"type": "text", "text": prompt})];
    input.extend(context_paths.iter().map(|path| {
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
            json!({"type": "localImage", "path": path})
        } else {
            json!({
                "type": "mention",
                "name": path.file_name().and_then(|value| value.to_str()).unwrap_or("file"),
                "path": path,
            })
        }
    }));
    let mut params = json!({
        "threadId": thread_id,
        "input": input,
        "cwd": cwd,
        "runtimeWorkspaceRoots": [cwd],
        "approvalPolicy": if mode == AgentApprovalMode::AllowAllSession { "never" } else { "on-request" },
        "sandboxPolicy": if read_only {
            json!({"type": "readOnly", "networkAccess": mode == AgentApprovalMode::AllowAllSession})
        } else {
            json!({"type": "workspaceWrite", "writableRoots": [cwd], "networkAccess": mode == AgentApprovalMode::AllowAllSession})
        }
    });
    if let Some(value) = model.filter(|value| !value.is_empty()) {
        params["model"] = json!(value);
    }
    if let Some(value) = reasoning_effort.filter(|value| !value.is_empty()) {
        params["effort"] = json!(value);
    }
    json!({"id": 3, "method": "turn/start", "params": params})
}

pub fn codex_interrupt(thread_id: &str, turn_id: &str) -> Value {
    json!({"id": 90, "method": "turn/interrupt", "params": {"threadId": thread_id, "turnId": turn_id}})
}

pub fn codex_approval_response(request_id: &Value, decision: &str) -> Value {
    let mapped = match decision {
        "allow_once" => "accept",
        "allow_session_kind" | "allow_all_session" => "acceptForSession",
        _ => "decline",
    };
    json!({"id": request_id, "result": {"decision": mapped}})
}

// ── Pi（pi --mode rpc）─────────────────────────────────────────────
// 严格 JSONL：stdin 下发命令（可带 id），stdout 返回 response 与事件。

/// 发起一次提问。pi 在流式输出中要求显式 `streamingBehavior`，而 Zeditor
/// 每回合只发一条提示，因此无需携带该字段。
pub fn pi_prompt(message: &str) -> Value {
    json!({"type": "prompt", "message": message})
}

/// 查询会话状态：响应中的 `data.sessionFile` 用于后续回合恢复会话。
pub fn pi_get_state() -> Value {
    json!({"type": "get_state"})
}

#[allow(dead_code)]
pub fn pi_switch_session(session_path: &str) -> Value {
    json!({"type": "switch_session", "sessionPath": session_path})
}

pub fn pi_set_thinking_level(level: &str) -> Value {
    json!({"type": "set_thinking_level", "level": level})
}

pub fn pi_abort() -> Value {
    json!({"type": "abort"})
}

/// 扩展 UI 请求的响应。`select` 用 `value`/`cancelled`，`confirm` 用
/// `confirmed`，两者字段不同（见 Pi RPC 文档）。
pub fn pi_ui_response(id: &str, method: &str, allowed: bool, allow_value: Option<&str>) -> Value {
    match (method, allowed) {
        ("confirm", allowed) => {
            json!({"type": "extension_ui_response", "id": id, "confirmed": allowed})
        }
        ("select", true) => match allow_value {
            Some(value) => json!({"type": "extension_ui_response", "id": id, "value": value}),
            None => json!({"type": "extension_ui_response", "id": id, "cancelled": true}),
        },
        _ => json!({"type": "extension_ui_response", "id": id, "cancelled": true}),
    }
}

pub fn extract_codex_thread_id(value: &Value) -> Option<String> {
    value
        .get("result")?
        .get("thread")?
        .get("id")?
        .as_str()
        .map(str::to_string)
}

pub fn line_events(protocol: AdapterProtocol, value: &Value) -> Vec<RawAgentEvent> {
    match protocol {
        AdapterProtocol::ClaudeJson => claude_events(value),
        AdapterProtocol::CodexAppServer => codex_events(value),
        AdapterProtocol::OpenCodeJson => opencode_events(value),
        AdapterProtocol::PiRpc => pi_events(value),
        AdapterProtocol::DshJson => dsh_events(value),
    }
}

#[derive(Debug, Clone)]
pub struct RawAgentEvent {
    pub kind: &'static str,
    pub content: Option<String>,
    pub tool_name: Option<String>,
    pub approval: Option<RawApproval>,
    pub payload: Option<Value>,
    pub turn_id: Option<String>,
    pub backend_session_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RawApproval {
    pub backend_request_id: Value,
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub command: Option<String>,
    pub cwd: Option<String>,
    /// Pi 扩展 UI 对话框方法（`select` / `confirm`），其它后端为 None。
    pub method: Option<String>,
    /// Pi `select` 的可选项，用于把「允许」映射回具体选项。
    pub options: Vec<String>,
}

fn event(kind: &'static str, content: impl Into<String>) -> RawAgentEvent {
    RawAgentEvent {
        kind,
        content: Some(content.into()),
        tool_name: None,
        approval: None,
        payload: None,
        turn_id: None,
        backend_session_id: None,
    }
}

fn claude_events(value: &Value) -> Vec<RawAgentEvent> {
    let event_type = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    match event_type {
        "assistant" => value
            .pointer("/message/content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|part| match part.get("type").and_then(Value::as_str) {
                Some("text") => Some(event("message_delta", part.get("text")?.as_str()?)),
                Some("tool_use") => Some(RawAgentEvent {
                    kind: "tool_started",
                    content: part.get("input").map(Value::to_string),
                    tool_name: part.get("name").and_then(Value::as_str).map(str::to_string),
                    approval: None,
                    payload: Some(part.clone()),
                    turn_id: None,
                    backend_session_id: None,
                }),
                _ => None,
            })
            .collect(),
        "stream_event" => {
            let delta = value
                .pointer("/event/delta/text")
                .and_then(Value::as_str)
                .or_else(|| {
                    value
                        .pointer("/event/delta/thinking")
                        .and_then(Value::as_str)
                });
            delta
                .map(|text| vec![event("message_delta", text)])
                .unwrap_or_default()
        }
        "result" => vec![RawAgentEvent {
            kind: if value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                "error"
            } else {
                "done"
            },
            content: value
                .get("result")
                .and_then(Value::as_str)
                .map(str::to_string),
            tool_name: None,
            approval: None,
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: value
                .get("session_id")
                .and_then(Value::as_str)
                .map(str::to_string),
        }],
        _ => Vec::new(),
    }
}

fn codex_events(value: &Value) -> Vec<RawAgentEvent> {
    let method = value
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = value.get("params").cloned().unwrap_or(Value::Null);
    let turn_id = params
        .get("turnId")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            params
                .pointer("/turn/id")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
    match method {
        "item/agentMessage/delta" => vec![RawAgentEvent {
            kind: "message_delta",
            content: params
                .get("delta")
                .and_then(Value::as_str)
                .map(str::to_string),
            tool_name: None,
            approval: None,
            payload: None,
            turn_id,
            backend_session_id: None,
        }],
        "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => vec![RawAgentEvent {
            kind: "reasoning_delta",
            content: params
                .get("delta")
                .and_then(Value::as_str)
                .map(str::to_string),
            tool_name: None,
            approval: None,
            payload: None,
            turn_id,
            backend_session_id: None,
        }],
        "turn/started" => vec![RawAgentEvent {
            kind: "status",
            content: Some("Codex 已开始处理".into()),
            tool_name: None,
            approval: None,
            payload: None,
            turn_id,
            backend_session_id: None,
        }],
        "item/started" | "item/completed" => {
            let item = params.get("item").unwrap_or(&Value::Null);
            let item_type = item.get("type").and_then(Value::as_str).unwrap_or_default();
            if matches!(
                item_type,
                "userMessage" | "agentMessage" | "reasoning" | "error"
            ) {
                return Vec::new();
            }
            let content = item
                .get("command")
                .or_else(|| item.get("query"))
                .or_else(|| item.get("path"))
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| value.to_string())
                });
            vec![RawAgentEvent {
                kind: if method == "item/started" {
                    "tool_started"
                } else {
                    "tool_completed"
                },
                content,
                tool_name: (!item_type.is_empty()).then(|| item_type.to_string()),
                approval: None,
                payload: Some(params),
                turn_id,
                backend_session_id: None,
            }]
        }
        "item/commandExecution/outputDelta" => vec![RawAgentEvent {
            kind: "command_output",
            content: params
                .get("delta")
                .and_then(Value::as_str)
                .map(str::to_string),
            tool_name: Some("command".into()),
            approval: None,
            payload: None,
            turn_id,
            backend_session_id: None,
        }],
        "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
            let command = params.get("command").map(|item| {
                if item.is_string() {
                    item.as_str().unwrap_or_default().into()
                } else {
                    item.to_string()
                }
            });
            vec![RawAgentEvent {
                kind: "approval_requested",
                content: None,
                tool_name: None,
                approval: Some(RawApproval {
                    backend_request_id: value.get("id").cloned().unwrap_or(Value::Null),
                    kind: if method.contains("commandExecution") {
                        "command".into()
                    } else {
                        "file_change".into()
                    },
                    title: if method.contains("commandExecution") {
                        "执行命令".into()
                    } else {
                        "应用文件修改".into()
                    },
                    detail: params
                        .get("reason")
                        .and_then(Value::as_str)
                        .unwrap_or("Agent 请求授权")
                        .into(),
                    command,
                    cwd: params
                        .get("cwd")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    method: None,
                    options: Vec::new(),
                }),
                payload: Some(params),
                turn_id,
                backend_session_id: None,
            }]
        }
        "turn/completed" => {
            let status = params
                .pointer("/turn/status")
                .and_then(Value::as_str)
                .unwrap_or("completed");
            let error = params
                .pointer("/turn/error/message")
                .and_then(Value::as_str)
                .or_else(|| {
                    params
                        .pointer("/turn/error/additionalDetails")
                        .and_then(Value::as_str)
                });
            let kind = match status {
                "failed" => "error",
                "interrupted" => "interrupted",
                _ => "done",
            };
            vec![RawAgentEvent {
                kind,
                content: error.map(str::to_string),
                tool_name: None,
                approval: None,
                payload: Some(params),
                turn_id,
                backend_session_id: None,
            }]
        }
        "error" => {
            let message = params
                .get("message")
                .and_then(Value::as_str)
                .or_else(|| params.pointer("/error/message").and_then(Value::as_str))
                .or_else(|| {
                    params
                        .pointer("/error/additionalDetails")
                        .and_then(Value::as_str)
                })
                .unwrap_or("Codex 运行失败");
            if params
                .get("willRetry")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                vec![event("status", localize_codex_retry(message))]
            } else {
                vec![event("error", message)]
            }
        }
        _ => Vec::new(),
    }
}

fn localize_codex_retry(message: &str) -> String {
    let attempt = message.split_whitespace().find(|part| {
        part.contains('/') && part.chars().any(|character| character.is_ascii_digit())
    });
    match attempt {
        Some(attempt) => format!("连接暂时中断，正在重试（{attempt}）"),
        None => "连接暂时中断，正在重试".into(),
    }
}

fn opencode_events(value: &Value) -> Vec<RawAgentEvent> {
    let event_type = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let properties = value.get("properties").unwrap_or(value);
    let part = value.get("part").or_else(|| properties.get("part"));
    match event_type {
        "text" => vec![event(
            "message_delta",
            value
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        )],
        "tool_use" | "tool" => vec![RawAgentEvent {
            kind: "tool_started",
            content: value.get("input").map(Value::to_string),
            tool_name: value
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_string),
            approval: None,
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: None,
        }],
        "message.part.updated" => properties
            .get("delta")
            .and_then(Value::as_str)
            .or_else(|| {
                part.and_then(|item| item.get("text"))
                    .and_then(Value::as_str)
            })
            .map(|text| vec![event("message_delta", text)])
            .unwrap_or_default(),
        "permission.asked" => vec![RawAgentEvent {
            kind: "approval_requested",
            content: None,
            tool_name: None,
            approval: Some(RawApproval {
                backend_request_id: properties.get("id").cloned().unwrap_or(Value::Null),
                kind: properties
                    .get("permission")
                    .and_then(Value::as_str)
                    .unwrap_or("other")
                    .into(),
                title: "OpenCode 权限请求".into(),
                detail: properties
                    .get("metadata")
                    .map(Value::to_string)
                    .unwrap_or_else(|| properties.to_string()),
                command: properties
                    .pointer("/metadata/command")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                cwd: None,
                method: None,
                options: Vec::new(),
            }),
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: properties
                .get("sessionID")
                .and_then(Value::as_str)
                .map(str::to_string),
        }],
        "session.idle" | "result" => vec![RawAgentEvent {
            kind: "done",
            content: properties
                .get("text")
                .and_then(Value::as_str)
                .map(str::to_string),
            tool_name: None,
            approval: None,
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: properties
                .get("sessionID")
                .and_then(Value::as_str)
                .map(str::to_string),
        }],
        "error" | "session.error" => vec![event("error", value.to_string())],
        _ => Vec::new(),
    }
}

/// Pi（`pi --mode rpc`）的 stdout JSONL：response 与事件（事件不带 id）。
fn pi_events(value: &Value) -> Vec<RawAgentEvent> {
    let event_type = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    match event_type {
        "response" => pi_state_event(value).into_iter().collect(),
        "message_update" => {
            let assistant = value.get("assistantMessageEvent").unwrap_or(&Value::Null);
            let delta = assistant
                .get("delta")
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty());
            match assistant
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or_default()
            {
                "text_delta" => delta
                    .map(|text| vec![event("message_delta", text)])
                    .unwrap_or_default(),
                "thinking_delta" => delta
                    .map(|text| vec![event("reasoning_delta", text)])
                    .unwrap_or_default(),
                _ => Vec::new(),
            }
        }
        // message_end 携带完整消息，但文本已由 text_delta 流式给出，
        // 再发一次会在时间线里重复。
        "tool_execution_start" | "tool_execution_end" => {
            let started = event_type == "tool_execution_start";
            vec![RawAgentEvent {
                kind: if started {
                    "tool_started"
                } else {
                    "tool_completed"
                },
                content: value
                    .get(if started { "args" } else { "result" })
                    .map(Value::to_string),
                tool_name: value
                    .get("toolName")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                approval: None,
                payload: Some(value.clone()),
                turn_id: None,
                backend_session_id: None,
            }]
        }
        "agent_start" => vec![event("status", "Pi 已开始处理")],
        "agent_end" => vec![RawAgentEvent {
            kind: "done",
            content: None,
            tool_name: None,
            approval: None,
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: None,
        }],
        "compaction_start" => vec![event("status", "正在压缩上下文…")],
        "auto_retry_start" => vec![event("status", localize_pi_retry(value))],
        "extension_error" => vec![event(
            "error",
            value
                .get("message")
                .or_else(|| value.get("error"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| value.to_string()),
        )],
        "extension_ui_request" => pi_ui_approval(value).into_iter().collect(),
        _ => Vec::new(),
    }
}

/// `get_state` 响应只用于提取会话文件（后续回合据此 `switch_session` 恢复），
/// kind 置空后由 process_raw_event 跳过，不产生时间线条目。
fn pi_state_event(value: &Value) -> Option<RawAgentEvent> {
    if value.get("command").and_then(Value::as_str) != Some("get_state") {
        return None;
    }
    let session_file = value
        .pointer("/data/sessionFile")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())?;
    Some(RawAgentEvent {
        kind: "",
        content: None,
        tool_name: None,
        approval: None,
        payload: None,
        turn_id: None,
        backend_session_id: Some(session_file.to_string()),
    })
}

/// 扩展 UI 请求 → 审批卡片。仅接入阻塞式 `select` / `confirm`；其余方法
/// （notify/setStatus/setWidget/setTitle 等）为即发即忘，无需响应。
fn pi_ui_approval(value: &Value) -> Option<RawAgentEvent> {
    let method = value
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !matches!(method, "select" | "confirm") {
        return None;
    }
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())?;
    let options = value
        .get("options")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let detail = value
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| options.join(" / "));
    Some(RawAgentEvent {
        kind: "approval_requested",
        content: None,
        tool_name: None,
        approval: Some(RawApproval {
            backend_request_id: json!(id),
            kind: "other".into(),
            title: value
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Pi 扩展请求")
                .to_string(),
            detail,
            command: None,
            cwd: None,
            method: Some(method.to_string()),
            options,
        }),
        payload: Some(value.clone()),
        turn_id: None,
        backend_session_id: None,
    })
}

fn localize_pi_retry(value: &Value) -> String {
    let attempt = value.get("attempt").and_then(Value::as_u64);
    let max = value.get("maxAttempts").and_then(Value::as_u64);
    let base = match (attempt, max) {
        (Some(attempt), Some(max)) => format!("连接暂时中断，正在重试（{attempt}/{max}）"),
        _ => "连接暂时中断，正在重试".to_string(),
    };
    // 若重试由上游限流触发，把预计恢复时间一并带上，避免用户以为程序卡死。
    if let Some(hint) = value
        .get("errorMessage")
        .and_then(Value::as_str)
        .and_then(throttle_hint)
    {
        return format!("{base} · {hint}");
    }
    base
}

/// 从一段错误文本（可能是 `429: {json}` 或纯 JSON）里解析出可读的限流提示。
/// 返回形如「约 9 分 46 秒后自动恢复」的短句；非限流错误返回 None。
pub fn throttle_hint(error_message: &str) -> Option<String> {
    let json_part = error_message
        .split_once(": ")
        .map(|x| x.1)
        .unwrap_or(error_message);
    let value: Value = serde_json::from_str(json_part).ok()?;
    let code = value
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let text = value
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if code == "bili_throttle_hold" || text.contains("holding outbound sends") {
        if let Some(secs) = extract_hold_secs(text) {
            return Some(format!("约 {} 后自动恢复", humanize_secs(secs)));
        }
        return Some("上游限流，请稍后再试".to_string());
    }
    None
}

/// 把 pi 的原始错误文本转成用户可读的中文说明，用于回合最终失败时展示。
pub fn friendly_agent_error(error_message: &str) -> String {
    let json_part = error_message
        .split_once(": ")
        .map(|x| x.1)
        .unwrap_or(error_message);
    if let Ok(value) = serde_json::from_str::<Value>(json_part) {
        let code = value
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let text = value
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if code == "bili_throttle_hold" || text.contains("holding outbound sends") {
            if let Some(secs) = extract_hold_secs(text) {
                return format!(
                    "模型服务被上游限流，预计约 {} 后自动恢复，请稍后再试（无需手动重试）。",
                    humanize_secs(secs)
                );
            }
            return "模型服务被上游限流，暂时无法发送请求，请稍后再试。".to_string();
        }
        if code.contains("rate_limit") || text.contains("Free usage limit") {
            return format!("模型服务触发限流（429）：{text}");
        }
        if !text.is_empty() {
            return format!("Agent 执行失败：{text}");
        }
    }
    error_message.to_string()
}

/// 从「holding outbound sends until … (~586s, …)」里取出括号内的秒数。
fn extract_hold_secs(text: &str) -> Option<u64> {
    let idx = text.find("(~")?;
    let rest = &text[idx + 2..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn humanize_secs(secs: u64) -> String {
    if secs >= 60 {
        format!("{} 分 {} 秒", secs / 60, secs % 60)
    } else {
        format!("{secs} 秒")
    }
}

/// `select` 的「允许」需要回填具体选项文本：优先匹配语义上的许可选项，
/// 无法识别时回退到第一项。
pub fn pi_allow_option(options: &[String]) -> Option<String> {
    const ALLOW_HINTS: [&str; 6] = ["allow", "approve", "yes", "ok", "允许", "批准"];
    options
        .iter()
        .find(|option| {
            let lowered = option.to_ascii_lowercase();
            ALLOW_HINTS.iter().any(|hint| lowered.contains(hint))
        })
        .or_else(|| options.first())
        .cloned()
}

pub fn backend_overrides(
    input: Option<HashMap<AgentBackendId, String>>,
) -> HashMap<AgentBackendId, PathBuf> {
    input
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(key, value)| (!value.trim().is_empty()).then(|| (key, PathBuf::from(value))))
        .collect()
}

// ── DeepSeek Harness（dsh headless --json）─────────────────────────────
// dsh 的 NDJSON 事件流：session / status / text / thinking / tool_call /
// tool_result / final / error。text 与 thinking 是已提交消息的投影，不是
// 逐 token 流；一次任务通常只有一条 text。
fn dsh_events(value: &Value) -> Vec<RawAgentEvent> {
    let event_type = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    match event_type {
        "session" => value
            .get("sessionId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .map(|id| {
                vec![RawAgentEvent {
                    kind: "",
                    content: None,
                    tool_name: None,
                    approval: None,
                    payload: None,
                    turn_id: None,
                    backend_session_id: Some(id.to_string()),
                }]
            })
            .unwrap_or_default(),
        "status" => match value
            .get("phase")
            .and_then(Value::as_str)
            .unwrap_or_default()
        {
            "turn_start" => vec![event("status", "DeepSeek Harness 已开始处理")],
            _ => Vec::new(),
        },
        "text" => value
            .get("text")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .map(|text| vec![event("message_delta", text)])
            .unwrap_or_default(),
        "thinking" => value
            .get("text")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .map(|text| vec![event("reasoning_delta", text)])
            .unwrap_or_default(),
        "tool_call" => vec![RawAgentEvent {
            kind: "tool_started",
            content: value
                .get("input")
                .map(Value::to_string)
                .filter(|text| text != "null"),
            tool_name: value
                .get("tool")
                .and_then(Value::as_str)
                .map(str::to_string),
            approval: None,
            payload: Some(value.clone()),
            turn_id: None,
            backend_session_id: None,
        }],
        "tool_result" => {
            let status = value
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("completed");
            let content = if status == "error" {
                value.get("error").or_else(|| value.get("result"))
            } else {
                value.get("result")
            };
            vec![RawAgentEvent {
                kind: "tool_completed",
                content: content.map(Value::to_string),
                tool_name: value
                    .get("callId")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                approval: None,
                payload: Some(value.clone()),
                turn_id: None,
                backend_session_id: None,
            }]
        }
        "final" => {
            let reason = value.get("reason").unwrap_or(&Value::Null);
            match reason.get("kind").and_then(Value::as_str) {
                Some("completed") => vec![RawAgentEvent {
                    kind: "done",
                    content: None,
                    tool_name: None,
                    approval: None,
                    payload: Some(value.clone()),
                    turn_id: None,
                    backend_session_id: None,
                }],
                None => vec![event("error", "任务没有正常结束（缺少终止原因）")],
                Some(other) => {
                    let detail = reason
                        .get("error")
                        .and_then(|error| error.get("message"))
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .or_else(|| reason.get("error").map(Value::to_string))
                        .unwrap_or_else(|| format!("DeepSeek Harness 结束：{other}"));
                    vec![event("error", friendly_agent_error(&detail))]
                }
            }
        }
        "error" => vec![event(
            "error",
            value
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| value.to_string()),
        )],
        _ => Vec::new(),
    }
}
