# Zeditor Rust 化架构审计与重构实施建议

日期：2026-12-04
审计基线：`10a04d9`（`main`，与 `origin/main` 一致）
审计对象：`D:\Projects\Zeditor`（Tauri 2 + React 18 桌面 Markdown 编辑器）

> 本次审计**全程只读**：仅阅读源码与配置、执行 `git status` 与只读静态检查，**未修改任何源码、配置、锁文件，未安装依赖，未运行改变状态的脚本，未 commit / push**。审计开始与结束时 `git status --porcelain` 均为空，`HEAD` 均为 `10a04d9`，Git 工作区与开始时完全一致。本文档本身是审计结束后新增的产出文件。
>
> 证据标注：**【已确认】** = 源码/配置直接证明（附 `file:line`）；**【合理推断】** = 由结构推断；**【待确认】** = 有迹象但未逐路径跑通。

---

## 1. 现状与技术架构

### 1.1 基本盘

| 维度 | 事实 | 证据 |
| --- | --- | --- |
| 产品 | Zeditor v0.7.2，现代化 Markdown 编辑器（WYSIWYG·AI 伴写·知识管理·分栏·转换·云备份） | `package.json`、`docs/index.md` |
| 前端 | React 18.3 + TypeScript 5.9 + Zustand 4.5 + Vite 8 + Monaco 0.55 + markdown-it 14 | `package.json` |
| 后端 | Rust，Tauri 2，tokio 全功能，reqwest(rustls)，约 29,000 行 | `src-tauri/Cargo.toml` |
| 前端规模 | 49,959 行 TS/TSX，260 文件 | `wc -l src` |
| 后端规模 | 约 29,000 行 Rust | `find src-tauri/src -name '*.rs' \| xargs wc -l` |
| 命令面 | `commands.rs` 内 50 个 `#[tauri::command]`；`main.rs` 注册约 108 个 handler | `src-tauri/src/commands.rs`、`src-tauri/src/main.rs:225` |
| 前端测试 | 167 个 `node:test` 文件 | `tests/` |
| Rust 测试 | 221 个 `#[test]`，31 个文件含 `#[cfg(test)]` | `grep -rn "#\[test\]" src-tauri/src` |
| CI | `npm lint/test/build` + `cargo fmt --check` + `cargo clippy -D warnings` + `cargo test` | `.github/workflows/build.yml` |

前端目录行数分布（【已确认】）：

| 目录 | 行数 | 文件数 |
| --- | ---: | ---: |
| `src/components` | 25,201 | 102 |
| `src/utils` | 14,191 | 116 |
| `src/stores` | 4,803 | 11 |
| `src/services` | 1,440 | 17 |
| `src/i18n` | 1,211 | 2 |
| `src/themes` | 975 | 4 |
| `src/hooks` | 126 | 2 |
| `src/types` | 304 | 3 |

前端最大文件：`SettingsPanel.tsx` 2086、`Editor.tsx` 1833、`wysiwygSession.ts` 1772、`aiStore.ts` 1770、`App.tsx` 1692、`appStore.ts` 1621、`WysiwygEditor.tsx` 1457、`Sidebar.tsx` 1317、`MenuBar.tsx` 1310、`i18n/index.ts` 1120。

后端最大文件：`commands.rs` 4223、`agent/mod.rs` 2322、`ai/client.rs` 2255、`webdav/client.rs` 1432、`agent/adapters.rs` 1240、`webdav/manager.rs` 1190、`converter.rs` 1153、`webdav/manifest.rs` 1041、`recycle.rs` 1006。

### 1.2 架构分层

```
┌─ UI 层        components/ (25,201 行, 102 文件)  React + Monaco + WYSIWYG + Preview
├─ 状态编排层   stores/ (4,803 行, 11 store)       Zustand
├─ 服务适配层   services/ (1,440 行, 17 文件)       薄封装，统一走 invoke()
│                │  Tauri IPC（命令 + 事件）
├─ 领域服务层   src-tauri/src/  文件安全 / 版本 / 历史 / AI / Agent / MCP / 同步 / 导出 / 转换
└─ 基础设施层   tokio / reqwest / headless_chrome / sigv4 / Windows Shell
```

### 1.3 Rust 模块分组

- **命令与文件**：`commands.rs`(4223，50 命令)、`document_io_probe.rs`、`file_version.rs`、`text_encoding.rs`、`imaging.rs`、`export_image.rs`
- **AI**：`ai/client.rs`(2255)、`ai/cancel.rs`、`ai/genies.rs`、`ai/prompts.rs`
- **Agent 运行时**：`agent/mod.rs`(2322)、`adapters.rs`(1240)、`process.rs`、`git.rs`、`bridge.rs`、`models.rs`、`types.rs`
- **MCP**：`mcp/clients.rs`(793)、`mod.rs`(桥接)、`protocol.rs`、`bin/mcp_server.rs`(sidecar)
- **云同步**：`webdav/`（client / manager / manifest / path / s3 / sigv4 / assets / queue，约 6,900 行）
- **导出**：`pdf/`（headless Chrome 池）、`converter.rs`(1153，外部转换器模块安装器)
- **数据安全**：`recycle.rs`(1006 回收站)、`recovery.rs`(615 崩溃快照)、`local_history.rs`(410)
- **图片**：`image/`（cloudinary / s3 / picgo / local / custom）

### 1.4 工程基线评价

【已确认】这是**工程质量明显高于平均的中大型 Tauri 项目**：

- 安全纵深：worktree 隔离、授权根白名单、MCP 仅绑 `127.0.0.1` + 随机 UUID token、转换器域名白名单 + zip `enclosed_name`、附件拒符号链接 + 体积上限、远端路径严拒 `..` 与控制字符；
- 并发取消：`watch` 取消 + `CancellationGuard` token 防误删、校对 `buffer_unordered(8)` 真并发 + 瞬时/确定性错误分流；
- 测试纪律：CI 跑 `cargo clippy -D warnings`，生产代码 `unwrap` 基本清零。

**结论：Rust 化不是"补课"，而是"精修"。**

---

## 2. 前后端职责划分

| 领域 | 前端承担 | Rust 承担 | 判定 |
| --- | --- | --- | --- |
| 文档读写 | 传路径 / 版本号 | 编码探测、原子写、CAS 版本比对、回收站 | 边界清晰 |
| 文件系统安全 | — | `AUTHORIZED_FS_ROOTS` + `ensure_fs_authorized` | 后端为主 |
| Markdown 渲染 | markdown-it / katex / mermaid / markmap / reveal | — | 前端必留 |
| Markdown 结构化分析 | lint / outline / table / folding / formatter / footnotes / frontmatter | 仅 `link_preview` 轻量前置解析 | **职责错位（可下沉）** |
| WYSIWYG | 全部（DOM + 偏移映射 + 写回） | — | 前端必留 |
| AI 请求 | 组装消息、消费 SSE 事件 | HTTP / SSE / 重试 / 取消 / 校对分块 | 边界清晰 |
| Agent 会话 | 消费 `agent-event`、审批 UI | 子进程编排 / 审批 / 工作区隔离 / 变更落盘 | 后端为主 |
| MCP | 执行 `mcp-call` 业务、回 `mcp_bridge_respond` | WebSocket 桥 + 客户端配置安装 | 前后端协作 |
| 同步与备份 | 触发 enqueue、展示状态 | WebDAV / S3 全流程 | 后端为主 |
| 设置 | localStorage 启动缓存镜像 | `settings.json` 权威 | **双写（可收敛）** |
| 常量 | `documentFormats.ts`、`textEncoding.ts`、`documentSafety.ts` | `main.rs` `OPENABLE_TEXT_EXTENSIONS`、`text_encoding.rs`、`file_version.rs` | **双份人工同步（应单一化）** |

**判定**：职责划分整体健康。灰色地带集中在三处：**① 纯文本结构化分析 ② 常量/编码/路径/版本校验 ③ 设置双写**——这正是 Rust 化的真实收益点。

---

## 3. 核心模块依赖关系

```
React 组件 ──> Zustand Store ──> services/*.ts ──invoke──┐
   ▲                                                      ▼
   │  listen(event)                             Tauri #[command]
   └──────────────────────────────────────────┬───────────┘
                                               ▼
   ┌────────────┬──────────┬──────────┬──────────┬──────────────┬───────────────┐
文件安全(commands) AI(client) Agent(mod) MCP(bridge) WebDAV/S3(manager) PDF/Converter
   │              │          │          │          │                │
fs/版本/回收站  reqwest(SSE) tokio Cmd WS(127.0.0.1) reqwest+sigv4 headless_chrome/zip
```

### 事件总线（【已确认】）

- **Rust → 前端**：`open-files`、`zeditor-quit-requested`、`zeditor-window-reopened`、`webdav-sync-status`、`pdf-export-progress`、`converter-install-progress`、`mcp-event`、`mcp-call`、`ai-chat-reasoning-chunk`、`ai-chat-reasoning-done`、`ai-chat-content-chunk`、`ai-chat-error`、`ai-chat-done`、`agent-event`、`ai-stream-chunk`、`ai-stream-complete`。
- **前端监听点**：`src/App.tsx:678/749/752`、`src/stores/aiStore.ts:1470-1526`、`src/stores/agentStore.ts:170`、`src/services/mcpDispatcher.ts:202/217`、`src/stores/appStore.ts`（converter 进度）、`src/components/Export/PdfExportDialog.tsx:75`。

### 跨模块耦合风险

- `commands.rs`（4223 行）同时承载设置、文件、搜索、链接、更新、导出、图片导入等 7+ 领域，是**唯一"上帝文件"**；
- `agent/mod.rs`(2322)、`webdav/manager.rs`(1190)、`webdav/client.rs`(1432) 均超千行，属单文件高耦合点。

---

## 4. IPC 关键调用链清单

| # | 调用链 | 证据 |
| --- | --- | --- |
| 1 | 打开文档：`appStore.openFile` → `read_text_document` → `decode_text_document` → `save_file_content_checked`（带 `expectedVersion`） | `commands.rs:1015/1035/1106` |
| 2 | 打开文件夹：`Sidebar` → `read_folder` → `register_authorized_root` 登记授权根 | `commands.rs:1384` |
| 3 | 保存（原子 + CAS）：`saveTab` → `save_file_content_checked` → `write_file_bytes_atomic_inner`（tmp + rename + `DOCUMENT_SAVE_LOCKS`） | `commands.rs:926/1106` |
| 4 | AI 对话（流式）：`aiStore.sendChatMessage` 先 `listen` 5 事件 → `invoke('ai_chat_streaming')` → `ai/mod.rs:127` → `client.rs:1587 chat_streaming` 逐帧 emit；取消走 `cancel_ai_chat` | `aiStore.ts:1470-1531`、`ai/mod.rs:127/186` |
| 5 | Agent 回合：`agentStore` → `agent_start_turn` → `spawn_turn` spawn CLI；审批 `agent_respond_approval`；变更 `agent_get_changes` / `agent_apply_changes` | `agent/mod.rs:510/699/1576/1669/1693` |
| 6 | MCP 工具调用：sidecar `zeditor_mcp_server` → WS `Hello{token}` → `mcp-call` → 前端 `mcpDispatcher` 执行 → `mcp_bridge_respond` | `mcp/mod.rs:177/251`、`mcpDispatcher.ts:202-213` |
| 7 | 云备份：`webdav_enqueue_backup` / `s3_enqueue_backup` → `WebDavSyncManager.sync_task`（ETag 条件写） | `webdav/manager.rs:410` |
| 8 | 导出 PDF：`export_pdf_direct` → `pdf/converter.rs:11` → `spawn_blocking` → `chrome.rs:42` | `pdf/converter.rs:34` |
| 9 | 转换器安装：`install_converter_module` → `verify_signature`（`option_env!` 公钥）→ 下载 / 解压 / `health_check` | `converter.rs:204/427/490/536` |
| 10 | 设置：`get_settings`（含明文 key）/ `save_settings` → `save_settings_inner`（`serde_json` 明文） | `commands.rs:595/624/628` |
| 11 | 工作区搜索：`workspace_search`（带 generation 计数） | `commands.rs:2227/2501` |
| 12 | 知识索引：`knowledgeIndex` → `read_folder_readonly`（不登记授权根，只读） | `commands.rs:1395` |

**链路质量**：#1/2/3/6/7/8 边界干净且有并发与安全防护；#4 的事件式流式设计良好但带历史包袱（旧 `ai_streaming` 假流式，见 §5.3）；#10 是**安全重灾区**（见 §9）。

---

## 5. 主要问题（分类）

### 5.1 架构与职责

| 问题 | 证据 | 影响 |
| --- | --- | --- |
| **常量双份人工同步**：`documentFormats.ts:12-93`（约 80 个扩展名）↔ `main.rs:71-82` `OPENABLE_TEXT_EXTENSIONS`；`main.rs:69-70` 注释原文要求"修改其中一处时请同步另一处" | `src/utils/documentFormats.ts`、`src-tauri/src/main.rs:69-82` | 口径漂移风险，注释自证脆弱 |
| 编码双份：`textEncoding.ts` `TEXT_ENCODINGS` ↔ `text_encoding.rs` `decode_text` / `legacy_encoding` | `src/utils/textEncoding.ts`、`src-tauri/src/text_encoding.rs:22/98` | BOM 探测只在 Rust 侧，规则易漂移 |
| 版本校验双份：`fileVersion.ts` `{size,sha256}` ↔ `file_version.rs` `read_file_version` | `src/utils/fileVersion.ts`、`src-tauri/src/file_version.rs:46/62` | 前端比对、后端也比对，两处规则 |
| 路径安全双份：`documentSafety.ts:19-27` `isPathWithin` ↔ Rust `ensure_fs_authorized` 族 | `src/utils/documentSafety.ts`、`commands.rs:1447` | 两套路径语义 |
| **设置双写**：`appStore.loadSettings:880` 以 Rust `settings.json` 为权威、`localStorage` 为启动缓存镜像；`saveSettings:905` 先写 localStorage 再串行 `save_settings`；另有 42 处 localStorage 各管一摊 | `src/stores/appStore.ts:880/905`、`src/stores/appStore.ts:55` | 启动快但双源，冲突恢复无定义 |
| **上帝文件**：`commands.rs` 4223 行、50 命令跨 7 领域 | `src-tauri/src/commands.rs` | 改一处影响面难评估 |

### 5.2 并发与异步（重点）

| 判定 | 位置 | 说明 |
| --- | --- | --- |
| 反例 | `webdav/*` 中 `std::fs::` **31 处**、`tokio::fs::` **0 处** | `webdav/assets.rs:316/369/373`（`pub async fn restore` 内直接 `fs::canonicalize` / `create_dir` / `read` / `write`）、`webdav/manager.rs:205/416` `std::fs::read` —— 阻塞 tokio worker，大文件备份时拖慢同运行时其它任务 |
| 反例 | `commands.rs` **75 处** `std::fs::` 出现在 `pub async fn` | 如 `get_settings`(`commands.rs:599` `std::fs::read_to_string`)、`save_settings_inner`(`commands.rs:630` `std::fs::write`) |
| 反例 | `agent/mod.rs:1458-1468` `watch_permission_bridge` | 在 async 轮询循环里同步 `fs::read_dir` / `read_to_string` |
| 反例 | `agent/mod.rs:973` `spawn_opencode_turn` | 在 async fn 内 `std::net::TcpListener::bind` 探端口 |
| 正例 | `pdf/converter.rs:34` | 浏览器渲染正确移出 async（`spawn_blocking`） |
| 正例 | `recovery.rs:353/364/372`、`local_history.rs:252-296` | 命令均 `spawn_blocking` |
| 正例 | `file_version.rs:29` | 用 `tokio::fs` 异步哈希 |

**结论：异步边界策略不一致**——PDF / 恢复 / 本地历史 / 版本比对做对了，WebDAV 与部分 `commands.rs` 命令仍是同步 fs。

### 5.3 性能

- **【已确认】SSE O(n²)**：`ai/client.rs:1698` 每帧 `buffer = buffer[pos+2..].to_string()`，长流重复分配整段缓冲。
- **【已确认】旧 `ai_streaming` 假流式**：`ai/client.rs:1865-1933`，注释明说 "For simplicity, collect all chunks and emit final result"，用 `response.text()` 一次性收完 SSE 只 emit 一个 `ai-stream-complete`（`client.rs:1929`），**无真流式、无取消**。若仍被调用会被误当作流式。
- 大文档阈值 `largeDocument.ts` `LARGE_DOCUMENT_LIMITS = { bytes: 512*1024, blocks: 1200, tableCells: 2000 }`，超限强制源码模式——策略合理。

### 5.4 工程与可维护性

- **【已确认】`Result<T,String>` 泛滥**：全库 `Result<_, String>` 约 **323 处**（含 `String>` 的行 612 处）；无结构化错误枚举，恢复策略只能靠中文文案关键词匹配（如 `ai/client.rs:841 is_transient_ai_error`），脆弱且难测。
- **【已确认】重复代码**：`ai/client.rs:400 call_api_with_messages` 与 `ai/client.rs:501 call_chat_api` 请求与解析高度重复（约 100 行）。
- **【已确认】无 token/usage 统计**：整个 `ai/client.rs` 未解析响应 `usage` 字段，无法做成本核算。
- **【已确认】无 PR 质量门**：`build.yml` 仅在 `tags: v*` push 或 `workflow_dispatch` 触发；日常提交与 PR 无强制 lint / test / clippy / npm audit。

### 5.5 测试

- 【已确认】前端 167 个纯 `node:test`，集中在 `utils` / `stores`；**WYSIWYG / DOM 交互、Tauri 命令链无自动化覆盖**。
- 【已确认】Rust 221 个 `#[test]` 质量好，但**缺端到端 / IPC 级集成测试**（没有"起真实命令 → 走真实 IPC → 断言结果"的用例）。

---

## 6. 哪些适合 Rust 化（收益）

> 前提：本项目**已高度 Rust 化**（29k Rust vs 50k TS，核心业务多在后端）。Rust 化的边际收益**不主要来自运行时性能**，而来自"**消除前后端双份口径 + 共享给 MCP / CLI + 提升可测试性**"。

| 模块 | 现状 | 迁移后收益 | 工程量 | 风险 |
| --- | --- | --- | --- | --- |
| **Markdown 结构化分析**（`markdownLint.ts` 520 / `markdownTable.ts` 557 / `markdownOutline.ts` 94 / `markdownFolding.ts` 137 / `markdownFormatter.ts` 76 / `footnotes.ts` 113 / `frontmatter.ts` 90） | 全在前端 TS，纯文本无 DOM | 单一实现，可被 MCP server / CLI 复用；消除 lint / 表格 / 大纲口径漂移 | 中（10-15 人日） | 中（须与 markdown-it 语义对齐，需黄金样本） |
| **扩展名 / 编码 / 路径 / 版本常量单一来源** | 前端 + Rust 双份 | 根除人工同步脆弱点（`main.rs:69-70` 自证） | 低（3-5） | 低 |
| **大文档分析** `largeDocument.assessLargeDocument` | 前端行扫描估算 | 与 Rust 读文件合并，减少前端全量读取 | 低（2-3） | 低 |
| **文件版本 / 编码校验** | 已部分在 Rust | 收敛为唯一权威 | 低（1-2） | 低 |

**结论**：真正值得做的只有 **"纯文本结构化解析下沉" + "常量/校验单一化"** 两点；文件安全、AI、Agent、同步、导出等核心能力**已经在 Rust**，无需搬。

---

## 7. 哪些不建议 Rust 化（应保留前端）

| 模块 | 原因 |
| --- | --- |
| **渲染管线**：`markdownPipeline.ts`(markdown-it + katex)、`markdownEnhancers.tsx`(mermaid 动态 `import('mermaid')` `:510-533`、markmap / workflow 懒加载 React root)、`highlight.ts`、`PresentationView`(reveal.js 6) | 强依赖浏览器 DOM / Canvas，迁移无收益且会破坏渲染 |
| **WYSIWYG**：`WysiwygEditor.tsx`(1457)、`wysiwygSession.ts`(1772)、`utils/wysiwyg/*`（blocks / offsetMap / blockSerialize / domCaret / caretGeometry / undoStack） | 与 `Range` / `Selection` / 光标几何强绑定；源码为唯一真相、DOM 为可编辑投影；迁 Rust 收益极低、风险极高 |
| **Monaco 集成**：`Editor.tsx`(1833)、`monacoLoader.ts`、`monacoApiSetup.ts`、`codeLanguages.ts` | Monaco 本身是浏览器组件 |
| **React UI / 交互 / 动画**：App、Sidebar、SettingsPanel、AIChatbotPanel、framer-motion、i18n | 纯展示层 |
| **localStorage 类 UI 状态**：聊天历史、资料库片段、审阅批注、分屏布局 | 本地 UI 状态，无需后端 |

---

## 8. 目标架构

```
┌─ 表现层          React 组件（UI / 交互 / 动画 / i18n）                  【保留】
├─ 状态编排层      Zustand stores（UI 状态、乐观更新）                   【保留 / 瘦身】
├─ 服务适配层      services/*.ts：唯一 IPC 出口，typed invoke            【保留 → 结构化契约】
│       │  IPC 契约层：命令签名 + 结构化错误 enum + 生成式共享类型
├─ 领域服务层（Rust，单一事实源）
│       document / fs-safety / version / history │ ai │ agent │ mcp │ sync │ export │ knowledge │ text-analysis
├─ 基础设施层
│       task-scheduler（spawn_blocking 策略） · credential-vault（Keychain/DPAPI） · error-enum · observability
```

### 四条改进主线

1. **IPC 契约层**：Rust 定义 `AppError` enum + 命令入/出参 DTO，前端类型由 Rust 生成（或 `specta` / 手写 schema），终结 `Result<String>` 与前后端类型漂移。
2. **单一事实源**：扩展名 / 编码 / 路径 / 体积限制等常量与校验只在 Rust，前端经命令或生成代码获取。
3. **异步边界规范**：所有 fs / 进程阻塞统一 `spawn_blocking` 或 `tokio::fs`，禁止在 async 与 Tauri 命令中直接调用 `std::fs`。
4. **凭证保管**：settings 中的所有 secret 移出明文 JSON，入 OS 凭据库（Windows DPAPI / macOS Keychain），文件权限收紧到 0600。

---

## 9. 安全审计

| ID | 级别 | 发现 | 证据 | 修复方向 |
| --- | --- | --- | --- | --- |
| S1 | **高** | **凭证明文落盘**：WebDAV `password`、S3 `secret_key`、Cloudinary `api_secret`、AI `api_key` / `provider_api_keys` / `provider_profiles` 均为普通 `String`，经 `serde_json::to_string_pretty` 明文写 `app_config_dir/settings.json`；`get_settings` 还把含 key 的完整设置返回前端 | `commands.rs:385/595/628-635`、`webdav/model.rs:14/50` | 迁 OS 凭据库；JSON 不落 secret；文件 0600 |
| S2 | **高** | **转换器签名可静默跳过**：`option_env!("CONVERTER_MANIFEST_PUBLIC_KEY")` 未设置时 `verify_signature` 直接返回 `Ok(())`，仅 `eprintln` 告警一次 → 无公钥的构建等于不校验签名，供应链完整性仅靠 HTTPS | `converter.rs:175-185/204-218` | CI 断言公钥非空；无签名时拒绝安装而非仅告警 |
| S3 | 中 | **`mcp_bridge.json` 未做权限硬化**：含端口与 token，用 `std::fs::write` 写入且**未设 0600**（对比 `clients.rs:394-397` 写客户端配置时有 `set_permissions 0o600`） | `mcp/mod.rs:98` | 写后显式 0600 |
| S4 | 中 | **`assetProtocol.scope: ["**"]`**：webview 可经 `asset://` 访问任意本地路径 | `src-tauri/tauri.conf.json` | 收敛到授权根 / 文档目录 |
| S5 | 中 | **AI key 暴露到前端内存**：前端每次 `ai_chat_streaming` 都把含 key 的 settings 回传，key 常驻 webview 内存 | `aiStore.ts:1531`、`commands.rs:595` | key 仅存后端，命令内部取用 |
| S6 | 中 | **`is_hard_denied` 是关键词黑名单**（`git push` / `../` / `$home` / `%userprofile%` 等），易被多空格、变量拼接、base64 绕过；源码注释自认是"纵深防御"而非安全边界 | `agent/mod.rs:1382-1446` | 升级为"解析后 argv 白名单 + 强制 worktree 前缀" |
| S7 | 低-中 | **fs 能力偏宽**：`capabilities/default.json` 授予 `fs:allow-read-file/write-file/read-dir/copy-file/mkdir/remove/rename/exists`；前端 3 处直用 `plugin-fs`（`services/projectContext.ts`、`components/WorkflowViewer/WorkflowViewer.tsx`、`components/MarkmapViewer/MarkmapViewer.tsx`） | `src-tauri/capabilities/default.json` | 收敛 scope，前端文件 IO 统一走 Rust |
| S8 | 低 | **安全门只在发布时跑**：无 PR CI，`npm audit` / clippy 仅在 tag 构建 | `.github/workflows/build.yml` | 增加 PR 质量门 |

### 已确认的正向设计（应保持）

- `AUTHORIZED_FS_ROOTS` + `ensure_fs_authorized` 授权根白名单（`commands.rs:1404/1447`）；
- 原子写 tmp + rename + 同文件保存锁（`commands.rs:926`）；
- MCP 仅绑 `127.0.0.1` + 随机 UUID token + `Hello{token}` 握手（`mcp/mod.rs:83/177`）；
- 转换器 `https` + `github.com/zhcx/zeditor/releases/download/` 白名单 + zip `enclosed_name` 防 zip-slip（`converter.rs:435/498`）；
- 附件拒符号链接 + `MAX_ASSETS=1024` / `MAX_BUNDLE_BYTES=512MB` 上限（`webdav/assets.rs:15-17/164`）；
- 远端路径规范化严拒 `.` / `..` / 控制字符（`webdav/path.rs:28/60`）；
- Agent worktree 隔离与 `validate_context_paths`（`agent/mod.rs:258/145`）；
- WebDAV 拒绝 URL 内嵌凭证（`webdav/client.rs:81-83`）。

---

## 10. 优先级矩阵

| 优先级 | 事项 | 影响 | 工时 | 依据 |
| --- | --- | --- | --- | --- |
| **P0** | 凭据加密（S1）、转换器强制签名（S2） | 极高 | 8-12 人日 | 安全 / 供应链 |
| **P0** | `mcp_bridge.json` 0600（S3）、`assetProtocol` 收敛（S4） | 高 | 2-3 | 低成本高收益 |
| **P1** | 异步边界治理（WebDAV 31 处 + commands 75 处 + agent 轮询） | 高 | 4-6 | 稳定性 |
| **P1** | 结构化 `AppError` 替换 323 处 `Result<String>` | 高 | 6-10 | 可维护 / 可测 |
| **P1** | 常量 / 编码 / 版本单一事实源 | 中高 | 3-5 | 根除双份漂移 |
| **P2** | AI key 移出前端（S5）、`is_hard_denied` 升级（S6） | 中 | 4-6 | 安全纵深 |
| **P2** | 增加 PR CI 门（S8） | 中 | 1-2 | 质量 |
| **P2** | Markdown 结构化解析下沉 Rust | 中 | 10-15 | 共享 / 可测 |
| **P3** | 拆 `commands.rs`、拆前端大组件、补 usage 统计、删假流式 `ai_streaming`、SSE 改 `BytesMut` | 低-中 | 8-12 | 长期可维护 |

---

## 11. 三方案对比

| 维度 | 方案 A：保守止血 | **方案 B：渐进式（推荐）** | 方案 C：全面重写 |
| --- | --- | --- | --- |
| 范围 | 只修 P0 / P1 安全与异步 | A + 单一事实源 + 结构化错误 + 选择性下沉 Markdown 解析 + 拆大文件 | 前后端重新分层、全量重写 |
| 收益 | 约 80% 的安全与稳定性收益 | **安全 + 消除双份口径 + 可测性 + 架构长期健康** | 理论最优 |
| 风险 | 低 | **低-中（可控、可分阶段验收）** | 极高（回归、工期失控、数据风险） |
| 工期 | 约 15-22 人日 | **约 55-77 人日，分 5 阶段** | 6 个月以上，不可估 |
| 推荐度 | 兜底 | **★★★★★** | 不推荐 |

> 因项目**已高度 Rust 化**，方案 C 的"重写"收益极低而风险极高；方案 B 是唯一与"渐进式迁移、禁止一次性重写"原则一致的选择。

---

## 12. 推荐路线（方案 B，5 阶段）

### Phase 0 安全止血（第 1-2 周）

1. 凭据迁移：`settings.json` 中的 secret 移入 OS 凭据库；迁移前自动备份原文件；`get_settings` 不再返回明文 key（S1 / S5）。
2. `mcp_bridge.json` 写后 `0o600`（S3）。
3. `assetProtocol.scope` 由 `**` 收敛（S4）。
4. 转换器：CI 断言 `CONVERTER_MANIFEST_PUBLIC_KEY` 非空；无签名时拒绝安装（S2）。
5. 补 PR CI 门（S8）。

### Phase 1 工程基线（第 3-5 周）

6. 定义 `AppError` enum 与 `From` 转换，按域逐步替换 `Result<String>`（优先 commands / ai / agent / webdav 的公共接口）。
7. 异步边界治理：`webdav/*` 31 处 `std::fs` → `spawn_blocking` / `tokio::fs`；`commands.rs:599/630` 等；`watch_permission_bridge` 与 `spawn_opencode_turn` 的阻塞调用移出。
8. `is_hard_denied` 从关键词黑名单升级为 argv 白名单 + worktree 前缀强制（S6）。

### Phase 2 单一事实源（第 6-7 周）

9. 扩展名 / 编码 / 路径 / 限制常量只在 Rust；前端经命令或生成代码获取；删除前端重复定义与 `main.rs:69-70` 的人工同步依赖。
10. IPC 契约结构化：命令 DTO + 生成式 TS 类型。

### Phase 3 渐进模块迁移（第 8-11 周）

11. Markdown 结构化解析（lint / outline / table / folding / formatter / footnotes / frontmatter）下沉 Rust，建立与 `markdown-it` 的**黄金样本对拍测试**；前端保留渲染管线不动。
12. 大文档分析下沉，与 Rust 读文件合并。

### Phase 4 收尾（第 12-13 周）

13. 拆 `commands.rs` 为领域模块；删除旧假流式 `ai_streaming`；SSE 改 `BytesMut` 游标；补 AI usage 统计；拆 `SettingsPanel` / `Editor` / `wysiwygSession` / `aiStore` 等大文件。

---

## 13. 人日估算

| 工作流 | 人日（区间） | 说明 |
| --- | ---: | --- |
| P0 安全止血（S1 / S2 / S3 / S4 + 迁移备份） | 8-12 | 凭据库对接占大头 |
| 异步边界治理 | 4-6 | 按文件清单批量改 |
| 结构化错误（`AppError` 替换） | 6-10 | 323 处，需分批 |
| 单一事实源（常量 / 契约） | 5-8 | 含生成代码 |
| `is_hard_denied` 升级 + AI key 移出前端 | 4-6 | |
| Markdown 解析下沉（含对拍测试） | 10-15 | 风险最高的迁移 |
| 大文档分析下沉 | 2-3 | |
| 拆 `commands.rs` + 拆前端大组件 + 清理（假流式 / SSE / usage） | 8-12 | |
| 可观测性、文档、回归 | 3-5 | |
| **合计** | **约 55-77** | 单人约 2.5-3.5 个月；2-3 人并行可压到 5-7 周 |

---

## 14. 测试与验收标准

### 测试金字塔

- **单元**：沿用现有 `cargo test`（221）+ `node:test`（167）；新增 `AppError`、常量生成、Markdown 解析下沉的**黄金样本对拍**（同一输入 TS / Rust 输出逐字符一致）。
- **集成**：新增 IPC 命令级集成测试 —— 临时目录走真实 `save_file_content_checked` CAS、`read_folder` 授权根、WebDAV 条件写、MCP `Hello` 握手、SSE 取消。
- **端到端**：Tauri 冒烟 —— 打开 / 编辑 / 保存 / 导出 PDF / Agent 回合 / 云备份 / 崩溃恢复。

### 各阶段验收（可复现命令）

- **Phase 0**：`settings.json` 中不再出现 secret 明文（grep 校验）；`mcp_bridge.json` 权限 0600；无公钥时 `install_converter_module` 必失败。
- **Phase 1**：`cargo clippy --locked --all-targets -- -D warnings` 通过；压测下 WebDAV 备份不再阻塞 UI；Windows / macOS 双端 `cargo test` 全绿。
- **Phase 2**：前端与 Rust 常量比对测试 0 差异。
- **Phase 3**：Markdown 对拍测试 100% 通过；`npm run build` + 现有 167 个前端测试全绿。
- **全程门禁**：

```bash
# 前端
npm run lint && npm test && npm run build

# 后端（src-tauri 目录）
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

### 回归红线（不可回退行为）

原子保存 + CAS 版本比对（`commands.rs:926/1106`）、授权根白名单、MCP token 握手、SSE 取消、Agent 审批与 worktree 隔离、转换器域名白名单。

---

## 15. 风险与回滚

| 风险 | 触发条件 | 缓解 / 回滚 |
| --- | --- | --- |
| Markdown 解析下沉语义漂移 | 与 markdown-it 行为不一致 | **黄金样本对拍先行**；feature flag 保留 TS 实现，双跑比对通过后再切换 |
| IPC 契约变更破坏前后端 | DTO / 命令签名改动 | 版本化命令、保留旧命令别名、前端类型生成 + 编译期校验；可 `git revert` |
| 异步改造引入死锁或数据竞争 | `spawn_blocking` 与锁交互 | 小步提交、集成测试、对 `DOCUMENT_SAVE_LOCKS` 等关键锁补并发测试 |
| 凭据迁移兼容 | 老 `settings.json` 无 secret 字段 | 迁移脚本 + 迁移前自动备份 `settings.json`；读取时兼容旧字段 |
| 用户未提交文档丢失 | 任何文件写逻辑改动 | 严格走 `recovery.rs` 崩溃快照 + 回收站；改动前跑保存回归 |
| 工期失控 | 一次性大改 | **强制方案 B 分阶段**，每阶段独立验收可停；禁止一次性重写 |

**通用回滚**：所有阶段以独立 commit / 分支推进，逐阶段可 `git revert`；涉及数据迁移（凭据）保留原文件副本与恢复脚本；前端旧实现保留至新实现验收通过再删除。

---

## 16. 最终结论

1. **可行性**：Rust 化重构**可行且风险可控**，前提是"**渐进**"而非"重写"。
2. **定位纠偏**：本项目**已经高度 Rust 化** —— 29,000 行 Rust 承载了文件安全、AI、Agent、MCP、云同步、导出、转换、回收站、恢复等全部核心业务；49,959 行 TS 主要用于 UI 与渲染。因此 **Rust 化的边际收益不在"性能"，而在"消除前后端双份口径、共享给 MCP / CLI、提升可测试性"**。
3. **真正的优先级**（与"Rust 代码占比"无关，按架构质量排序）：
   - **P0 安全**：凭证明文落盘（S1）、转换器签名可跳过（S2）、`mcp_bridge.json` 权限与 `assetProtocol` 范围（S3 / S4）。
   - **P1 稳定**：WebDAV 与部分 `commands.rs` 的 **async 阻塞 IO**（31 + 75 处）、`Result<String>` 结构化。
   - **P2 一致**：常量 / 编码 / 版本**单一事实源**；PR CI 门。
   - **P3 精修**：Markdown 结构化解析下沉（带对拍）、拆 `commands.rs` 与大组件、删假流式与 SSE 优化。
4. **推荐方案**：**方案 B（渐进式）**，5 阶段 / 约 55-77 人日（2-3 人并行 5-7 周）；**明确不推荐方案 C 一次性重写**。
5. **一句话总结**：这不是一个需要"补 Rust"的项目，而是一个**质量已高于平均、需要先把安全与异步边界补硬、再把前后端双份逻辑收敛为单一事实源**的项目 —— 做完这两件，架构健康度会有质变。

---

## 附：审计方法与边界

- **只读边界**：全程未修改任何源码、配置、锁文件；未安装或升级依赖；未运行改变状态的脚本；未 commit / push；未清理工作区。
- **取证手段**：`grep` / `sed` / `wc` / `find` 只读检索、`git status`、源码逐文件阅读；前端与后端各由一名独立审计代理并行取证，结论交叉复核。
- **工作区校验**：审计开始与结束时 `git status --porcelain` 均为空，`HEAD` 均为 `10a04d9`。
- **本文件**为审计结束后新增的产出物，是当前工作区中相对 `10a04d9` 的唯一新增文件。

### 待确认事项（下一阶段需实测）

1. `AUTHORIZED_FS_ROOTS` 白名单是否覆盖全部文件类命令（本次仅确认声明与调用点，未逐命令跑通）。
2. `spawn_turn` 主路径是否对超长 prompt（Windows 命令行约 32K 上限）做截断。
3. `restore_sessions` 中 `try_lock` 分支是否可能静默丢事件。
4. `ai_streaming` 假流式命令当前是否仍有前端调用方。
5. `webdav/write_config_atomic` 备份清理在失败中间态的原子性。
