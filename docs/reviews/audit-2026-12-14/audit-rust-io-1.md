# Rust Core IO Part 1 (`converter/recycle/recovery/main/local_history`) 只读审计报告

## 1. 审计范围
- 100% 逐行通读：`converter.rs` (1-1153)、`recycle.rs` (1-1006)、`recovery.rs` (1-615)、`main.rs` (1-601)、`local_history.rs` (1-410)。

## 2. 发现清单（共 12 条）

### 1. `[高]` `converter.rs` 签名校验默认 Fail-Open，离线导入无验签直接执行二进制
- 位置：`src-tauri/src/converter.rs:175-185, 204-218, 321-325, 402-405, 599-603, 616, 804-826`
- 根因：`public_key()` 未设 `CONVERTER_MANIFEST_PUBLIC_KEY` 或格式错时返回 `None` 跳过验签；`import_converter_module` 无 `ensure_fs_authorized` 且 `expected_archive_sha256: None`，随后在 `health_check` 直接执行压缩包内二进制。

### 2. `[高]` `converter.rs` `validate_metadata` 未校验 `metadata.version`，导致路径穿越与任意目录删除/写入
- 位置：`src-tauri/src/converter.rs:165-167, 285-312, 619-629`
- 根因：`root.join(&metadata.version).join(&metadata.target)` 未校验 `version`，绝对路径或 `..` 可逃逸并触发 `remove_dir_all` / `rename`。

### 3. `[高]` `main.rs` `--agent-permission-hook` 失败时以退出码 `0` 静默返回，权限审批钩子可能 Fail-Open
- 位置：`src-tauri/src/main.rs:233-246`（关联 `agent/mod.rs:1915`）
- 根因：失败分支仅 `eprintln!` 后 `return`（退出码 0 + 空 stdout），未输出显式 `"deny"` JSON 或非零退出码。（具体放行行为依赖 Claude CLI 版本，「待验证」）

### 4. `[高]` `main.rs` macOS `ExitRequested` 无前端就绪握手与兜底，启动期吞退出及无法退出死锁
- 位置：`src-tauri/src/main.rs:34-41, 462-465, 500-514`
- 根因：窗口先 show 后前端才挂载监听器，且无 WebView 存活/超时兜底，WebView 崩溃或 JS 致命错时永久 `prevent_exit()`。

### 5. `[高]` `local_history::migrate` 非原子逐文件迁移致脑裂不可重试，且 `list()` 盲目建空目录阻断回迁
- 位置：`src-tauri/src/local_history.rs:169-178, 216-238`
- 根因：`migrate` 逐个 rename 文件且中途失败无回滚；`list()` 即使无历史也调用 `write_index` 建目录；`list()` 先 `prune`（按 `remove(0)`）后排序。

### 6. `[高]` `local_history` 写入缺 `sync_all`、先删旧文件后更索引且 5 个 `async` 命令阻塞 Tokio 线程
- 位置：`src-tauri/src/local_history.rs:9-12, 69, 73-83, 127, 160-166, 189-193, 200-214, 251-303`
- 根因：无 `sync_all`/失败清理/Windows rename 重试；`prune`/`delete` 先删 `.md` 再写 `index.json`；5 个 `async` 命令直接在 Tokio 线程持同步 `HISTORY_LOCK` 做磁盘 I/O；无全局磁盘配额。

### 7. `[高]` `recycle.rs` Windows `is_link` 误伤云盘重解析点且符号链接恢复缺陷；Unix 尾斜杠绕过链接检查
- 位置：`src-tauri/src/recycle.rs:65-73, 380-406`
- 根因：Windows `0x400` (`FILE_ATTRIBUTE_REPARSE_POINT`) 命中 OneDrive Files On-Demand 等云盘重解析点（「待验证」）；`copy_exclusive` 用 `source.is_dir()` 对断链误判；Unix 尾斜杠使 `lstat` 跟随符号链接绕过 `is_link`。

### 8. `[中]` `converter.rs` 解压无体积/条目数上限（Zip Bomb）且外部进程管道无内存上限、超时不杀进程树
- 位置：`src-tauri/src/converter.rs:490-518, 859, 915-982`
- 根因：未限 zip 条目数和解压总字节；stdout/stderr `read_to_end` 与 `read_to_string` 无上限；超时仅 `child.kill()` 不杀孙进程且 `Err(_)` 返回空 stderr 使报错详情成死代码。

### 9. `[中]` `converter.rs` 模块安装/卸载并发竞争、非原子替换、`health_check` 无超时阻塞并静默吞错
- 位置：`src-tauri/src/converter.rs:536-576, 619-643, 766-796, 829-844`
- 根因：`health_check` 同步 `.output()` 无超时且失败仍返回 `Ok(())`；`uninstall_converter_module` 未持 `install_lock`；`install_converter_module` 同步阻塞 Tokio 线程；`cleanup_old_versions` 在激活后失败误报整体失败。

### 10. `[中]` `recycle.rs` 持久化缺重试/清理、历史目录无限膨胀、macOS 状态失真与失败暂存幽灵条目
- 位置：`src-tauri/src/recycle.rs:48-50, 140-144, 153, 168-214, 290-306, 354-367, 518-558`
- 根因：`write_record` 无临时文件清理与 Windows rename 重试；失败暂存记录在文件移动后变幽灵条目；restored 记录永不清理；macOS `NativeTrash::list()` 恒 Err 使 `available` 永真。

### 11. `[中]` `recovery.rs` 时钟回拨静默丢弃自动保存、单文件损坏永久瘫痪恢复功能与高频写放大
- 位置：`src-tauri/src/recovery.rs:50-89, 103-141, 279-304`
- 根因：`current.updated_at > snapshot.updated_at` 静默 return `Ok(())`；损坏 JSON/单条不合法无隔离自愈；单次 `upsert` 多次全量序列化；崩溃残留 `.tmp-*` 不清理。

### 12. `[中]` `main.rs` 临时目录固定日志路径风险、`panic = "abort"` 绕过退出清理及启停生命周期竞态
- 位置：`src-tauri/src/main.rs:156-191, 209-224, 247-275, 445-454, 475-478`（关联 `Cargo.toml:68`）
- 根因：`log_startup` 写固定 `/tmp/zeditor_crash.log` 无轮转且 Unix 有符号链接风险；`panic = "abort"` 跳过 `RunEvent::Exit`；setup 异步启动 `McpBridge::start()` 与 Exit 清理存在竞态；`openable_document_paths` 未过滤 `--flag=a.json`。
