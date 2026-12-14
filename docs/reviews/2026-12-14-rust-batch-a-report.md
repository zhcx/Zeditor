# Rust 批次 A（安全高危）完成报告 — 2026-12-14

依据 `docs/reviews/2026-12-14-audit-handoff-v2.md` §5 批次 A 清单，共 17 项。本报告汇总本轮落地情况与验证结果。

## 门禁结果

| 检查 | 结果 |
| --- | --- |
| `cargo test --locked` | **312 passed / 0 failed / 10 ignored**（zeditor），另 `mcp_server` **3 passed** |
| `cargo clippy --locked --all-targets` | 通过（0 warning） |
| `npx tsc -b` | 通过 |
| `npm run lint` | 通过 |
| `npm test` | **1190 passed / 0 failed** |
| `cargo fmt --check` | 未通过：41 个文件有仓库既存格式差异，未做全仓格式化 |

## 逐项情况

| 编号 | 状态 | 本轮改动 |
| --- | --- | --- |
| `R1-H2` | 部分关闭（见剩余风险） | `upload_image` / `upload_image_bytes` 改为 Rust 从磁盘设置读配置（不再信前端 `settings`），前端两处调用同步；`save_file_bytes` / `save_file_content` / `save_file_content_checked` 与 `import_media_asset` / `import_image_asset` / `import_image_bytes` 补 `ensure_fs_authorized`；`read_folder` 要求目录、拒绝盘符/UN/UNC 根目录后再注册授权根。 |
| `R1-H3` | 关闭 | `delete_image_asset` / `optimize_image_asset` 拒绝空 `asset_name`（不再被 sanitize 成 `media`）；`optimize_image_asset` 补 `is_image_extension` 与 canonical 目标授权；新增 `write_webp_atomically`（临时文件 `create_new` + `sync_all` + 改名），拒绝对符号链接/目录目标的覆盖；补 `optimize_image_asset_rejects_non_regular_webp_target` 测试。 |
| `R1-H5` | 关闭 | 资源复用改为 SHA-256 内容比对；导入写入 `create_new` 防 TOCTOU；同名但内容不同时生成带内容哈希/随机后缀的新名。 |
| `R2-H1` | 关闭 | `update_wiki_references` 对 `old_path` / `new_path` / `roots` 及逐个写入目标做 `ensure_fs_authorized` 校验。 |
| `R2-H4` | 关闭 | `resolve_wiki_link` / `find_wiki_backlinks` 对 `document_path` 与每个 root 做授权校验；`resolve_wiki_path` 的 `canonicalize` 失败/越根改为 fail-closed。 |
| `R2-H6` | 关闭 | `UpdateInfo` 携带 `asset_digest`；下载强制校验 SHA-256 摘要，缺失即拒绝；`https_only(true)` + 重定向域名白名单（最多 5 跳）；唯一临时文件流式落盘、校验大小/摘要后改名，失败清理；`finalize_update_install` 绑定当次下载（一次性 pending 槽）、`msiexec.exe` 用 System32 绝对路径、退出改 `app.exit(0)`。 |
| `R2-H7` | 关闭 | `link_preview` 加 `ensure_fs_authorized` 并改为 `spawn_blocking`，不阻塞异步运行时。 |
| `R4-H2` | 关闭 | PDF Chrome 导出补 `Emulation::SetScriptExecutionDisabled(true)`，CSP 补 `object-src 'none'` / `frame-src 'none'` / `base-uri 'none'` 等限制。 |
| `R4-H3` | 关闭 | PicGo 配置改由 Rust 读磁盘设置；`server_url` 解析为 URL，仅允许 http/https + loopback 主机，禁 userinfo/query/fragment；CLI 加 `--` 传参、`kill_on_drop`、超时、Windows `CREATE_NO_WINDOW`；HTTP 请求加超时/禁重定向。 |
| `R4-H4` | 关闭 | S3 endpoint 做 URL 解析 + 仅 HTTPS + 阻断内网/回环/metadata 主机、DNS 解析所有地址均校验并钉 IP；`S3Config` 手写 `Debug` 隐藏 `secret_key`；签名 Host/路径统一按 URL origin 计算。 |
| `R5-H3` | 部分关闭（见剩余风险） | `validate_manifest_namespace` 增加 snapshot 扩展名白名单（`.md`/`.markdown`）并核对版本 ID 前缀；basename 中 `%5c` 仍拒绝；修复扩展名切片 bug（原实现会得到 `md` 而非 `.md`）。 |
| `R7-H1` | 关闭 | 非 npm 的 `.cmd`/`.bat` 不再回退到 `cmd.exe /D /S /C call`，直接返回可执行提示；npm 生成的 `.cmd` shim 继续解析为 `node.exe` 直调并保留元字符测试。 |
| `R7-H2` | 关闭 | 新增 `normalized_workspace_root`（剥 `\\?\`）用于 `session.workspace_root` / `worktree_path` 及恢复比较；`is_hard_denied` 改词法切分 + canonicalize 校验，支持尾斜杠边界、UNC/根相对路径、拒绝 `git push` 各类 token 变体。 |
| `R7-H4` | 关闭 | `PorcelainEntry` 保留 `ORIG_PATH`；`apply_changes` 校验 `selected ⊆ changes.files`、拒绝仓库相对路径穿越、拒绝 symlink 补丁（120000）、重新读取当前状态校验原文件未被改动；`agent_apply_changes` 加 `apply_lock`，只局部合并 `base_commit` / `baseline_hashes` / `has_changes`。 |
| `R7-H5` | 关闭 | `claude_hook_command` 修复 Windows hook 元字符：PowerShell `-EncodedCommand`（UTF-16LE Base64），Unix 用单引号转义；`bridge.rs` Claude/OpenCode/DSH 提示词前加 `--`；`resolve_worktree_context_paths` 对每轮 context path 二次 `canonicalize` 并要求在 worktree 内。 |
| `§4.2-H1` | 关闭 | DSH headless 全权限门控：`SessionRuntime.dsh_full_access_confirmed` 原子位；`agent_start_turn` / `agent_set_approval_mode` 要求显式确认，`agent_respond_approval` 禁止运行中升级；默认 `workspace-write`；前端 AgentPanel 每回合确认（切换会话自动失效），agentStore 透传 `confirmDshFullAccess`。 |
| `R9-H1` | 关闭 | `read_text_document`、`save_file_content_checked` 入口加 `ensure_fs_authorized`。 |

## 测试补充

- `agent::tests::dsh_launch_requires_explicit_confirmation_for_danger_full_access`
- `agent::tests::worktree_context_paths_are_revalidated_against_parent_escape`
- `agent::adapters::tests::claude_hook_command_does_not_pass_cmd_metacharacters_to_shell`
- `commands::wiki_link_tests::wiki_commands_reject_paths_outside_authorized_roots`
- `commands::image_asset_tests::optimize_image_asset_rejects_non_regular_webp_target`
- 更新受授权校验影响的既有测试夹具，给既有 `table_*` 源断言同步新签名（`reserve_asset_name(&target_dir, &safe_name, &source_hash, "媒体")`）。
- `agent::process` 专项错误事件测试与 npm shim / 普通 .cmd 拒绝测试已通过。

## 剩余风险 / 有意取舍

1. **`R1-H2` 的 IPC 信任边界仍是架构性缺口**：`read_folder` 目前仍会把前端传入的任意*非根*目录注册为授权根。由于前端文件/目录选择器（`@tauri-apps/plugin-dialog`）得到路径后再 IPC 回传，恶意渲染层可以自行调用 `read_folder("C:\\Users\\…")` 自授权。要彻底关闭需要把文件/目录选择/授权迁到 Rust 原生对话框（Rust 侧拿到路径并登记），或引入不可伪造的授权令牌；本轮未做该大改，仅关闭了「盘符/根目录一次性授权整盘」的高危面。
2. **`R5-H3` 的 `current_path` `%5C` 全局拦截未采用**：既有 `mapper_resources_with_encoded_data_round_trip_through_namespace_validation` 明确要求 Unix 文件名中的反斜杠被规范编码为 `%5C` 后仍能 round-trip；全局拒绝会破坏该行为。仅对版本 snapshot 基名拒绝 `%5c` 并限制扩展名。若要关闭需重新设计 `map_remote_document` 的编码契约（非本轮范围）。
3. **`read_text_document` 授权后的实际使用风险**：目前只有 `read_folder` 注册根目录；若用户从菜单「打开文件」/拖入文件直接打开一个从未作为文件夹打开过的文档，`read_text_document` 可能因不在授权根内而失败。需要后续把单文件打开也纳入授权流程（或在上层先注册文件所在目录），否则存在桌面端功能回归风险。
4. 未运行：WebView2 / macOS 实机 E2E、Windows `msiexec` 自动更新实测、PicGo/S3 真实服务器、Chrome PDF 导出实测、`cargo fmt --check`（仓库既存差异）。以上仅为静态检查 + 单元测试覆盖。

文档：本文件替代 `2026-12-14-rust-batch-a-progress.md` 的“进行中”状态。
