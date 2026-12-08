//! 桥接配置路径解析：主程序（写）与 `zeditor_mcp_server` sidecar（读）共用，
//! 保证两端对 `mcp_bridge.json` 位置的理解永远一致，杜绝路径漂移。
//!
//! 规范位置为固定的 `zeditor` 配置目录（不依赖 Tauri identifier），
//! 同时兼容旧版主程序使用的 Tauri identifier 目录（`com.zeditor.desktop`）。
//!
//! 本模块必须保持自包含（仅依赖 std），以便主程序库与 sidecar 二进制
//! 通过 `#[path]` 分别内联编译同一份文件。

use std::path::PathBuf;

/// 桥接信息文件名（含端口与每次启动生成的随机令牌）。
pub const BRIDGE_INFO_FILE: &str = "mcp_bridge.json";
/// 规范的固定配置目录名（与 sidecar 约定一致，不依赖 Tauri identifier）。
pub const CONFIG_DIR_NAME: &str = "zeditor";
/// 旧版主程序使用的 Tauri identifier 目录（对应 `tauri.conf.json` 的 identifier），
/// 仅作为兼容回退搜索路径。
pub const LEGACY_CONFIG_DIR_NAME: &str = "com.zeditor.desktop";

/// 用户主目录：Windows 用 USERPROFILE，Unix 用 HOME。
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(PathBuf::from))
}

/// 跨平台配置基础目录：Windows `%APPDATA%`、macOS `~/Library/Application Support`、
/// Linux `$XDG_CONFIG_HOME` 或 `~/.config`。
fn config_base_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        home_dir().map(|home| home.join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| home_dir().map(|home| home.join(".config")))
    }
}

/// 规范的桥接配置目录（Windows 为 `%APPDATA%\zeditor`）。
/// 仅主程序使用；sidecar 走 `bridge_candidate_paths`，故此上下文可能未引用。
#[allow(dead_code)]
pub fn bridge_config_dir() -> Option<PathBuf> {
    config_base_dir().map(|base| base.join(CONFIG_DIR_NAME))
}

/// 主程序写入的桥接文件路径（规范固定目录）。
/// 仅主程序使用；sidecar 走 `bridge_candidate_paths`，故此上下文可能未引用。
#[allow(dead_code)]
pub fn bridge_info_path() -> Option<PathBuf> {
    bridge_config_dir().map(|dir| dir.join(BRIDGE_INFO_FILE))
}

/// sidecar 按顺序搜索的桥接文件候选路径：规范固定目录优先，
/// 旧版 Tauri identifier 目录回退。返回空表示无法定位配置基础目录。
pub fn bridge_candidate_paths() -> Vec<PathBuf> {
    let Some(base) = config_base_dir() else {
        return Vec::new();
    };
    vec![
        base.join(CONFIG_DIR_NAME).join(BRIDGE_INFO_FILE),
        base.join(LEGACY_CONFIG_DIR_NAME).join(BRIDGE_INFO_FILE),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_config_dir_uses_fixed_zeditor_name() {
        if let Some(dir) = bridge_config_dir() {
            assert!(
                dir.ends_with(CONFIG_DIR_NAME),
                "配置目录应以 {CONFIG_DIR_NAME} 结尾：{}",
                dir.display()
            );
            assert!(dir.parent().is_some(), "配置目录应有父目录");
        }
    }

    #[test]
    fn bridge_info_path_joins_fixed_dir_with_file_name() {
        if let Some(path) = bridge_info_path() {
            assert_eq!(
                path.file_name().and_then(|n| n.to_str()),
                Some(BRIDGE_INFO_FILE)
            );
            assert_eq!(path, bridge_config_dir().unwrap().join(BRIDGE_INFO_FILE));
        }
    }

    #[test]
    fn candidate_paths_prefer_fixed_then_legacy_dir() {
        let candidates = bridge_candidate_paths();
        if candidates.is_empty() {
            return; // 无配置基础目录（极少见，如无 APPDATA/HOME）
        }
        assert_eq!(candidates.len(), 2);
        assert!(candidates[0].to_string_lossy().contains(CONFIG_DIR_NAME));
        assert!(candidates[1]
            .to_string_lossy()
            .contains(LEGACY_CONFIG_DIR_NAME));
        for path in &candidates {
            assert_eq!(
                path.file_name().and_then(|n| n.to_str()),
                Some(BRIDGE_INFO_FILE)
            );
        }
    }
}
