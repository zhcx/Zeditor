//! 设置 → 文件关联：列出 `tauri.conf.json` 里的文件关联分组，并让用户选择
//! 哪些分组的扩展名由 Zeditor 作为默认打开方式。
//!
//! 可执行脚本（bat / cmd / ps1 / vbs 等）在配置中是独立的 `Zeditor.Script`
//! 分组（`rank: Alternate`，macOS 只作为备选打开方式），Windows 安装脚本
//! 会在 NSIS 挂钩里把默认值还原并把 Zeditor 写入 OpenWithProgids——因此
//! 这里也把它们作为可选项展示，但用 `recommended_default = false` 提醒。

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationGroupInfo {
    pub name: String,
    pub description: String,
    pub extensions: Vec<String>,
    pub rank: Option<String>,
    /// 是否建议作为默认打开方式（Script 分组为 false）。
    pub recommended_default: bool,
    /// 当前系统里该分组是否由 Zeditor 持有默认值。
    pub enabled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationSettings {
    pub platform: String,
    pub groups: Vec<FileAssociationGroupInfo>,
}

struct ConfiguredGroup {
    name: String,
    description: String,
    extensions: Vec<String>,
    rank: Option<String>,
}

fn configured_groups() -> Vec<ConfiguredGroup> {
    let text = include_str!("../tauri.conf.json");
    let root: serde_json::Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    root.get("bundle")
        .and_then(|bundle| bundle.get("fileAssociations"))
        .and_then(|associations| associations.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name")?.as_str()?.to_string();
                    let description = item.get("description")?.as_str().unwrap_or("").to_string();
                    let extensions = item
                        .get("ext")?
                        .as_array()?
                        .iter()
                        .filter_map(|value| value.as_str().map(str::to_string))
                        .collect::<Vec<_>>();
                    let rank = item
                        .get("rank")
                        .and_then(|value| value.as_str())
                        .map(str::to_string);
                    Some(ConfiguredGroup {
                        name,
                        description,
                        extensions,
                        rank,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(windows)]
fn wide_str(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 直接读 HKCR 的默认值（合并视图）。
/// 之前每个扩展名全新起一个 `reg.exe query` 子进程（一次设置页要起几十个），
/// 在 Windows 上一次点击要等几秒；改用 Win32 Registry API 后同进程内毫秒级。
#[cfg(windows)]
fn ext_owner(ext: &str) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CLASSES_ROOT, RRF_RT_REG_SZ};

    let subkey = wide_str(&format!(".{}", ext));
    let value_name = wide_str("");
    let mut size: u32 = 0;
    let status = unsafe {
        RegGetValueW(
            HKEY_CLASSES_ROOT,
            PCWSTR(subkey.as_ptr()),
            PCWSTR(value_name.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size),
        )
    };
    if status.0 != 0 || size == 0 {
        return None;
    }
    let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
    let status = unsafe {
        RegGetValueW(
            HKEY_CLASSES_ROOT,
            PCWSTR(subkey.as_ptr()),
            PCWSTR(value_name.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if status.0 != 0 {
        return None;
    }
    let owner = String::from_utf16_lossy(&buffer)
        .trim_end_matches('\0')
        .trim()
        .to_string();
    if owner.is_empty() {
        None
    } else {
        Some(owner)
    }
}

fn group_enabled(group: &ConfiguredGroup) -> bool {
    #[cfg(windows)]
    {
        group.extensions.iter().any(|ext| {
            ext_owner(ext)
                .map(|owner| owner.to_ascii_lowercase().starts_with("zeditor."))
                .unwrap_or(false)
        })
    }
    #[cfg(not(windows))]
    {
        group.rank.as_deref() != Some("Alternate")
    }
}

#[tauri::command]
pub fn get_file_association_settings() -> FileAssociationSettings {
    let platform = std::env::consts::OS.to_string();
    let groups = configured_groups()
        .into_iter()
        .map(|group| {
            let recommended_default = group.rank.as_deref() != Some("Alternate");
            FileAssociationGroupInfo {
                enabled: group_enabled(&group),
                name: group.name,
                description: group.description,
                extensions: group.extensions,
                rank: group.rank,
                recommended_default,
            }
        })
        .collect();
    FileAssociationSettings { platform, groups }
}

#[cfg(windows)]
fn icon_file_for_group(group_name: &str) -> Option<&'static str> {
    match group_name {
        "Zeditor.Markdown" => Some("markdown-file.ico"),
        "Zeditor.Text" => Some("text-file.ico"),
        "Zeditor.Code" => Some("code-file.ico"),
        "Zeditor.Script" => Some("script-file.ico"),
        "Zeditor.Canvas" => Some("canvas-file.ico"),
        _ => None,
    }
}

#[cfg(windows)]
fn write_hkcu_registry_sz(subkey_path: &str, value_name: &str, value: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    let subkey = wide_str(subkey_path);
    let value_name = wide_str(value_name);
    let mut key = HKEY::default();
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            None,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut key,
            None,
        )
    };
    if status.0 != 0 {
        return Err(format!("无法打开注册表项：{}", status.0));
    }
    let data = wide_str(value);
    let bytes = unsafe { core::slice::from_raw_parts(data.as_ptr().cast::<u8>(), data.len() * 2) };
    let status =
        unsafe { RegSetValueExW(key, PCWSTR(value_name.as_ptr()), None, REG_SZ, Some(bytes)) };
    unsafe {
        let _ = RegCloseKey(key);
    }
    if status.0 != 0 {
        Err(format!("无法写入注册表：{}", status.0))
    } else {
        Ok(())
    }
}

#[cfg(windows)]
fn set_hkcu_value(ext: &str, open_with: bool, value_name: &str, value: &str) -> Result<(), String> {
    let subkey = if open_with {
        format!("Software\\Classes\\.{}\\OpenWithProgids", ext)
    } else {
        format!("Software\\Classes\\.{}", ext)
    };
    write_hkcu_registry_sz(&subkey, value_name, value)
}

#[cfg(windows)]
fn sync_group_default_icon(group_name: &str) {
    let Some(icon_file) = icon_file_for_group(group_name) else {
        return;
    };
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(exe_dir) = exe.parent() else {
        return;
    };
    let icon_path = exe_dir.join("icons").join(icon_file);
    if !icon_path.is_file() {
        return;
    }
    let icon_value = format!("\"{}\",0", icon_path.display());
    let _ = write_hkcu_registry_sz(
        &format!("Software\\Classes\\{group_name}\\DefaultIcon"),
        "",
        &icon_value,
    );
}

#[cfg(windows)]
fn notify_shell_associations_changed() {
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}

/// 打开/关闭某一分组：开启时把 `.ext` 的默认值写成该分组自己的 ProgID，
/// 关闭时把默认值清空（右键「打开方式」由 OpenWithProgids 保留）。
#[tauri::command]
pub fn set_file_association_group_enabled(group_name: String, enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let groups = configured_groups();
        let group = groups
            .iter()
            .find(|item| item.name == group_name)
            .ok_or_else(|| format!("未知的文件关联分组：{group_name}"))?;
        if enabled {
            sync_group_default_icon(&group.name);
        }
        for ext in &group.extensions {
            if enabled {
                set_hkcu_value(ext, false, "", &group.name)?;
                set_hkcu_value(ext, true, &group.name, "")?;
            } else {
                let owner = ext_owner(ext).unwrap_or_default();
                if owner.to_ascii_lowercase().starts_with("zeditor.") {
                    set_hkcu_value(ext, false, "", "")?;
                }
            }
        }
        notify_shell_associations_changed();
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (group_name, enabled);
        Err("当前平台请在系统「打开方式」或 Finder 的「显示简介」中调整".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configured_group_lists_split_executable_scripts() {
        let groups = configured_groups();
        let script = groups
            .iter()
            .find(|group| group.name == "Zeditor.Script")
            .expect("script group");
        assert_eq!(script.rank.as_deref(), Some("Alternate"));
        for ext in ["bat", "cmd", "ps1", "vbs"] {
            assert!(
                script.extensions.iter().any(|item| item == ext),
                "script group should contain {ext}"
            );
        }
        let code = groups
            .iter()
            .find(|group| group.name == "Zeditor.Code")
            .expect("code group");
        for ext in ["bat", "cmd", "ps1"] {
            assert!(
                !code.extensions.iter().any(|item| item == ext),
                "code group must not contain {ext}"
            );
        }
    }
}
