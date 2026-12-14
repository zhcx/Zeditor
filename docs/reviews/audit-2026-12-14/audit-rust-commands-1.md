# `src-tauri/src/commands.rs`（1–2400 行）只读代码审计报告

## 1. 审计范围
- 全量通读 `src-tauri/src/commands.rs` 第 1–2400 行。

## 2. 发现清单（共 12 条）

### 1. `[高]` `create_file` 与 `rename_fs_item` 缺少防覆盖检查，导致已有文件被静默清空或永久覆盖（绕过回收站）
- 位置：`src-tauri/src/commands.rs:1480-1498, 1640-1646`（另见 `1502-1528`）
- 根因：`create_file` 用裸 `tokio::fs::write` 截断覆写（未用 `create_new(true)`）；`rename_fs_item` 直接 `tokio::fs::rename` 覆写已有文件（`Sidebar.tsx:509, 580` 均未检冲突）。

### 2. `[高]` `AUTHORIZED_FS_ROOTS` 授权边界多路径击穿，`upload_image` 信任前端 `cli_path` 可致任意命令执行
- 位置：`src-tauri/src/commands.rs:658-673, 1066-1071, 1100-1112, 1126-1167, 1403-1408, 1421-1477, 1785-1835, 1994-2043, 2047-2089`
- 根因：`read_folder("/")` 自授权；`upload_image` 信任前端 `settings` 直调 PicGo `cli_path`；`save_file_*`/`import_*` 缺授权；`canonicalize_or_parent` 用 `existing.exists()` 被悬空符号链接绕过。

### 3. `[高]` `assets_target_dir` 在 Windows 未拦截根相对/盘符相对路径，资源删除/优化缺授权根复核与图片扩展名校验
- 位置：`src-tauri/src/commands.rs:1704-1718, 1729-1747, 2105-2180, 2212-2265`
- 根因：`\Sensitive`/`C:Sensitive` 在 Windows `is_absolute()==false` 却覆盖基路径；`delete_image_asset` 无扩展名白名单直接 `remove_file`；`sanitize_media_file_name("")` 返回 `"media"` 使判空成死代码；`optimize_image_asset` 非原子覆写且不防符号链接。

### 4. `[高]` `resolve_media_sources` 与 `check_link_targets` 存在 Windows UNC 路径绕过，触发零点击 SMB/NTLM 泄露
- 位置：`src-tauri/src/commands.rs:1689-1696, 1849-1895, 1901-1903, 1954-1986`
- 根因：Windows 上 `\\attacker\share\img.png` 的 `is_absolute() == true`，直接跳过 `if !absolute && (... || is_unc_path ...)` 进入 `metadata()`；`is_unc_path` 漏判 `\/` 与 `/\` 混合斜杠。

### 5. `[高]` `reserve_asset_name` 仅按“同名同长度”判重且写盘无排他锁，导致不同素材被静默覆盖及并发粘贴竞态损毁
- 位置：`src-tauri/src/commands.rs:1750-1781, 1811-1827, 2019-2035, 2070-2082`
- 根因：`existing.len() == source_len` 误判同素材且调用方无条件覆写；秒级时间戳 + 无 `create_new(true)` TOCTOU。

### 6. `[高]` Windows `read_clipboard_text` 存在 OEM 编码中文乱码、GUI 弹黑框、过度截断尾换行及阻塞主线程四重缺陷
- 位置：`src-tauri/src/commands.rs:50-103`（重点 `65-77`）
- 根因：PowerShell 5.1 输出 CP936/GBK 被按 UTF-8 解码成乱码；缺 `CREATE_NO_WINDOW`；`trim_end_matches` 吃掉有效空行；同步 `.output()` 阻塞线程。

### 7. `[中]` `register_authorized_root` 未做祖先包含去重，展开 >16 个子目录后驱逐工作区根目录
- 位置：`src-tauri/src/commands.rs:1403-1411, 1432-1443`

### 8. `[中]` `settings.json` 与 `recent_files.json` 非原子覆写，存在崩溃配置丢失、并发损坏与 Unix `0644` 密钥暴露窗口
- 位置：`src-tauri/src/commands.rs:600-627, 638-655, 1183-1250`

### 9. `[中]` `write_file_bytes_atomic_inner` 锁前元数据 TOCTOU、跨卷 `set_permissions` 硬失败及平台锁/占用差异
- 位置：`src-tauri/src/commands.rs:919-944, 946-1023`

### 10. `[中]` `save_file_content_checked` 冲突读回强制按旧编码解码并静默吞错；文本读取命令缺少文件体积上限
- 位置：`src-tauri/src/commands.rs:1030-1063, 1138-1162`

### 11. `[中]` `read_folder_nodes` 单条目 `metadata()` 报错中断整目录加载，Unix 符号链接目录被静默过滤，`is_workspace_file` 无点文件名误判
- 位置：`src-tauri/src/commands.rs:1252-1401`

### 12. `[低]` `export_pdf` 临时目录明文文件泄漏、`export_html` 误注入 `window.print()`、`reveal_in_file_manager` 跨平台路径缺陷
- 位置：`src-tauri/src/commands.rs:14-43, 723-766, 822-866`
