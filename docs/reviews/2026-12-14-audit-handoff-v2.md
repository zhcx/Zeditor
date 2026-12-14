# Zeditor 审计核验与修复 · Handoff 交接文档 v2（2026-12-14）

> 生成时间：2026-12-14 16:35（Asia/Shanghai）
> 分支：`main`　HEAD：`ae90666`（本轮**未修改任何业务代码，未提交任何 commit，未做破坏性 Git 操作**）
> 前序交接：`docs/reviews/2026-12-13-audit-handoff.md`、`docs/reviews/2026-12-14-audit-handoff.md`（均保留不覆盖；本文为最新状态纠偏与续接）
> 中止原因：用户额度不足，按要求主动停止正在运行的前端核对子代理并落盘交接。

---

## 1. 本轮核心发现（对 2026-12-14 v1 Handoff 的重要纠偏）

1. **工作区 118 个未提交改动并非“历史半成品”，而是已落地的大量审计修复与主题优化**：
   - `git diff --stat` 实测：**118 tracked files changed, +3083 insertions / -1070 deletions**，外加未跟踪文件 `src/utils/remoteImageUrlGuard.ts`、`tests/auditHardening.test.ts`、`tests/audit2026Regression.test.ts`、`tests/remoteImageSsrfGuard.test.ts` 以及 `docs/reviews/` 审计报告。
   - 经抽样 `git diff` 核实，工作区**已包含**：
     - 主题优化色板与构建产物更新（`src/themes/index.ts`、`public/theme-boot-data.js`、`themes/builtin/{dark,light}/*.css`、`src/styles/main.css`、`scripts/verify-theme-engine.mjs`、`DESIGN.md`、`ActivityBar.tsx` 等）。
     - Rust 侧大量修复（`commands.rs`、`converter.rs`、`agent/*`、`ai/*`、`mcp/*`、`webdav/*`、`imaging.rs`、`image/*`、`pdf/browser_pool.rs`、`local_history.rs` 等）。
     - 前端 stores / components / utils 大量修复（`aiStore.ts`、`appStore.ts`、`webdavStore.ts`、`s3Store.ts`、`knowledgeStore.ts`、`tests/auditHardening.test.ts` 覆盖的 12 组加固修复等）。
2. **整仓前后端编译/检查/单测基线已在本轮全部跑通（全绿）**——补齐了 v1 handoff 中所有缺失的全仓验证（见 §2）。
3. **Rust 侧全部 40 项 `[高]` + MCP 4 项 `[中]` 已完成 100% 逐行代码核验**：
   - Rust `[高]`（40 项）：**`10 FIXED` · `22 PARTIAL` · `8 OPEN`**
   - MCP `[中]`（#2–#5）：**`3 FIXED` · `1 OPEN`**
   - 详见 §3，**下一轮无需重复核验 Rust 侧**，直接按 §3 清单修复即可。
4. **前端 & 主题侧逐项核验因额度提前中止**：已终止子代理 `5e515b0b-ddf9-43bc-919b-6afc943b7168`（当时进行到 `AgentPanel.tsx`），下一轮需先补完前端 `[高]` 与主题 P0/P1/P2 的逐项状态核验。

---

## 2. 本轮实测基线（2026-12-14 16:26）

| 命令 | 实测结果 |
| --- | --- |
| `npx tsc -b` | **PASS**（exit 0） |
| `npm run lint`（整仓 `eslint .`） | **PASS**（exit 0，0 error / 0 warning） |
| `node scripts/verify-theme-engine.mjs` | **PASS**（11/11 passed，0 failed） |
| `npm test`（`node --test tests/*.test.ts`） | **PASS**（**1186 passed / 0 failed**） |
| `cargo test --locked`（`src-tauri`） | **PASS**（**310 passed / 0 failed**；`zeditor` 307 + `zeditor_mcp_server` 3，10 ignored） |
| `cargo clippy --all-targets`（`src-tauri`） | **PASS**（exit 0，0 warning / 0 error） |

**尚未运行（NOT RUN）**：
- `cargo fmt --check`、`cargo build --release`
- Windows WebView2 / macOS 真机交互 E2E
- 远程图片 `fetch_remote_image` 真实公网联网实测

**环境备注**：
- Git 路径：`C:\Program Files\Git\bin\git.exe`（不在 PATH，调用需全路径）。
- 仓库工作区仍有 118+ 未提交改动；**严禁 `git add -A` / `git clean` / `git reset`**。
- 流程硬约束（沿用前序 handoff）：修复前需用户确认；安全修复需补对抗性测试；每阶段以「书面报告 + 测试结果 + 基线检查 + 未决风险 + 停止门」收尾；改主题色板后须重跑 `scripts/generate-theme-data.mjs`。

---

## 3. Rust 侧审计核验结果（100% 完成，基于当前工作区实测行号）

覆盖范围：`audit-rust-commands-1.md`（H1–H6）、`audit-rust-commands-2.md`（H1–H7）、`audit-rust-io-1.md`（H1–H7）、`audit-rust-io-2.md`（H1–H5）、`audit-rust-webdav-1.md`（H1–H3）、`_raw-audit-rust-webdav-2.md`（H1）、`audit-rust-agent-rest.md`（H1–H7）+ `2026-12-13` §4.2（H1–H2）、`_raw-audit-rust-ai.md`（H1）、`_raw-audit-rust-mcp.md`（H1 + M2–M5）。

### 3.1 已确认完全修复（`FIXED`：10 高 + 3 中，无需再修）
- `R1-H1`：`create_file`（`commands.rs:1525-1536` `create_new(true)`）与 `rename_fs_item`（`:1695-1709`）防覆盖。
- `R1-H4`：`resolve_media_sources` / `check_link_targets` Windows UNC 绕过（`commands.rs:1930, 1952-1953, 1981-1986, 2037`）。
- `R3-H2`：`converter.rs:319-325` `validate_metadata` 校验 `metadata.version`。
- `R3-H3`：`main.rs:242-256` `--agent-permission-hook` 失败输出显式 `"permissionDecision": "deny"` 并 `exit(2)`。
- `R4-H5`：`image/cloudinary.rs:20-26, 41-51` `cloud_name` 白名单与签名 `&` 分隔符（仅留极小尾项：`CloudinaryConfig` 仍 derive `Debug` 于 `:6`）。
- `R5-H1`：`webdav/client.rs:96-104` `.redirect(Policy::none())` + `.https_only(true)`。
- `R5-H2`：`webdav/manifest.rs:201-203, 265-269, 301-306` `.zeditor-history` 大小写不敏感隔离校验。
- `R6-H1`：`webdav/mod.rs:291, 317, 341` S3 读命令全部切换 `S3Client::new_for_mapped_paths`。
- `§4.2-H2`：`agent/bridge.rs:41-44, 395-399, 429-433, 451-458, 464-473` 5 分钟 TTL 拉黑且提示词超长/单次超时不再拉黑。
- `R8-H1`：`ai/client.rs:677-684` 短文档校对瞬时错误改为返回 `Err(error)`。
- `R9-M2/M3/M4`：`mcp/mod.rs:191-193, 208-210` 认证失败直写错误帧；`bin/mcp_server.rs:91-96` 握手 5 秒超时；`mcp/mod.rs:126` accept 错误改 `continue`。

### 3.2 仍未修复（`OPEN`：8 高 + 1 MCP 中）

1. **`R1-H5` (`src-tauri/src/commands.rs:1826-1857, 1900, 2115, 2154-2164`)**：`reserve_asset_name` 仍仅按 `existing.len() == source_len` 判重，且 `import_media_asset` / `import_image_asset` / `import_image_bytes` 无内容哈希比对、1 秒级时间戳且未用 `create_new(true)`。
   - **修复要点**：改为 SHA-256 内容比对决定复用；粘贴图片加毫秒/随机后缀；写入使用 `create_new(true)`（哈希一致时跳过覆写）。
2. **`R2-H3` (`src-tauri/src/commands.rs:3945-4002, 4186-4260`)**：`update_wiki_references` / `rewrite_link_body` 仍仅按小写 `stem == old_note_name` 匹配且跳过 `new_identity` 破坏自引用、非 CAS 写盘。
   - **修复要点**：逐个链接解析确认实际指向 `old_path` 再改写；不跳过自引用；走 CAS 原子写并报告部分失败。
3. **`R3-H4` (`src-tauri/src/main.rs:35-41, 475-478, 514-522`)**：macOS `ExitRequested` 仍无前端就绪标志与超时/二次 Cmd+Q 强制退出兜底，WebView 未就绪或崩溃时永久无法退出。
   - **修复要点**：增加前端 ready `AtomicBool` 握手命令 + 超时/二次退出强制放行。
4. **`R3-H6` (`src-tauri/src/local_history.rs:9-12, 73-104, 160-166, 209-223, 260-312`)**：写入缺 `sync_all`/失败清理/Windows rename 重试；`prune`/`delete` 先删 `.md` 后写 `index.json`；5 个 `async` 命令在 Tokio 线程持同步锁做磁盘 I/O；无全局配额。
   - **修复要点**：先原子更新 `index.json`（带 `sync_all`）再删旧 `.md`；5 个命令包进 `tokio::task::spawn_blocking`；加总体积配额。
5. **`R3-H7` (`src-tauri/src/recycle.rs:65-71, 380-390, 401-405`)**：Windows 仍用 `0x400` 误伤云盘重解析点；`copy_exclusive` 对断链用 `source.is_dir()`；Unix 未去尾斜杠导致 `lstat` 跟随符号链接。
   - **修复要点**：Windows 细分 `IO_REPARSE_TAG_SYMLINK` / `IO_REPARSE_TAG_MOUNT_POINT`；用 `symlink_metadata.is_dir()`；Unix 剥离尾斜杠后再查。
6. **`R4-H3` (`src-tauri/src/image/picgo.rs:19-38, 76-98`, `commands.rs:688-703`)**：未改动——`server_url` 无 SSRF 校验；IPC 信任任意 `cli_path`；缺 `--`、`CREATE_NO_WINDOW`、`kill_on_drop` 与超时。
   - **修复要点**：从持久化磁盘配置读取 PicGo 配置（不信任前端任意 `cli_path`），校验 `server_url`；加 `--`、`CREATE_NO_WINDOW`、`kill_on_drop(true)` 与超时。
7. **`R7-H4` (`src-tauri/src/agent/git.rs:224-227, 345-415`, `agent/mod.rs:1712-1747`)**：`parse_porcelain_z` 仍丢弃 `ORIG_PATH`；`apply_changes` 未校验 `selected` 属于 `changes.files` 且在 `root` 内、未拒 `120000` 符号链接补丁；`agent_apply_changes` 锁外执行后整份覆盖 `runtime.session`。
   - **修复要点**：保留 `ORIG_PATH` 处理重命名清理；强校验 `selected` 与拒绝 `120000`；加锁局部更新会话状态。
8. **`§4.2-H1` (`src-tauri/src/agent/adapters.rs:194-207`)**：DSH headless 下 `AllowAllSession` 仍无条件传 `--permission-mode danger-full-access --approval-policy never`。
   - **修复要点**：默认收敛到 `workspace-write`，高危全权限档必须经过显式一次性确认门控。
9. **`R9-M5 [中]` (`src-tauri/src/mcp/mod.rs:37-45, 85-160`)**：`start()`/`stop()` 跨 `.await` 仅靠 `AtomicBool`，快速切换可泄漏监听与状态失一致。
   - **修复要点**：在 `McpBridge` 增加异步 `lifecycle: Mutex<()>` 串行化启停全流程。

### 3.3 部分修复仍有缺口（`PARTIAL`：22 高）

| 编号 | 文件与行号 | 已修部分 | 仍需补齐的缺口 |
| --- | --- | --- | --- |
| `R1-H2` | `commands.rs:688-744, 1096-1205, 1434-1441, 1861-1911, 2077-2172` | `canonicalize_or_parent` 用 `symlink_metadata` | `read_folder` 仍自授权任意路径（含盘符/根目录）；`upload_image*` 信前端 `settings`；`save_file_*` 与 `import_*` 缺 `ensure_fs_authorized` |
| `R1-H3` | `commands.rs:1776-1778, 2245-2248, 2299-2352` | `assets_target_dir` 拦 UNC/相对路径；`delete_image_asset` 校扩展名与授权 | 空 `asset_name` 进 `sanitize_media_file_name("")` 变 `"media"`；`optimize_image_asset` 缺规范化后 `ensure_fs_authorized`/扩展名校验、`webp_path` 符号链接检查与原子写 |
| `R1-H6` | `commands.rs:51-114` | UTF-8、无黑框、仅去单尾换行 | 仍是同步 `pub fn`，阻塞 Tauri 主线程（需改 `async` + `spawn_blocking`） |
| `R2-H1` | `commands.rs:4186-4260` | `workspace_search` 已校 `roots` | `update_wiki_references` 未对 `old_path`/`new_path`/`roots`/写入目标调 `ensure_fs_authorized` |
| `R2-H2` | `commands.rs:2799-2895, 3020, 3053-3076` | 替换循环忽略取消 + `.tmp` 原子写 | `collect_workspace_files` 仍会因 generation 中断、未去重、超上限静默截断、`apply_replace` 复用 10s 缓存；写盘缺 `document_save_lock`/权限保留/符号链接防护/回滚 |
| `R2-H4` | `commands.rs:3557-3562, 3629-3658, 3846-3937` | `resolve_wiki_path` 拦 UNC/`..`/逃逸 | `resolve_wiki_link` 与 `find_wiki_backlinks` 缺 `ensure_fs_authorized`；`:3557` `canonicalize` 失败未 fail-closed |
| `R2-H5` | `commands.rs:2505, 2522-2556` | 拒绝已有目标与复制到自身/子目录 | `copy_fs_item`/`copy_dir_recursive` 缺深度与条目上限、未用 `symlink_metadata` + `is_file()`（防 FIFO/符号链接）、`dst_path` 缺非符号链接/`create_new` 防护 |
| `R2-H6` | `commands.rs:4949-4953, 4973-4983, 5028-5065` | 剥离 `\\?\`；校验可选 `asset_size` | 缺 `.https_only(true)` 与重定向域名白名单、无 SHA-256/签名校验、`finalize_update_install` 未绑定当次下载、直写最终路径无失败清理、相对 `"msiexec.exe"`、`std::process::exit(0)` |
| `R2-H7` | `commands.rs:5078-5170` | `take(24_000)`、禁 UNC、`is_file()` | 缺 `ensure_fs_authorized` 且仍为同步阻塞命令 |
| `R3-H1` | `converter.rs:342-346, 423-426, 467-475, 817, 832-855` | 离线导入强制 fail-closed 验签 | 在线安装/校验在未配置公钥时仍 fail-open；`download_archive` 缺 `.https_only(true)`；`import_converter_module` 缺 `ensure_fs_authorized` |
| `R3-H5` | `local_history.rs:225-247` | `list()` 不再盲建空目录且先排序后裁剪 | `migrate()` 仍逐文件 rename 无暂存目录/回滚，中途失败脑裂 |
| `R4-H1` | `imaging.rs:48, 88-100, 207-213` | `resolve_image_src` 防穿越/符号链接/扩展名/20MiB | `find_img_src_range` 误匹配 `data-src="`；漏大写 `<IMG>`；`file_url_from_path` 未处理 `\\?\` 与 UNC |
| `R4-H2` | `pdf/chrome.rs:66, 155-245` | `--no-sandbox` 限 Linux；开启证书校验 | 未调 CDP `Emulation.setScriptExecutionDisabled(true)`；CSP 仅 `script-src 'none'` 未禁 `iframe`/`object`/`base-uri` |
| `R4-H4` | `image/s3.rs:10-20, 57-64` | 接入 `bucket`、URL 编码、单次 `Utc::now()` | `endpoint` 未 `Url::parse` + SSRF 防护；`S3Config` 派生 `Debug` 含 `secret_key`；允许明文 HTTP |
| `R5-H3` | `webdav/manifest.rs:197-203, 247-253, 294-306`, `path.rs:84` | `snapshot_path` basename 拒 `%5c` | `snapshot_path` 扩展名未受限；`validate_canonical_resource_path` 未在 `current_path` 拦截 `%5C` |
| `R7-H1` | `agent/process.rs:457-461` | 信任 `%SystemRoot%\System32\cmd.exe`；npm shim 直调 `node.exe` | 非 npm `.cmd`/`.bat` 回退仍用 `cmd.exe /D /S /C call` 传不可信 argv prompt |
| `R7-H2` | `agent/mod.rs:520, 598-599, 1398-1462` | `.current_dir` 剥离 `\\?\` | `session.workspace_root`/`worktree_path` 仍存 `\\?\`；`is_hard_denied` 缺尾 `/`、先小写后 canonicalize、漏 UNC/根相对路径、用 `exists()`、`git push` 字串易绕过 |
| `R7-H3` | `agent/process.rs:433-441`, `models.rs:81-82, 214-215`, `bridge.rs:476-480` | 监控循环修复 + Windows Job Object + `finish_session` wait | Unix `ProcessJobGuard` 为空实现（缺 `process_group`/`killpg`）；`bridge.rs` 与 `models.rs` 未挂 Job；`models.rs` 超时提前 `?` 跳过 kill |
| `R7-H5` | `agent/adapters.rs:108-113`, `bridge.rs:293,315,356`, `mod.rs:734-737,758-761,865-871` | `adapters.rs` 补 `--`；`dsh_overlay` 改 JSON 转义 | `bridge.rs` 仍缺 `--`；Claude hook 命令未转义 `exe`/`request_dir`；worktree 附件路径未二次 canonicalize 边界校验 |
| `R7-H6` | `agent/mod.rs:910-912, 1899-1905` | `seen.insert` 移到 JSON 解析成功后 | `run_permission_hook` `.request` 非原子写；每轮重复 spawn `watch_permission_bridge` 无去重 |
| `R7-H7` | `agent/mod.rs:549-648, 974-1178` | 早退点移到置 `Running` 之前 | 检查到置 `Running` 跨 `.await` 无工作区互斥；`spawn_opencode_turn` 缺退出监控与 SSE EOF 收尾 |
| `R9-H1` | `commands.rs:1065-1075, 1156-1205` | 前端 `mcpTools.ts` 已做词法 `..` 归约 | 后端 `read_text_document`/`save_file_content_checked` 仍无 Rust 侧 canonical 范围/符号链接校验 |

---

## 4. 前端与主题侧核验进度（待下一轮接续）

- **已确认（抽样事实）**：
  - `src/themes/index.ts` 已优化浅色（Clean Paper）与深色（Midnight Slate 四级阶梯 `#0F172A -> #131C2E -> #151E2E -> #182234 -> #1F2B3F`）色板，`withAlpha` 已增加非 hex 告警回退，`verify-theme-engine.mjs` 11/11 通过。
  - `src/stores/aiStore.ts`、`src/stores/appStore.ts`、`src/components/ActivityBar/ActivityBar.tsx` 及 `tests/auditHardening.test.ts` 对应的 12 组 utils 安全修复已落盘。
- **尚未逐项核验完成（下一轮第 1 步）**：
  - 对照当前工作区代码，逐项核验以下 13 份前端切片报告中的所有 `[高]` 项 + 主题 P0/P1/P2（`docs/reviews/2026-12-13-audit-handoff.md` §4.1），产出与 §3 同格式的 `FIXED / PARTIAL / OPEN` 表：
    - `audit-fe-state-core.md`、`audit-fe-state-services.md`、`audit-fe-app-chrome.md`、`audit-fe-editor.md`、`audit-fe-wysiwyg.md`、`audit-fe-ui-dialogs.md`
    - `fe-settings-export.md`、`fe-chatbot-ai-i18n.md`、`fe-knowledge-workflow.md`
    - `fe-utils-markdown-p1.md`、`fe-utils-markdown-p2.md`、`fe-utils-workflow-knowledge.md`、`fe-utils-misc-infra.md`

---

## 5. 下一轮执行路线图（直接照此推进）

1. **补齐前端 & 主题核验（只读，预计 1 个子代理即可）**：核对 §4 所列 13 份前端报告的 `[高]` 项及主题 P0/P1/P2，区分 `FIXED / PARTIAL / OPEN`。
2. **向用户展示完整的残余 `OPEN / PARTIAL` 清单并请求确认修复范围与优先级**（遵守“修复前需用户确认”硬约束）。
3. **分批次原子修复**：
   - 批次 A（安全高危）：Rust `R1-H2/H3/H5`、`R2-H1/H4/H6/H7`、`R4-H2/H3/H4`、`R5-H3`、`R7-H1/H2/H4/H5`、`§4.2-H1`、`R9-H1`（每项补对抗性单测）。
   - 批次 B（数据完整性与并发稳定性）：Rust `R1-H6`、`R2-H2/H3/H5`、`R3-H4/H5/H6/H7`、`R4-H1`、`R7-H3/H6/H7`、`R9-M5`。
   - 批次 C（前端残余 `[高]` 与主题残余 P0/P1/P2）：如改动 `src/themes/index.ts`，务必重跑 `node scripts/generate-theme-data.mjs` 与 `node scripts/verify-theme-engine.mjs`。
4. **验收门与提交整理**：
   - 运行全量门禁：`npx tsc -b`、`npm run lint`、`node scripts/verify-theme-engine.mjs`、`npm test`、`cargo test --locked`、`cargo clippy --all-targets`、`cargo fmt --check`。
   - 与用户确认后，将工作区 118+ 改动按模块原子分组提交（严禁 `git add -A`）。
