# Rust 批次 B（数据完整性与并发稳定性）完成报告 — 2026-12-14

依据 `docs/reviews/2026-12-14-audit-handoff-v2.md` §5 批次 B 清单，共 13 项；另处理批次 A `R9-H1` 引入的单文件授权回归。

## 门禁结果

| 检查 | 结果 |
| --- | --- |
| `cargo test --locked` | **317 passed / 0 failed / 10 ignored**（zeditor），另 `mcp_server` **3 passed** |
| `cargo clippy --all-targets` | 通过（0 warning） |
| `npx tsc -b` | 通过 |
| `npm run lint` | 通过 |
| `npm test` | **1190 passed / 0 failed** |
| `cargo fmt --check` | 未运行；批次 A 已确认仓库有 41 个既存格式差异 |

说明：`npm test` 曾因两处 Rust 源码文本断言失败，已同步更新 `tests/macosClipboard.test.ts:81`（`read_clipboard_text` 现在为 `pub async fn`）与 `tests/macosAdaptation.test.ts:276-279`（`ExitState` 已从单 `AtomicBool` 变为带前端就绪/序号/时间戳字段的结构体）。

## 单文件授权回归（R9-H1 配套）

- `src-tauri/src/commands.rs`：新增 `APP_HANDLE: OnceLock<AppHandle>`、`init_app_handle`、`AUTHORIZED_FS_FILES`（canonical 文件白名单，上限 64）与 `authorize_os_opened_file`；`ensure_fs_authorized` 除既有工作区根外，还接受 Tauri fs scope 中由对话框授予的路径（`app.try_fs_scope().is_allowed`）以及操作系统传入的单个文件。
- `src-tauri/src/main.rs`：启动、单实例、macOS `Opened`（均走 `take_pending_open_files`）与拖放 `Drop` 的文件会登记为可读单文件。
- 未新增可任意授权的 IPC 命令；对话框选中的文件/保存目标由 Tauri 插件自身写入 fs scope。
- 新增 `commands::single_file_authorization_tests::os_opened_file_grants_exactly_that_file_only`。

## 逐项情况

| 编号 | 状态 | 本轮改动 |
| --- | --- | --- |
| `R1-H6` | 关闭 | `read_clipboard_text` 改 `async`，阻塞式剪贴板调用移入 `spawn_blocking`（`read_clipboard_text_blocking`）。 |
| `R2-H2` | 关闭 | 工作区扫描去重 `seen_dirs`/`seen_files`、返回 `truncated`；`apply_replace` 不走旧缓存，目录项超限直接拒绝替换；替换写盘走 `write_file_bytes_atomic_path` + 符号链接检查；失败按原内容逆序回滚；成功后清空扫描缓存。 |
| `R2-H3` | 关闭 | 维基引用改为按「链接实际解析到的文件」重写（`wiki_link_points_to_old`/`same_fs_identity`），不再仅比较 stem，重命名后自引用可更新、同名不同目录不误伤；写盘用 `FileVersion::from_bytes` CAS，冲突或失败对已写文件做 CAS 回滚。 |
| `R2-H5` | 关闭 | `copy_fs_item` 用 `symlink_metadata` 区分文件/目录，拒绝符号链接与特殊文件；目录复制限深度 64、条目 20 000；目标文件用 `create_new` 防 TOCTOU，失败清理半成品。 |
| `R3-H4` | 关闭 | `ExitState` 增加 `allow_exit`/`frontend_ready`/`request_seq`/`acknowledged_seq`/`last_request_ms`；新增 `mark_frontend_ready`、`acknowledge_exit_request`、`reset_exit_request` 命令。macOS `ExitRequested`：前端未就绪直接放行；已就绪则 `prevent_exit` + emit 并带序号，2 秒内未收到 ack 强制退出；2 秒内第二次 ⌘Q 强制退出；前端取消后清空 force window。App.tsx 注册监听后置就绪、收到请求先 ack、`finally` 复位。 |
| `R3-H5` | 关闭 | `LocalHistory` 迁移改用暂存目录（`.migrate-{new_id}-{uuid}`）→ 写完索引与版本文件 → 原子改名生效，失败逆序回滚并清理暂存目录；清理旧目录失败会报错而不是静默成功。 |
| `R3-H6` | 关闭 | 索引/版本写入用 `write_durable`（`create_new` + `sync_all`）、`rename_replace`（Windows 重试）与 `sync_directory`；`prune` 先计算再写索引、再删版本文件；删除与恢复顺序调整；新增 1 GiB 全局配额（超限拒绝并清理可删版本）；5 个 async 命令改 `spawn_blocking`。 |
| `R3-H7` | 关闭 | Windows 重解析点判定改用 `FileTypeExt::is_symlink_dir/is_symlink_file` 替代 `0x400`；`copy_exclusive` 用 `metadata.file_type().is_symlink_dir` 而非 `source.is_dir()`；Unix 先去尾斜杠再 `symlink_metadata`（`lstat` 不跟随）。 |
| `R4-H1` | 关闭 | `imaging.rs` 新增 `find_img_tag`（大小写不敏感匹配 `<img`）与 `find_img_src_range`（只匹配真正 `src=`，不误命中 `data-src=`）；`file_url_from_path` 处理 `\\?\` / `\\?\UNC\` 前缀与 UNC 路径。 |
| `R7-H3` | 关闭 | Unix 新增 `ProcessJobGuard`：`process_group(0)` + `kill(-pid, SIGKILL)`；`list_pi_models`/`list_codex_models` 挂 `ProcessJobGuard`，超时先 `kill` 再 `wait`；`run_output` 改 `spawn` + `wait_with_output` 任务并在超时后 abort；`bridge.rs` 同样挂 Job；新增 `[target.'cfg(unix)'.dependencies] libc = "0.2"`。 |
| `R7-H6` | 关闭 | 权限桥请求改写临时文件再 rename；`watch_permission_bridge` 用 `permission_watcher_running` 去重并循环识别空闲状态；`SessionRuntime` 加 `closed`，`agent_discard_session` 立即置位，watcher 随会话结束退出。 |
| `R7-H7` | 关闭 | `AgentSupervisor` 新增 `start_guard: Mutex<()>`，`agent_start_turn` 的「同工作区运行中检查 → 置 Running」串行化；`spawn_opencode_turn` 新增 200ms 进程退出监控（完成后 `finish_session` + `persist_runtime`）；OpenCode SSE 流中断/EOF 在仍运行或等待审批时收尾为 Error。 |
| `R9-M5` | 关闭 | `McpBridge` 新增 `lifecycle: Mutex<()>`；`start()` 与 `stop()` 持锁串行；`start` 失败时回滚 `running`、`port`、`shutdown` 并清理 bridge 文件。 |

## 测试补充

- `commands::single_file_authorization_tests::os_opened_file_grants_exactly_that_file_only`
- `commands::wiki_link_tests::wiki_reference_update_rewrites_only_links_that_resolve_to_the_renamed_note`
- `imaging::tests::ignores_data_src_and_embeds_uppercase_img_src`
- `main::tests::exit_guard_bypasses_when_frontend_is_not_ready_or_second_quit_is_recent`
- `main::tests::exit_guard_acknowledgement_must_match_the_requests_sequence`
- 同步更新两处前端源码文本断言：`tests/macosClipboard.test.ts`、`tests/macosAdaptation.test.ts`。

## 剩余风险 / 有意取舍

1. **Unix / macOS 路径未实机验证**：`ProcessJobGuard` 的 `process_group`/`killpg` 与 macOS `ExitRequested` 新逻辑均带 `cfg` 分支；本轮只在 Windows 跑通编译与单测，未做 macOS/Unix E2E。
2. **单文件授权仍有覆盖盲区**：通过 Linux/Windows 对话框、拖放、命令行/单实例、macOS `Opened`、或工作区根内打开的文件都可读；但「最近文件」等直接传给 `openFile` 的路径若既不在授权根、也不在 fs scope，仍会被 `read_text_document` 拒绝。`AUTHORIZED_FS_FILES` 上限 64，旧 OS 传入文件可能被淘汰。
3. **`R1-H2` / `R5-H3` 仍为批次 A 的部分关闭状态**：`read_folder` 的自授权信任边界未做架构性改造；`R5-H3` 未全局拒绝版本路径 `%5C`（保留既有 Unix 往返语义）。
4. 未做实机验证：Windows `msiexec` 自动更新、PicGo/S3 真实服务、Chrome PDF 导出、macOS WKWebView、OpenCode SSE/进程异常退出、MCP 并发启停竞争；`cargo fmt --check` 未运行。
5. 文档：本文件替代 `docs/reviews/2026-12-14-audit-handoff-v2.md` §5 中批次 B 的待办状态（批次 A 剩余项见 `2026-12-14-rust-batch-a-report.md`）。
