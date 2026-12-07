# 阶段 0 安全修复复核报告

- 日期：2026-12-06
- 仓库：D:\Projects\Zeditor，分支 fix/code-file-highlighting，HEAD 10a04d9（v0.7.2）
- 阶段范围：审计安全发现包 S1–S4 + N1–N3（见 docs/architecture/REFERENCE_COMPARISON_AUDIT.md 第五节）
- 硬约束：不得破坏现有功能 / 用户数据 / 配置 / 主题 / 工作区

---

## 一、阶段结论（先看这里）

本阶段对 7 项安全发现逐项勘察后，**安全实施 3 项**（S3、S1 部分、N3 部分），全部通过质量门；**6 项经勘察判定"不宜在本阶段以代码方式安全落地"**，附证据与后续建议（其中 S2、S4、N1 若贸然改动会直接破坏已发布功能，违反硬约束）。

| 项 | 处置 | 一句话理由 |
|---|---|---|
| S3 mcp_bridge.json 权限 | ✅ 已实施 | 纯附加，Unix 生效，Windows no-op 无副作用 |
| S1 凭证明文（部分） | ✅ 已实施缓解 | settings.json 收紧 0600；完整钥匙串迁移需专门阶段 |
| N3 capabilities 去重 | ✅ 已实施 | 纯清理，语义中性 |
| S1 凭证→系统钥匙串 | 📋 记录待办 | 大改动，破坏现有 settings.json 读取风险 |
| S2 转换器签名 fail-closed | 📋 记录待办 | 翻转即破坏当前所有转换器导入（发布工程问题） |
| S4 assetProtocol scope 收紧 | 📋 记录待办 | 静态 scope 无法覆盖动态工作区，收紧即断图 |
| N1 save_file_* 授权根 | 📋 记录待办 | 一刀切会破坏导出/另存为（写用户自选路径） |
| N2 shell file:/// 收紧 | 📋 记录待办 | 低危；需打包应用验证 webview 链接解析 |
| N3 plugin-fs scope 收敛 | 📋 记录待办 | 收紧会破坏 Markmap/Workflow 写出 |

---

## 二、已实施修复（3 项）

### S3 — mcp_bridge.json 权限收紧（0600）

- **问题**：`src-tauri/src/mcp/mod.rs:98` 用 `std::fs::write` 写桥接文件（含访问令牌 token），未设权限。
- **修改**：
  - `src-tauri/src/mcp/clients.rs:393-400`：将既有私有 helper `set_new_file_permissions` 提升为 `pub(super)`（`#[cfg(unix)]` 设 0600，`#[cfg(not(unix))]` no-op）。复用而非新造。
  - `src-tauri/src/mcp/mod.rs:102` 之后新增一行：`clients::set_new_file_permissions(&info_path);`
- **调用链**：`McpBridge::start()` → `info_path()`（mod.rs:60，app_config_dir/mcp_bridge.json）→ `std::fs::write(&info_path, …)`（mod.rs:98）→ **新增** `clients::set_new_file_permissions(&info_path)` → Unix `fs::set_permissions(0o600)` / Windows no-op。
- **平台语义**：Unix（macOS/Linux）真实收紧为仅属主可读写；Windows 由 ACL 管理，`set_permissions` 为 no-op（无副作用）。

### S1（部分缓解）— settings.json 权限收紧（0600）

- **问题**：`settings.json` 以 `serde_json::to_string_pretty` 明文落盘，含 AI api_key、WebDAV/S3/Cloudinary 凭证等（S1）。
- **修改**：`src-tauri/src/commands.rs`
  - 新增私有 helper（紧邻 `save_settings_inner`）：`restrict_settings_file_permissions(path: &Path)`，`#[cfg(unix)]` 设 0600，`#[cfg(not(unix))]` no-op。
  - `save_settings_inner`（commands.rs:628）：`std::fs::write(path, …)` 改为 `std::fs::write(&path, …)`，写后调用 `restrict_settings_file_permissions(&path);` 并显式 `Ok(())`（返回类型不变，写失败仍经 `?` 传播 Err）。
- **调用链**：`save_settings()`（commands.rs:624）→ `save_settings_inner()`（:628）→ `std::fs::write(&path, …)` → **新增** `restrict_settings_file_permissions(&path)`。`get_settings()`（:595）在缺省文件时也经 `save_settings_inner` 落盘，同样受益。
- **平台语义**：同 S3，Unix 生效、Windows no-op。
- **定位**：这是 S1 的**部分缓解**（降低本机其他主体读取面），**不是完整修复**。完整方案见第三节 S1-full。

### N3（部分）— capabilities 重复条目去重

- **问题**：`src-tauri/capabilities/default.json` 中 5 条 window 权限重复声明两次。
- **修改**：删除重复的 `core:window:allow-hide` / `allow-show` / `allow-set-focus` / `allow-set-background-color` / `allow-set-theme`（原第 22–26 行，与第 9–13 行重复）。
- **语义**：权限仍各保留一次授予，行为中性；仅消除冗余与潜在歧义。JSON 有效性已回读确认（38 行，数组完整）。
- **未动**：fs 权限收敛（见第三节 N3-fs）。

---

## 三、勘察后判定"不在本阶段安全实施"的项（附证据与后续建议）

### S1-full — 凭证迁移系统钥匙串（Keychain / DPAPI / Credential Manager）

- **现状证据**：`Settings`（commands.rs:196）含 `AISettings.api_key`、`provider_api_keys`、`provider_profiles`、`WebSearchSettings.tavily_api_key/searxng_api_key`、`CloudinaryConfig.api_key/api_secret`、`S3Config.access_key/secret_key`、`WebDavSettings.password`、`S3Settings.access_key/secret_key`，全部随 settings.json 明文持久化。
- **不在本阶段理由**：迁移到 OS 凭证库是跨平台大改，需改变 settings.json 的读写路径与迁移/回退策略；处理不当会破坏现有用户配置（违反硬约束"不得破坏用户数据/配置"）。本阶段已用 0600 做部分缓解。
- **后续建议**：立专门阶段设计——凭证字段抽离到系统钥匙串、settings.json 仅存非敏感偏好、提供一次性迁移 + 失败回退 + 跨平台凭证 API 封装；需独立测试与回滚方案。

### S2 — 转换器签名 fail-closed

- **现状证据**：`verify_signature`（converter.rs:204-218）在 `CONVERTER_MANIFEST_PUBLIC_KEY` 未设时返回 `Ok(())`；公钥经编译期 `option_env!` 读取（converter.rs:175-185）。docs/releases/v0.3.7–v0.4.0.md 明示"当前未配置公钥，离线包无需 module.sig 即可导入（签名验证自动跳过）"。
- **不在本阶段理由**：翻转为 fail-closed（无签名拒绝）会**立即破坏当前所有构建的转换器模块导入**（发布构建未嵌入公钥），属破坏已发布功能，违反硬约束。
- **后续建议**：这是**发布工程**问题而非代码翻转——在 CI/release 构建嵌入公钥，或对 release 构建加"公钥必须非空"门禁。需真实公钥 + 构建配置变更。tests/converterModule.test.ts:20 断言 manager 引用 `/CONVERTER_MANIFEST_PUBLIC_KEY/`，改代码需保此测试。

### S4 — assetProtocol scope 收紧

- **现状证据**：tauri.conf.json:36-39 `assetProtocol.scope=["**"]`；`convertFileSrc` 用于媒体（mediaAssets.ts:45）与本地图片（markdownEnhancers.tsx:697）；CSP img-src 含 `asset:`/`http://asset.localhost`。
- **不在本阶段理由**：文档位于用户任选文件夹，静态 scope 无法安全覆盖动态工作区路径；收紧会**破坏任意工作区文件夹下的图片/媒体加载**（回归）。
- **后续建议**：设计动态 scope（按工作区授权根）或迁移到 data: URL / 受控资源服务；需评估渲染与性能影响。

### N1 — save_file_* 授权根校验

- **现状证据**：`save_file_bytes`（commands.rs:1046）、`save_file_content`（:1080）、`save_file_content_checked`（:1106）无 `ensure_fs_authorized`（而 create_file/delete/rename 有）。**关键**：`save_file_content/save_file_bytes` 被导出功能用于写用户自选路径——公众号 HTML（WeChatExportDialog.tsx:114）、Word/HTML 导出（MenuBar.tsx:799/820）、WebDAV 历史恢复（WebDavHistoryDialog.tsx:112-113）；`save_file_content_checked` 用于文档保存（appStore.ts:1297）。
- **不在本阶段理由**：一刀切加 `ensure_fs_authorized` 会**破坏导出与"另存为"**（写入授权根之外的用户自选路径）。安全修复需区分"可信文档保存"与"导出/另存为"（如打开文件时注册授权根 + 另存为单独处理），属设计任务。
- **后续建议**：设计文档保存路径的授权根注册（打开即注册父目录）+ 另存为/导出的显式豁免或单独校验；需覆盖"新建未命名文档另存为"场景测试。

### N2 — shell:allow-open 收紧 file:///

- **现状证据**：tauri.conf.json:96 shell.open 正则含 `file:///.+`。**全 src/ 未发现向 shell.open 传 file:// URL 的构造**（3 处 file:// 命中均为剥离前缀/规范化：localHistory.ts:23、linkPreview.ts:62；convertFileSrc 属 asset 协议非 shell.open）。文档链接经 `new URL(x, window.location.href)` 解析（WysiwygEditor.tsx:443-455、Preview.tsx:207-217），Tauri 基址为 tauri.localhost（匹配 `https?://`），外链为 http/mailto/tel。
- **不在本阶段理由**：低危；移除 file:/// 大概率安全（无合法使用），但 webview 相对链接解析只能在**打包应用**跨平台验证，误改可能破坏本地链接打开。
- **后续建议**：打包应用验证相对/本地链接行为后，移除 `file:///.+` 分支（届时为快速收益）。证据已备妥。

### N3-fs — plugin-fs 权限收敛

- **现状证据**：capabilities fs 权限（fs:default + read-file/write-file/read-dir/copy-file/mkdir/remove/rename/exists）。前端 2–3 处直用 plugin-fs：MarkmapViewer.tsx:3（writeFile）、WorkflowViewer.tsx:5（writeTextFile）、projectContext.ts。
- **不在本阶段理由**：收敛/移除 fs 权限会**破坏这些组件**。本阶段已安全完成去重；fs 收敛需先迁移这些用法。
- **后续建议**：将 Markmap/Workflow 写出改走 Rust 命令（如 save_file_bytes 或专用导出命令）后，再收窄 fs 能力。

---

## 四、测试与质量门结果（全部通过）

| 门禁 | 命令 | 结果 |
|---|---|---|
| Rust 格式 | `cargo fmt --check` | 我修改的 3 个 .rs 文件干净；仅 main.rs 有**既有** diff（见风险节） |
| Rust lint | `cargo clippy --all-targets -- -D warnings` | ✅ exit 0，无警告 |
| Rust 测试 | `cargo test` | ✅ **280 passed, 0 failed, 10 ignored** |
| 前端测试 | `npm test` | ✅ **1026 passed, 0 failed**（本阶段未改前端，确认基线绿） |

- 变更集经 `git status`/`git diff --stat` 确认恰为 4 个文件，main.rs 未被触碰。
- 测试计数较审计快照（cargo 269 / npm 980）有所增长，系审计后新增测试所致；本阶段未新增测试，关键结论是 **0 失败**。

---

## 五、剩余风险与未验证项（如实标注）

1. **0600 文件权限为 Unix 专属**：Windows（主平台）上 `std::fs::set_permissions` 为 no-op（ACL 管理），S3/S1 缓解在 Windows 不产生实际权限收紧。**Unix 上的运行时 0600 行为未在本机（Windows）验证 → NOT RUN on Unix**；代码编译干净、测试通过。
2. **capabilities 去重**：语义中性（权限各保留一次），但完整 Tauri 构建未在本阶段运行（依赖平台工具链）；JSON 有效性已回读确认。
3. **main.rs 既有格式 diff**：`cargo fmt --check`（rustfmt 1.11.0-stable）要求将 `OPENABLE_TEXT_EXTENSIONS`（main.rs:69）从紧凑多列改为每行一项。此为**既有**状态、与本阶段无关、且**未处理**——用本地 rustfmt 重排可能与 CI rustfmt 版本冲突，属超范围，建议单独核实 CI rustfmt 版本后处理。
4. **S1 仅部分缓解**：settings.json 仍明文存凭证（仅收紧文件权限），完整钥匙串迁移待专门阶段。

---

## 六、Git diff 摘要

```
 src-tauri/capabilities/default.json |  5 -----
 src-tauri/src/commands.rs           | 18 ++++++++++++++++--
 src-tauri/src/mcp/clients.rs        |  4 ++--
 src-tauri/src/mcp/mod.rs            |  3 +++
 4 files changed, 21 insertions(+), 9 deletions(-)
```

- `src-tauri/src/mcp/clients.rs`：`set_new_file_permissions` 私有 → `pub(super)`（2 处 cfg 变体）。
- `src-tauri/src/mcp/mod.rs`：桥接文件写入后 +1 行权限收紧调用。
- `src-tauri/src/commands.rs`：+`restrict_settings_file_permissions` helper（cfg 双变体）；`save_settings_inner` 写后收紧 + 显式 `Ok(())`。
- `src-tauri/capabilities/default.json`：−5 条重复 window 权限。

---

## 七、停止门禁

阶段 0（安全修复包）已完成可安全落地的部分并通过全部质量门。按阶段门禁工作流，**在此停止，等待确认后再进入阶段 1**。

需用户决策/知悉：
- 是否认可本阶段"3 项实施 + 6 项记录待办"的处置（尤其 S2/S4/N1 不因追求"修复"而破坏已发布功能）。
- 阶段 1 起始项以 IMPLEMENTATION_ROADMAP.md 为准（主题引擎 Theme Engine 相关）。
- S1-full、S2、S4、N1、N2、N3-fs 是否纳入后续阶段排期（建议各自立专门任务，附本报告的证据与回滚考量）。