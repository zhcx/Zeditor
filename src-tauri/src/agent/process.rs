use std::{
    collections::HashMap,
    ffi::OsStr,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::ffi::OsString;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(windows))]
    let _ = command;
}

pub fn system_command(program: impl AsRef<OsStr>) -> Command {
    let mut command = Command::new(program);
    hide_console(&mut command);
    #[cfg(target_os = "macos")]
    extend_macos_command_environment(&mut command, None);
    command
}

/// 可执行文件发现结果缓存：该函数会扫描 PATH、npm/WinGet 目录与 VSCode
/// 扩展目录，而状态面板等调用方高频轮询。缓存 30 秒，新安装的 CLI 最迟
/// 在下一次 TTL 过期后可见（或重启应用）。
const DISCOVERY_CACHE_TTL: Duration = Duration::from_secs(30);

/// 可执行文件发现结果缓存条目：CLI 名称 → 找到的绝对路径（未找到为 None）。
type DiscoveryEntries = HashMap<String, Option<PathBuf>>;
static DISCOVERY_CACHE: Mutex<Option<(Instant, DiscoveryEntries)>> = Mutex::new(None);

pub fn discover_executable(name: &str) -> Option<PathBuf> {
    let mut cache = DISCOVERY_CACHE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((stamp, entries)) = cache.as_ref() {
        if stamp.elapsed() < DISCOVERY_CACHE_TTL {
            if let Some(hit) = entries.get(name) {
                return hit.clone();
            }
        }
    }
    let discovered = discover_executable_uncached(name);
    let entry = cache.get_or_insert_with(|| (Instant::now(), HashMap::new()));
    if entry.0.elapsed() >= DISCOVERY_CACHE_TTL {
        *entry = (Instant::now(), HashMap::new());
    }
    entry.1.insert(name.to_string(), discovered.clone());
    discovered
}

fn discover_executable_uncached(name: &str) -> Option<PathBuf> {
    let mut preferred = Vec::new();
    #[cfg(windows)]
    {
        if name.eq_ignore_ascii_case("claude") {
            preferred.extend(official_claude_npm_candidates());
        }
        if name.eq_ignore_ascii_case("codex") {
            preferred.extend(official_codex_extension_candidates());
        }
    }

    // Windows 和 macOS 会追加常见安装目录；Linux 读取继承的 PATH。
    #[allow(unused_mut)]
    let mut directories: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default();

    #[cfg(windows)]
    {
        if let Some(path) = std::env::var_os("APPDATA") {
            directories.push(PathBuf::from(path).join("npm"));
        }
        if let Some(path) = std::env::var_os("LOCALAPPDATA") {
            directories.push(
                PathBuf::from(path)
                    .join("Microsoft")
                    .join("WinGet")
                    .join("Links"),
            );
        }
        if let Some(path) = std::env::var_os("USERPROFILE") {
            let root = PathBuf::from(path);
            directories.push(root.join(".local").join("bin"));
            directories.push(root.join(".cargo").join("bin"));
        }
    }

    // macOS 从 Finder/Dock 启动的 GUI 进程只继承最小 PATH
    //（/usr/bin:/bin:/usr/sbin:/sbin），Homebrew、volta、cargo 与 nvm 装的
    // CLI 都不在其中。补齐常见位置，避免 AI 助手面板误报「未安装」。
    // 只做静态目录探测，不启动登录 shell：状态面板会周期性调用本函数。
    #[cfg(target_os = "macos")]
    {
        directories.extend(macos_binary_directories());
    }

    preferred.extend(candidate_paths(name, directories));
    select_discovered(preferred)
}

/// macOS 上 CLI 的常见安装位置（不依赖登录 shell 的 PATH）。
#[cfg(any(target_os = "macos", test))]
fn macos_binary_directories() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut directories = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        // PATH/HOME 缺失时仍保留系统工具（git、env、shell）的默认搜索位置。
        PathBuf::from("/usr/bin"),
        PathBuf::from("/bin"),
        PathBuf::from("/usr/sbin"),
        PathBuf::from("/sbin"),
    ];
    let Some(home) = home else {
        return directories;
    };
    directories.push(home.join(".local").join("bin"));
    directories.push(home.join(".volta").join("bin"));
    directories.push(home.join(".cargo").join("bin"));
    // nvm 把 Node 装在 ~/.nvm/versions/node/<version>/bin，版本目录不在 PATH 中。
    let versions = home.join(".nvm").join("versions").join("node");
    directories.extend(nvm_version_directories(&versions).into_iter().take(4));
    directories
}

/// 解析 nvm 版本目录名（如 `v20.11.1`、`18.19.0`）为数值段；非版本名返回 `None`。
#[cfg(any(target_os = "macos", test))]
fn node_version_segments(name: &str) -> Option<Vec<u64>> {
    let trimmed = name.trim_start_matches(['v', 'V']);
    if trimmed.is_empty() || trimmed.starts_with('.') {
        return None;
    }
    trimmed
        .split('.')
        .map(|part| {
            if part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            part.parse::<u64>().ok()
        })
        .collect()
}

/// 按版本号数值降序返回 `~/.nvm/versions/node` 下各版本的 `bin` 目录。
///
/// 不能直接按字符串排序：字典序会把 `v9.11.2` 排在 `v20.11.1` 前面，导致
/// `take(4)` 选中的是旧版本运行时。
#[cfg(any(target_os = "macos", test))]
fn nvm_version_directories(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut versions: Vec<(Vec<u64>, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let version = node_version_segments(name.to_str()?)?;
            let bin = entry.path().join("bin");
            bin.is_dir().then_some((version, bin))
        })
        .collect();
    versions.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.1.cmp(&left.1)));
    versions.into_iter().map(|(_, bin)| bin).collect()
}

#[cfg(any(target_os = "macos", test))]
fn extended_command_path(
    executable: Option<&Path>,
    inherited: Option<&OsStr>,
    fallbacks: impl IntoIterator<Item = PathBuf>,
) -> Result<std::ffi::OsString, std::env::JoinPathsError> {
    let mut directories = Vec::new();
    // nvm 安装的 CLI 与 node 在同一目录，优先用与该 CLI 配套的运行时。
    if let Some(parent) = executable
        .and_then(Path::parent)
        .filter(|path| path.is_absolute())
    {
        directories.push(parent.to_path_buf());
    }
    for directory in inherited
        .into_iter()
        .flat_map(std::env::split_paths)
        .chain(fallbacks)
    {
        if !directories.contains(&directory) {
            directories.push(directory);
        }
    }
    std::env::join_paths(directories)
}

#[cfg(target_os = "macos")]
fn extend_macos_command_environment(command: &mut Command, executable: Option<&Path>) {
    // 发现绝对路径还不够：#!/usr/bin/env node 和 Agent 启动的工具仍需 PATH。
    // 只改当前子进程的环境，避免修改 GUI 进程全局环境造成并发竞态。
    if let Ok(path) = extended_command_path(
        executable,
        std::env::var_os("PATH").as_deref(),
        macos_binary_directories(),
    ) {
        command.env("PATH", path);
    }
}

#[cfg(windows)]
fn official_claude_npm_candidates() -> Vec<PathBuf> {
    let Some(app_data) = std::env::var_os("APPDATA") else {
        return Vec::new();
    };
    official_claude_candidates_from_roots([PathBuf::from(app_data).join("npm")])
}

#[cfg(windows)]
fn official_claude_candidates_from_roots(roots: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    roots
        .into_iter()
        .map(|root| {
            root.join("node_modules")
                .join("@anthropic-ai")
                .join("claude-code")
                .join("bin")
                .join("claude.exe")
        })
        .filter(|path| path.is_file())
        .collect()
}

#[cfg(all(test, windows))]
fn discover_in_directories(
    name: &str,
    directories: impl IntoIterator<Item = PathBuf>,
) -> Option<PathBuf> {
    select_discovered(candidate_paths(name, directories))
}

fn candidate_paths(name: &str, directories: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for directory in directories {
        #[cfg(windows)]
        {
            candidates.extend(
                ["exe", "com", "cmd", "bat"]
                    .map(|extension| directory.join(name).with_extension(extension)),
            );
            candidates.push(directory.join(name));
        }
        #[cfg(not(windows))]
        candidates.push(directory.join(name));
    }
    candidates
}

#[cfg(windows)]
fn official_codex_extension_candidates() -> Vec<PathBuf> {
    let Some(profile) = std::env::var_os("USERPROFILE") else {
        return Vec::new();
    };
    let profile = PathBuf::from(profile);
    official_codex_candidates_from_roots([
        profile.join(".vscode").join("extensions"),
        profile.join(".vscode-insiders").join("extensions"),
        profile.join(".cursor").join("extensions"),
        profile.join(".windsurf").join("extensions"),
    ])
}

#[cfg(windows)]
fn extension_dir_version(path: &Path) -> Option<semver::Version> {
    let name = path.file_name()?.to_str()?;
    let after_prefix = name.strip_prefix("openai.chatgpt-")?;
    let version = after_prefix.split('-').next()?;
    semver::Version::parse(version).ok()
}

#[cfg(windows)]
fn official_codex_candidates_from_roots(roots: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let architecture = match std::env::consts::ARCH {
        "aarch64" => "windows-aarch64",
        _ => "windows-x86_64",
    };
    let mut extension_dirs = roots
        .into_iter()
        .flat_map(|root| std::fs::read_dir(root).into_iter().flatten().flatten())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(OsStr::to_str)
                .is_some_and(|name| name.starts_with("openai.chatgpt-"))
        })
        .collect::<Vec<_>>();
    // 按 semver 降序取最新版本。此前按文件名字符串排序，
    // "10.0.0" < "9.0.0" 会选错旧版本。
    extension_dirs.sort_by(|left, right| {
        let left_version = extension_dir_version(left);
        let right_version = extension_dir_version(right);
        match (left_version, right_version) {
            (Some(l), Some(r)) => r.cmp(&l),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => right.file_name().cmp(&left.file_name()),
        }
    });
    extension_dirs
        .into_iter()
        .map(|root| root.join("bin").join(architecture).join("codex.exe"))
        .filter(|path| path.is_file())
        .collect()
}

/// 解析标准 npm `.cmd` shim（如 claude.cmd / opencode.cmd / dsh.cmd / pi.cmd / codex.cmd），
/// 直接返回 `(node.exe, [script.js])`，完全绕过 `cmd.exe /C call`，消除 BatBadBut、
/// `%VAR%` 二次展开与壳元字符注入风险。
#[cfg(windows)]
fn resolve_windows_npm_cmd_shim(executable: &Path) -> Option<(PathBuf, Vec<OsString>)> {
    let meta = std::fs::metadata(executable).ok()?;
    if !meta.is_file() || meta.len() > 32 * 1024 {
        return None;
    }
    let content = std::fs::read_to_string(executable).ok()?;
    let shim_dir = executable.parent()?;
    // npm 生成的 shim 常见形式：
    //   "%_prog%"  "%dp0%\node_modules\pkg\bin\cli.js" %*
    //   endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\...\cli.js" %*
    let script_rel = extract_npm_shim_script(&content)?;
    let script_path = shim_dir.join(script_rel.replace('/', "\\"));
    if !script_path.is_file() {
        return None;
    }
    let node_exe = resolve_windows_node_executable(shim_dir)?;
    Some((node_exe, vec![script_path.into_os_string()]))
}

#[cfg(any(windows, test))]
fn extract_npm_shim_script(content: &str) -> Option<String> {
    for line in content.lines() {
        let trimmed = line.trim();
        if !trimmed.contains("%*") {
            continue;
        }
        // 查找 "%dp0%\..."、"%~dp0\..." 或 "%~dp0..." 引号段（%~dp0 本身以反斜杠结尾）
        for marker in ["\"%dp0%\\", "\"%~dp0\\", "\"%dp0%/", "\"%~dp0/", "\"%~dp0"] {
            if let Some(pos) = trimmed.find(marker) {
                let rest = &trimmed[pos + marker.len()..];
                if let Some(end) = rest.find('"') {
                    let rel = rest[..end].trim().trim_start_matches(['\\', '/']);
                    if !rel.is_empty()
                        && !rel.contains('%')
                        && !rel.contains("..")
                        && !rel.contains(':')
                    {
                        return Some(rel.to_string());
                    }
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn resolve_windows_node_executable(shim_dir: &Path) -> Option<PathBuf> {
    let sibling = shim_dir.join("node.exe");
    if sibling.is_file() {
        return Some(sibling);
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("node.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Windows 进程树托管守卫：Drop 时由内核自动终结 Job 内全部子进程及孙进程，防止孤儿残留。
#[cfg(windows)]
pub struct ProcessJobGuard {
    handle: windows::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
unsafe impl Send for ProcessJobGuard {}
#[cfg(windows)]
unsafe impl Sync for ProcessJobGuard {}

#[cfg(windows)]
impl ProcessJobGuard {
    pub fn attach_pid(pid: u32) -> Option<Self> {
        use std::ffi::c_void;
        use std::mem::size_of;
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        use windows::Win32::System::Threading::{
            OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
        };

        unsafe {
            let job = CreateJobObjectW(None, None).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .is_err()
            {
                let _ = CloseHandle(job);
                return None;
            }
            let Ok(process) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) else {
                let _ = CloseHandle(job);
                return None;
            };
            let assigned = AssignProcessToJobObject(job, process);
            let _ = CloseHandle(process);
            if assigned.is_err() {
                let _ = CloseHandle(job);
                return None;
            }
            Some(Self { handle: job })
        }
    }
}

#[cfg(windows)]
impl Drop for ProcessJobGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.handle);
        }
    }
}

#[cfg(unix)]
pub struct ProcessJobGuard {
    pid: u32,
}

#[cfg(unix)]
impl ProcessJobGuard {
    /// 子进程在启动时已被放入以自身 PID 为组长的进程组（`process_group(0)`），
    /// 这里记录组长 PID，Drop 时向整个进程组发送 SIGKILL，连同它启动的子孙进程。
    pub fn attach_pid(pid: u32) -> Option<Self> {
        (pid > 0).then_some(Self { pid })
    }
}

#[cfg(unix)]
impl Drop for ProcessJobGuard {
    fn drop(&mut self) {
        // 负 PID 表示整个进程组；子孙进程各自可能有孙进程，因此必须按组清理。
        unsafe {
            libc::kill(-(self.pid as i32), libc::SIGKILL);
        }
    }
}

#[cfg(not(any(windows, unix)))]
pub struct ProcessJobGuard;

#[cfg(not(any(windows, unix)))]
impl ProcessJobGuard {
    pub fn attach_pid(_pid: u32) -> Option<Self> {
        Some(Self)
    }
}

pub fn executable_command(executable: &Path) -> Result<Command, String> {
    #[cfg(windows)]
    let mut command = {
        let extension = executable
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase();
        match extension.as_str() {
            "cmd" | "bat" => {
                if let Some((node_exe, script_args)) = resolve_windows_npm_cmd_shim(executable) {
                    let mut command = Command::new(node_exe);
                    command.args(script_args);
                    command
                } else {
                    // 非 npm 生成的 .cmd/.bat 必须经 cmd.exe 解释执行，而 cmd.exe
                    // 会对参数做变量展开与元字符再解析，无法安全承载不可信的
                    // Agent 参数。安全优先：要求改用 .exe，或使用标准 npm shim。
                    return Err(format!(
                        "无法安全地直接执行批处理文件 {}；请改用 .exe 可执行文件，或使用 npm 生成的 .cmd shim",
                        executable.display()
                    ));
                }
            }
            "ps1" => {
                return Err("Windows PowerShell 脚本不能直接作为 Agent 可执行文件；请指定 .exe、.cmd 或 .bat".into());
            }
            _ => Command::new(executable),
        }
    };

    #[cfg(not(windows))]
    let mut command = Command::new(executable);

    hide_console(&mut command);
    // Unix：让子进程成为独立进程组的组长，这样 ProcessJobGuard::drop 的
    // `kill(-pgid, SIGKILL)` 能一次清理整棵进程树（与 Windows Job Object 对齐）。
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(target_os = "macos")]
    extend_macos_command_environment(&mut command, Some(executable));
    Ok(command)
}

pub fn tokio_executable_command(executable: &Path) -> Result<tokio::process::Command, String> {
    Ok(tokio::process::Command::from(executable_command(
        executable,
    )?))
}

pub fn resolve_executable(path: PathBuf) -> Result<PathBuf, String> {
    #[cfg(windows)]
    {
        let extension = path.extension().and_then(OsStr::to_str).unwrap_or_default();
        if extension.is_empty() {
            for candidate_extension in ["exe", "com", "cmd", "bat"] {
                let candidate = path.with_extension(candidate_extension);
                if candidate.is_file() {
                    return Ok(candidate);
                }
            }
            return Err(format!(
                "{} 不是可执行的 Windows 程序；请指定 .exe、.cmd 或 .bat 文件",
                path.display()
            ));
        }
        if extension.eq_ignore_ascii_case("ps1") {
            return Err(
                "Windows PowerShell 脚本不能直接作为 Agent 可执行文件；请指定 .exe、.cmd 或 .bat"
                    .into(),
            );
        }
    }
    if !path.is_file() {
        return Err(format!("Agent 可执行文件不存在：{}", path.display()));
    }
    // Unix 上文件存在不代表能被 execve 执行：缺执行位时启动会失败（EACCES）。
    // PATH 中常残留解压/拷贝后丢了权限的文件，这里提前拒绝，留给发现逻辑跳过它。
    #[cfg(unix)]
    if !is_executable_file(&path) {
        return Err(format!("Agent 可执行文件没有执行权限：{}", path.display()));
    }
    Ok(path)
}

#[cfg(unix)]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .map(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

pub fn select_discovered(paths: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    // 排序只在 Windows 上生效（按 exe/cmd/ps1 优先级），其它平台保持发现顺序。
    #[allow(unused_mut)]
    let mut paths: Vec<PathBuf> = paths.into_iter().filter(|path| path.is_file()).collect();
    #[cfg(windows)]
    paths.sort_by_key(|path| {
        match path
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "exe" | "com" => 0,
            "cmd" | "bat" => 1,
            "ps1" => 3,
            _ => 2,
        }
    });
    paths
        .into_iter()
        .find_map(|path| resolve_executable(path).ok())
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    #[test]
    fn macos_commands_receive_the_augmented_path() {
        use super::{executable_command, system_command};
        use std::{ffi::OsStr, path::Path};

        let command = executable_command(Path::new("/zeditor-fixture/node-bin/codex")).unwrap();
        let path = command
            .get_envs()
            .find(|(name, _)| *name == OsStr::new("PATH"))
            .and_then(|(_, value)| value)
            .unwrap();
        assert_eq!(
            std::env::split_paths(path).next().as_deref(),
            Some(Path::new("/zeditor-fixture/node-bin"))
        );
        let command = system_command("git");
        let path = command
            .get_envs()
            .find(|(name, _)| *name == OsStr::new("PATH"))
            .and_then(|(_, value)| value)
            .unwrap();
        assert!(std::env::split_paths(path).any(|path| path == Path::new("/opt/homebrew/bin")));
    }

    #[test]
    fn child_path_includes_cli_runtime_and_discovery_fallbacks() {
        use super::extended_command_path;
        use std::path::PathBuf;

        let root = std::env::temp_dir().join("zeditor-command-path-fixture");
        let runtime = root.join("node-bin");
        let system = root.join("system-bin");
        let homebrew = root.join("homebrew-bin");
        let inherited = std::env::join_paths([&system]).unwrap();
        let path = extended_command_path(
            Some(&runtime.join("codex")),
            Some(&inherited),
            [homebrew.clone(), system.clone(), runtime.clone()],
        )
        .unwrap();
        assert_eq!(
            std::env::split_paths(&path).collect::<Vec<PathBuf>>(),
            vec![runtime, system, homebrew]
        );
    }

    #[test]
    fn system_command_path_keeps_inherited_priority_and_handles_missing_path() {
        use super::extended_command_path;
        use std::path::PathBuf;

        let root = std::env::temp_dir().join("zeditor-system-path-fixture");
        let system = root.join("system-bin");
        let homebrew = root.join("homebrew-bin");
        let inherited = std::env::join_paths([&system]).unwrap();
        let path = extended_command_path(None, Some(&inherited), [homebrew.clone()]).unwrap();
        assert_eq!(
            std::env::split_paths(&path).collect::<Vec<PathBuf>>(),
            vec![system, homebrew.clone()]
        );
        let path = extended_command_path(None, None, [homebrew.clone()]).unwrap();
        assert_eq!(
            std::env::split_paths(&path).collect::<Vec<_>>(),
            vec![homebrew]
        );
    }

    #[test]
    fn missing_or_empty_path_keeps_macos_system_tools_searchable() {
        use super::{extended_command_path, macos_binary_directories};
        use std::{ffi::OsStr, path::PathBuf};

        for inherited in [None, Some(OsStr::new(""))] {
            let path = extended_command_path(None, inherited, macos_binary_directories()).unwrap();
            let directories = std::env::split_paths(&path).collect::<Vec<_>>();
            for system in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
                assert!(
                    directories.contains(&PathBuf::from(system)),
                    "missing standard macOS tool directory: {system}"
                );
            }
        }
    }

    #[test]
    fn nvm_versions_are_ordered_numerically() {
        use super::nvm_version_directories;

        let root =
            std::env::temp_dir().join(format!("zeditor-nvm-fixture-{}", uuid::Uuid::new_v4()));
        for version in [
            "v9.11.2",
            "v18.19.0",
            "v20.11.1",
            "v22.1.0",
            "v20.10.0",
            "not-a-version",
        ] {
            std::fs::create_dir_all(root.join(version).join("bin")).unwrap();
        }
        // 没有 bin 子目录的版本目录（安装中断等）也必须被忽略。
        std::fs::create_dir_all(root.join("v21.0.0")).unwrap();
        let names: Vec<String> = nvm_version_directories(&root)
            .iter()
            .map(|bin| {
                bin.parent()
                    .unwrap()
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(
            names,
            vec!["v22.1.0", "v20.11.1", "v20.10.0", "v18.19.0", "v9.11.2"]
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn unix_discovery_requires_an_executable_bit() {
        use super::{resolve_executable, select_discovered};
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!(
            "zeditor-unix-exec-fixture-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let candidate = root.join("codex");
        std::fs::write(&candidate, "#!/bin/sh\n").unwrap();

        std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(resolve_executable(candidate.clone()).is_err());
        assert_eq!(select_discovered([candidate.clone()]), None);

        std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            resolve_executable(candidate.clone()).unwrap(),
            candidate.clone()
        );
        assert_eq!(select_discovered([candidate.clone()]), Some(candidate));
        std::fs::remove_dir_all(root).unwrap();
    }

    // 下方既有测试只在 Windows 上运行，平台无关的 PATH 测试显式导入依赖。
    #[cfg(windows)]
    use super::*;
    #[cfg(windows)]
    use std::fs;

    #[cfg(windows)]
    #[test]
    fn discovery_prefers_native_exe_over_npm_shims() {
        let root =
            std::env::temp_dir().join(format!("zeditor-process-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let shell_shim = root.join("codex");
        let cmd_shim = root.join("codex.cmd");
        let native_exe = root.join("codex.exe");
        fs::write(&shell_shim, "#!/bin/sh").unwrap();
        fs::write(&cmd_shim, "@echo off").unwrap();
        fs::write(&native_exe, []).unwrap();

        assert_eq!(
            select_discovered([shell_shim, cmd_shim, native_exe.clone()]),
            Some(native_exe)
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn path_discovery_does_not_need_a_shell_process() {
        let root =
            std::env::temp_dir().join(format!("zeditor-discovery-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let shim = root.join("opencode.cmd");
        fs::write(&shim, "@echo off").unwrap();

        assert_eq!(
            discover_in_directories("opencode", [root.clone()]),
            Some(shim)
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn official_extension_discovery_prefers_the_newest_codex_binary() {
        let root = std::env::temp_dir().join(format!(
            "zeditor-codex-extension-test-{}",
            uuid::Uuid::new_v4()
        ));
        let older = root
            .join("openai.chatgpt-1.0.0-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        let newer = root
            .join("openai.chatgpt-2.0.0-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        fs::create_dir_all(older.parent().unwrap()).unwrap();
        fs::create_dir_all(newer.parent().unwrap()).unwrap();
        fs::write(&older, []).unwrap();
        fs::write(&newer, []).unwrap();

        assert_eq!(
            official_codex_candidates_from_roots([root.clone()]),
            vec![newer, older]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn extension_version_sorting_is_numeric_not_lexicographic() {
        // 回归测试：字符串排序会把 "10.0.0" 排在 "9.0.0" 之前（即认为更旧）。
        let root = std::env::temp_dir().join(format!(
            "zeditor-codex-semver-test-{}",
            uuid::Uuid::new_v4()
        ));
        let nine = root
            .join("openai.chatgpt-9.0.0-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        let ten = root
            .join("openai.chatgpt-10.0.0-win32-x64")
            .join("bin")
            .join("windows-x86_64")
            .join("codex.exe");
        fs::create_dir_all(nine.parent().unwrap()).unwrap();
        fs::create_dir_all(ten.parent().unwrap()).unwrap();
        fs::write(&nine, []).unwrap();
        fs::write(&ten, []).unwrap();

        assert_eq!(
            official_codex_candidates_from_roots([root.clone()]),
            vec![ten, nine]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn claude_discovery_uses_native_npm_binary_before_cmd_shim() {
        let root = std::env::temp_dir().join(format!(
            "zeditor-claude-discovery-test-{}",
            uuid::Uuid::new_v4()
        ));
        let native = root
            .join("node_modules")
            .join("@anthropic-ai")
            .join("claude-code")
            .join("bin")
            .join("claude.exe");
        fs::create_dir_all(native.parent().unwrap()).unwrap();
        fs::write(&native, []).unwrap();

        assert_eq!(
            official_claude_candidates_from_roots([root.clone()]),
            vec![native]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn plain_cmd_without_npm_entry_is_rejected() {
        let root =
            std::env::temp_dir().join(format!("zeditor command test {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let shim = root.join("agent.cmd");
        fs::write(&shim, "@echo off\r\necho %1").unwrap();

        let error = executable_command(&shim)
            .expect_err("non-npm cmd shim must not be executed through cmd.exe");
        assert!(error.contains("无法安全地直接执行批处理文件"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn extracts_npm_cmd_shim_js_entry_and_rejects_traversal() {
        use super::extract_npm_shim_script;
        let npm_shim = "@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js\" %*\r\n";
        assert_eq!(
            extract_npm_shim_script(npm_shim).as_deref(),
            Some("node_modules\\@anthropic-ai\\claude-code\\cli.js")
        );

        let direct_dp0 = "@echo off\r\nnode \"%~dp0node_modules\\pkg\\bin.js\" %*\r\n";
        assert_eq!(
            extract_npm_shim_script(direct_dp0).as_deref(),
            Some("node_modules\\pkg\\bin.js")
        );

        // 对抗用例：路径穿越或环境变量注入必须被拒绝
        let traversal = "\"%_prog%\" \"%dp0%\\..\\..\\evil.js\" %*";
        assert_eq!(extract_npm_shim_script(traversal), None);
        let env_inject = "\"%_prog%\" \"%dp0%\\%EVIL%\\cli.js\" %*";
        assert_eq!(extract_npm_shim_script(env_inject), None);
        let drive_abs = "\"%_prog%\" \"%~dp0C:\\evil.js\" %*";
        assert_eq!(extract_npm_shim_script(drive_abs), None);
    }

    #[cfg(windows)]
    #[test]
    fn npm_cmd_shim_resolves_directly_to_node_and_preserves_metacharacters() {
        let Some(_) = resolve_windows_node_executable(&std::env::temp_dir()) else {
            return;
        };
        let root = std::env::temp_dir().join(format!(
            "zeditor-npm-shim-test-{}",
            uuid::Uuid::new_v4()
        ));
        let script = root.join("node_modules").join("demo").join("cli.js");
        fs::create_dir_all(script.parent().unwrap()).unwrap();
        fs::write(&script, "console.log(process.argv[2]);").unwrap();
        let shim = root.join("demo.cmd");
        fs::write(
            &shim,
            "@ECHO off\r\n\"%_prog%\" \"%dp0%\\node_modules\\demo\\cli.js\" %*\r\n",
        )
        .unwrap();

        let payload = "hello & echo INJECTED %PATH%";
        let output = executable_command(&shim)
            .unwrap()
            .arg(payload)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), payload);
        fs::remove_dir_all(root).unwrap();
    }
}
