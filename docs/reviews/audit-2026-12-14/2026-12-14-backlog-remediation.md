# Zeditor 审计遗留项修复归档（2026-12-14）

> 本文归档 2026-12-14 审计遗留 6 项的根因、修复方式、测试与遗留风险，与同目录各
> `audit-*.md` / `fe-*.md` 切片报告及 `ci-public-key-checklist.md` 配套。
> 结论级别：① 为发布工程问题（无需改代码）；②③④⑥ 已修复并验证；⑤ 已做低风险缓解，
> 根治（预览区 Shadow DOM 隔离）仍留待独立阶段。

## 一、范围与结论总览

| 编号 | 问题摘要 | 等级 | 状态 | 主要改动 | 验证 |
| ---- | -------- | ---- | ---- | -------- | ---- |
| ① | CI 未配置转换模块签名公钥，离线导入按 Fail-Closed 拒绝 | 高（发布阻断） | 待发布前填 GitHub Variable，**无需改代码** | `docs/reviews/audit-2026-12-14/ci-public-key-checklist.md` | 已核对代码路径 |
| ② | 批量替换后不刷新已打开标签页；确认提示的匹配数受 2000 条上限影响偏小 | 中 | 已修复 | `DocumentSwitcher.tsx` | tsc / eslint / test |
| ③ | WebDAV 历史对话框双击竞态可打开错误版本；无 Esc；全局模式首份备份不预载 | 中 | 已修复 | `WebDavHistoryDialog.tsx` | tsc / eslint / test |
| ④ | 对话面板工作区根目录读取后永久陈旧；联网搜索无法取消、切会话会污染上下文 | 中低 | 已修复 | `AIChatbotPanel.tsx`、`storage.ts`、`webSearch.ts` | tsc / eslint / test |
| ⑤ | 预览区 `<style>` 升级为全局样式，Mermaid 内部 CSS 可能泄漏影响宿主 UI | 低（根治需 Shadow DOM） | 已低风险缓解 | `safeHtml.ts` | tsc / eslint / test |
| ⑥ | docx 远程图片导入的 SSRF（可读内网/云元数据，前端拦截可被 DNS rebinding 绕过） | 中 | 已修复（前端 + Rust 出口下沉） | `docxImages.ts`、`remoteImageUrlGuard.ts`、`commands.rs`、`main.rs` | cargo check / cargo test / tsc / eslint / test |

## 二、逐项详述

### ① CI：转换模块签名公钥配置（无需改代码）

- **根因/现状**：`.github/workflows/build.yml:32` 通过 `vars.CONVERTER_MANIFEST_PUBLIC_KEY` 注入；
  `src-tauri/src/converter.rs:175-191` 用 `option_env!("CONVERTER_MANIFEST_PUBLIC_KEY")` 读取，
  未设置时为空。离线导入路径 `verify_signature_strict(..., require_key=true)`（约 `converter.rs:210-228`）
  在无公钥时**直接报错并拒绝**未验签的离线导入（Fail-Closed）；在线 HTTPS 下载路径不受影响。
- **结论**：这是发布工程动作，不是代码缺陷。需在 GitHub 仓库 `Settings → Variables` 配置正式的
  32 字节原始 Ed25519 公钥（STANDARD Base64），再用私钥对 `module.json` 生成 `module.sig`。
- **详见**：`docs/reviews/audit-2026-12-14/ci-public-key-checklist.md`（含生成、签名、配置、验证与回退步骤）。

### ② DocumentSwitcher：批量替换的处数提示与标签页同步

- **根因**：
  - `confirmReplace` 用 `activeSearch?.matches.length`（`matches` 服务端上限 2000，且检索可能截断）估算，
    与实际替换处数不符，提示偏小。
  - 批量替换直接改写磁盘文件，但已打开标签页仍持有旧内容，替换后不刷新会看到过期文本。
- **修复**（`src/components/DocumentSwitcher/DocumentSwitcher.tsx`）：
  - `confirmReplace`（约 `:474-487`）在 Diff 预览就绪时改用
    `activeDiffs.reduce((sum, diff) => sum + diff.replacements, 0)` 真实处数，并显示文件数；
    未预览时退回 `matches.length` 且明确提示“已达预览上限，建议先预览 Diff”。
  - `runReplaceSearch`（约 `:438-472`）在应用替换后，按 `response.diffs` 的路径匹配已打开标签页：
    `tab.modified || !tab.encoding` 的记录为冲突项**不覆盖**，其余 `reopenTabWithEncoding(tab.id, tab.encoding)`
    从磁盘重载；有冲突时弹窗提示手动核对。
- **测试**：`tests/audit2026Regression.test.ts`（源码级行为护栏）。

### ③ WebDavHistoryDialog：双击竞态、Esc、全局预载与状态清理

- **根因**：
  - 双击文档行/版本行会并发发起 `loadVersions`，`openLatestVersion` 读取的是 `versions[0]`，
    列表切换后可能打开**错误文档的版本**。
  - 无 Esc 关闭；全局模式下首份备份的版本列表不点不加载；关闭后临时状态残留。
- **修复**（`src/components/WebDav/WebDavHistoryDialog.tsx`）：
  - `openingRef` 防重入（约 `:60-62`），`openLatestVersion` 在 `await loadVersions` 后校验
    `versionsDocumentId === 目标文档` 才读最新版本（约 `:109-113`、打开函数内）。
  - 渲染期按 `previousOpen` 变化重置选中/下载/错误/恢复路径状态（约 `:63-74`）。
  - 全局模式默认预载 `documents[0]` 版本（约 `:85-92`）；`Esc` 关闭（约 `:94-105`）。
- **测试**：`tests/audit2026Regression.test.ts`。

### ④ AIChatbotPanel：工作区根目录响应式 + 联网搜索可取消

- **根因**：
  - `workspaceConfig` 在挂载时一次性读取 `zeditor.workspace-roots`，切换工作区后永久陈旧。
  - `handleSend` 先 `await performWebSearch` 再发送，期间无法取消；切会话后迟到的搜索结果会注入新会话。
- **修复**：
  - `src/utils/storage.ts:21-42` 新增 `WORKSPACE_ROOTS_STORAGE_KEY` / `WORKSPACE_ROOTS_CHANGED_EVENT`，
    `writeStoredStringArray` 在写入工作区根目录后 `dispatchEvent(new CustomEvent(...))`（同标签页
    `storage` 事件不触发，故用自定义事件）。覆盖 Sidebar 全部 5 处写入。
  - `src/components/Chatbot/AIChatbotPanel.tsx`：`workspaceRoot` 改为 state 并监听 `storage` 与自定义事件
    （约 `:105-115`），`workspaceConfig` 依赖 `[workspaceRoot]`；`sendAbortRef`（约 `:185-186`）、
    `abortWebSearch`（约 `:259-266`）；`handleSend` 记录 `conversationAtSend`，`performWebSearch` 传入
    `AbortController.signal`，取消或会话变更则丢弃结果、还原草稿（约 `:268-320`）；发送键在搜索中变为
    “停止/取消”（约 `:671`）。
  - `src/services/webSearch.ts:53` `performWebSearch(query, settings, signal?)` 支持取消信号。
- **测试**：`tests/audit2026Regression.test.ts`。

### ⑤ safeHtml：预览区 `<style>` 全局泄漏的低风险缓解

- **根因**：预览 HTML 直接注入宿主 DOM（尚未隔离到 Shadow DOM），`<style>` 会升级为全局样式；
  Mermaid 生成的 SVG 内部含 `<style>`，其选择器可能影响宿主 UI。
- **修复**（`src/utils/safeHtml.ts:36-44`）：DOMPurify 之后移除**不在 `<svg>` 内**的 `<style>`
  （`if (!style.closest('svg')) style.remove()`），保留 Mermaid SVG 内部样式。
- **测试**：`tests/audit2026Regression.test.ts`（源码级契约；仓库无 jsdom，无法运行时验证 DOMPurify）。
- **未根治**：真正隔离需预览区 Shadow DOM（见“后续建议”）。

### ⑥ docx 远程图片 SSRF：前端校验 + Rust 出口下沉

- **根因**：`src/utils/docxImages.ts` 远程图片直接 `fetch`，无主机/IP 校验，可被引导读取内网/云元数据
  （如 `169.254.169.254`），且前端校验无法防 DNS rebinding / 公网跳内网重定向。
- **修复**：
  - 前端纯函数模块 `src/utils/remoteImageUrlGuard.ts`：`isBlockedIpv4/isBlockedIpv6/isBlockedRemoteHost/
    assertSafeRemoteImageUrl`，拒绝非 http(s)、userinfo、`localhost`/`.local`/`.internal`/`.home.arpa`
    及私网/回环/链路本地/CGNAT/组播 IP 字面量。
  - `src/utils/docxImages.ts:3,87-96`：Tauri 运行时改调 `invoke('fetch_remote_image')`；浏览器/开发环境
    降级为 `assertSafeRemoteImageUrl` + fetch（跟随重定向后再次校验）。
  - Rust `src-tauri/src/commands.rs`（文件末尾）新增 `fetch_remote_image`：`validate_remote_image_url`
    → `tokio::net::lookup_host` 校验所有解析 IP 为公网 → `.resolve(&host, 已校验IP)` 钉住连接（防
    DNS rebinding）→ `redirect(Policy::none())` 手动跟随最多 5 跳且每跳重校验 → 要求 `Content-Type: image/*`
    → 流式 20 MiB 上限、15s 超时 → 返回 data URL。
  - `src-tauri/src/main.rs:380` 注册 `commands::fetch_remote_image,`。
- **测试**：
  - Rust：`commands::remote_image_ssrf_tests`（3 个单测）——回环/私网/云元数据/`fc00::`/`fe80::` 拦截，
    公网放行，`localhost`/`.internal`/`ftp://`/userinfo URL 拒绝。
  - TS：`tests/remoteImageSsrfGuard.test.ts`（4 个用例）覆盖同一判定；`tests/audit2026Regression.test.ts`
    锁定前端接线与 Rust 注册/重定向策略/钉 IP。

## 三、测试与验证记录

| 命令 | 结果 |
| ---- | ---- |
| `cargo check`（`src-tauri`） | exit 0 |
| `cargo test --bin zeditor remote_image_ssrf_tests` | 3 passed / 0 failed |
| `npx tsc -b` | exit 0 |
| `npx eslint`（本次改动/新增文件） | exit 0，0 error / 0 warning |
| `npm test` | **1186 passed / 0 failed**（基线 1177 + 新增 9） |

新增测试文件：
- `tests/remoteImageSsrfGuard.test.ts`（运行时纯函数单测，4 例）
- `tests/audit2026Regression.test.ts`（②③④⑤⑥ 源码级回归护栏，5 例）

## 四、未完成 / 风险（NOT RUN）

- **⑤ 仅缓解**：SSR 泄漏的根治需 Shadow DOM，未实施；`safeHtml` 的运行时净化行为仍依赖桌面/集成环境实测。
- **②③④ 为源码级断言**：锁住关键调用不丢失，但不能替代交互测试；建议桌面人工点验：
  历史双击、批量替换后标签页重载、搜索中取消与切会话。
- **⑥ 真实公网下载未联网实测**：只验证了 SSRF 判定、编译与单测；建议在 Tauri 桌面导入含远程图片的
  docx 实测一次。
- **未提交 Git**：本次所有改动留在工作区（仓库本来即有大量无关待提交改动，未触碰）。

## 五、后续建议

1. ⑤ 预览区 Shadow DOM 隔离（独立阶段）：容器 `attachShadow` + 注入现有样式、渲染/增强/选中/点击改走
   shadowRoot、`event.composedPath()` 取真实目标；回归 Mermaid/KaTeX/代码块/图片菜单/滚动同步。
2. ⑥ 远程图片抓取的 Rust 出口已在本次落地；补一次真实网络与桌面回归。
3. ① 在 GitHub 仓库 `Settings → Variables` 填入正式 `CONVERTER_MANIFEST_PUBLIC_KEY` 后重跑 CI。
4. 视需要把本目录零散切片报告整理成一个带索引的 `README.md`。

## 六、变更文件清单

- 新增：`src/utils/remoteImageUrlGuard.ts`
- 修改：`src/utils/docxImages.ts`（引用纯模块 + Tauri 走 Rust 命令）
- 修改：`src/utils/safeHtml.ts`
- 修改：`src/utils/storage.ts`
- 修改：`src/services/webSearch.ts`
- 修改：`src/components/DocumentSwitcher/DocumentSwitcher.tsx`
- 修改：`src/components/WebDav/WebDavHistoryDialog.tsx`
- 修改：`src/components/Chatbot/AIChatbotPanel.tsx`
- 修改：`src-tauri/src/commands.rs`（新增 `fetch_remote_image` + 3 个单测）
- 修改：`src-tauri/src/main.rs:380`（注册命令）
- 新增测试：`tests/remoteImageSsrfGuard.test.ts`、`tests/audit2026Regression.test.ts`
- 配套清单：`docs/reviews/audit-2026-12-14/ci-public-key-checklist.md`
