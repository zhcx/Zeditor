# Zeditor 审计与修复 · Handoff 交接文档（2026-12-14）

> 生成时间：2026-12-14 16:15（Asia/Shanghai）
> 分支：`main`　HEAD：`ae90666`（与 2026-12-13 相同，本轮**未提交任何 commit**）
> 状态：**审计切片基本齐全；仅完成选定的一批遗留项修复（6 项）；其余审计发现尚未修复，主题优化未开始。**
> 前序交接：`docs/reviews/2026-12-13-audit-handoff.md`（保留，不覆盖；本文与其互补）。
> 供后续 Agent 无上下文接力。本会话未做破坏性 Git 操作。

---

## 1. 任务与目标

- 原始需求（接续 2026-12-13 handoff §1）：**完整审核代码、查找并修复 bug，并参考业内成熟产品优化明暗两套主题。**
- 当前阶段进度：

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| A. 审计 | 全仓只读审计，产出带 `file:line` 的清单 | **基本完成**：2026-12-14 批次已补齐大量前后端切片报告（见 §4）；早期 5 模块见 2026-12-13 handoff §3/§4 |
| B. 修复 | 按清单修复 bug | **部分完成**：本轮只修了选定的 6 项遗留（见 §3）；其余发现**未开始** |
| C. 主题优化 | 参考成熟产品优化 light/dark | **未开始**（方案与色值建议见 2026-12-13 handoff §4.1） |

---

## 2. 环境、基线、约束

### 2.1 环境
- 工作区：`D:\Projects\Zeditor`；Tauri 2 + React 18 + TypeScript + zustand + monaco-editor。
- 工具链：node v26.13.1；npm 11；**git 在 `C:\Program Files\Git\bin\git.exe`（不在 PATH，调用需全路径）**；rustc/cargo 1.100.0。
- DSH：`danger-full-access`，审批提示**禁用且自动拒绝**——**不得设 `sandbox_permissions`**（会直接被拒）。

### 2.2 本轮实测基线（2026-12-14）
- `npx tsc -b` → **exit 0**
- `npx eslint`（本次改动/新增文件子集）→ **0 error / 0 warning**
- `npm test`（`node --test tests/*.test.ts`）→ **1186 项全通过**（本会话起始 1177，本轮新增 9 例）
- `cargo check`（`src-tauri`）→ **exit 0**
- `cargo test --bin zeditor remote_image_ssrf_tests` → **3 passed / 0 failed**

### 2.3 尚未运行的验证（NOT RUN）
- **整仓 `npm run lint`（`eslint .`）未跑**；本轮只对改动文件子集跑 eslint。
- **完整 `cargo test` / `cargo clippy` / `cargo fmt` / `cargo build` 未跑**；只跑了 `cargo check` 与 3 个新增单测。
- 桌面 WebView2 E2E / 真机交互未跑；⑥ 远程图片真实公网下载未联网实测。

### 2.4 工作区状态（重要）
- `git status` 显示 **125 个已修改/未跟踪项**（含大量历史遗留改动与本轮修复），**全部未提交**；远端 HEAD 仍是 `ae90666`。
- **风险**：切勿 `git add -A` / `git clean` / `git reset`——会混入历史半成品与本轮改动。提交前须按文件甄别、原子分组。

### 2.5 硬约束（沿用 2026-12-13 handoff §2.3，摘要）
- 审计严格只读；每条结论带 `file:line` + 关键代码 + 根因 + 影响；不确定标「待验证」；禁止编造行号/代码。
- 修复前需用户确认；每阶段以「书面报告 + 测试结果 + 基线检查 + 未决风险 + 停止门」收尾；本机无法运行项标 `NOT RUN`。
- 偏好原子独立提交、自包含模块、向后兼容设置字段、保留回退路径。
- 安全相关修复须补对抗性测试；安全阶段验收门 = `cargo test --locked` + `cargo clippy` + 书面安全报告。
- 汇报格式：`## 完成内容 / ## 修改文件 / ## 验证 / ## 未完成风险 / ## 下一步`；事实、推断、建议分离。

---

## 3. 本轮（2026-12-14）已完成的修复

> 详见归档：`docs/reviews/audit-2026-12-14/2026-12-14-backlog-remediation.md`。

| 编号 | 问题 | 状态 | 主要改动 |
| --- | --- | --- | --- |
| ① | CI 未配置转换模块签名公钥，离线导入按 Fail-Closed 拒绝 | **无需改代码**，发布前在 GitHub `Settings → Variables` 填 `CONVERTER_MANIFEST_PUBLIC_KEY` | 配置清单 `ci-public-key-checklist.md`；代码事实 `src-tauri/src/converter.rs:175-228` |
| ② | 批量替换后不刷新已打开标签页；确认处数受 2000 上限影响偏小 | 已修复 | `src/components/DocumentSwitcher/DocumentSwitcher.tsx:438-487` |
| ③ | WebDAV 历史双击竞态可打开错误版本；无 Esc；全局首份备份不预载 | 已修复 | `src/components/WebDav/WebDavHistoryDialog.tsx:60-113` |
| ④ | 对话面板工作区根目录永久陈旧；联网搜索不可取消、切会话污染上下文 | 已修复 | `src/components/Chatbot/AIChatbotPanel.tsx`、`src/utils/storage.ts:21-42`、`src/services/webSearch.ts:53` |
| ⑤ | 预览区非 SVG `<style>` 全局泄漏 | **低风险缓解**（根治需 Shadow DOM，未做） | `src/utils/safeHtml.ts:36-44` |
| ⑥ | docx 远程图片 SSRF | 已修复（前端校验 + Rust 出口下沉） | `src/utils/docxImages.ts:3,87-96`、`src/utils/remoteImageUrlGuard.ts`、`src-tauri/src/commands.rs`（末尾 `fetch_remote_image`）、`src-tauri/src/main.rs:380` |

本轮新增测试：
- `tests/remoteImageSsrfGuard.test.ts`（4 例，运行时纯函数单测）
- `tests/audit2026Regression.test.ts`（5 例，②③④⑤⑥ 源码级回归护栏）

---

## 4. 审计覆盖矩阵（接力必读）

### 4.1 2026-12-14 批次切片报告（项目内 `docs/reviews/audit-2026-12-14/`）
- `audit-fe-app-chrome.md` —— `App.tsx` / `MenuBar/` / `Sidebar/`
- `audit-fe-editor.md` —— `Editor/` & `Toolbar/`
- `audit-fe-state-core.md` —— `aiStore.ts` & `appStore.ts`
- `audit-fe-state-services.md` —— 其余 9 个 Store + `services/` + `hooks/`
- `audit-fe-ui-dialogs.md` —— Dialogs & Views（18 目录 26 文件）
- `audit-fe-wysiwyg.md` —— `Wysiwyg/` & `Preview/`
- `fe-settings-export.md` —— Settings, WebDAV, Export & ConverterDialog
- `fe-chatbot-ai-i18n.md` —— Chatbot, AI, AIPalette, i18n & Types
- `fe-knowledge-workflow.md` —— Knowledge, Library, DocumentSwitcher & WorkflowViewer
- `fe-utils-markdown-p1.md` / `fe-utils-markdown-p2.md` —— Frontend Utils Markdown（两段）
- `fe-utils-workflow-knowledge.md` / `fe-utils-misc-infra.md` —— 其余 Utils
- `audit-rust-commands-1.md`（`commands.rs:1-2400`）/ `audit-rust-commands-2.md`（`:2401-4983`）
- `audit-rust-io-1.md`（converter/recycle/recovery/main/local_history）/ `audit-rust-io-2.md`（pdf/image/imaging/text_encoding/file_version/export_image）
- `audit-rust-webdav-1.md`（client/manifest/model/sigv4/live_tests）；`_raw-audit-rust-webdav-2.md`（manager/path/s3/assets/mod/queue）
- `audit-rust-agent-rest.md`（`agent/` 未通读区间）
- `_raw-audit-rust-ai.md` / `_raw-audit-rust-mcp.md` —— rust ai / mcp 模块

### 4.2 早期 5 模块（见 `docs/reviews/2026-12-13-audit-handoff.md` §3/§4）
主题系统（`2026-12-10-theme-system-audit.md`）、rust-agent（原文 `_raw-audit-rust-agent.md`）、utils/wysiwyg（`_raw-audit-utils-wysiwyg.md`）、state-ai（仅存 1–4 条）、ui-core（仅存 1–3 条）。

### 4.3 仍需补全的缺口
- `audit-state-ai` 第 5–12 条、`audit-ui-core` 第 4–9 条在前序会话送达时被截断，**已永久丢失**，需重派补全（见 2026-12-13 handoff §4.4/§4.5、§7）。

> 注意：切片报告数量多 ≠ 全仓无问题；本文未逐条汇总全部发现，**精确结论以各报告原文为准**。

---

## 5. 未修复的审计发现（下一阶段主任务）

- 2026-12-14 批次各切片报告中的 **[高]/[中]** 条目，除本轮已修的 ②③④⑥ 外，**基本都未修复**。
- 2026-12-13 handoff 已明确的 **[高]** 仍待修（示例，务必回原文核对）：
  - `src-tauri/src/agent/adapters.rs:181-194` —— headless 可直达 `danger-full-access`，无二次确认。
  - `src-tauri/src/agent/bridge.rs:40-57,425-462` —— 后端拉黑为进程内永久态、无 TTL。
  - `src/stores/aiStore.ts:77-94,187-198` —— AI 超时只断前端 Promise 不取消后端。
  - `src/stores/appStore.ts:1248-1263` —— 重载磁盘版本清空撤销历史，快照删除失败仅告警（**原审计标记的最高风险处**）。
- 主题优化（C 阶段）未开始，方案见 2026-12-13 handoff §4.1。

**建议顺序**：各模块 [高] → P1 → 主题优化；每项「最小改动 → `tsc -b` + 相关 eslint + `npm test` → 原子提交 → Diff 复核」。

---

## 6. 验证状态（截至交接）

- 已完成：本轮 6 项修复的编译/测试（见 §2.2）；全部改动未提交。
- **NOT RUN**：整仓 lint、完整 cargo test/clippy/fmt/build、桌面 E2E、⑥ 真实公网下载。
- 所有「待验证/待实测」条目均为静态推断，修复前应先在可写环境实测确认。

---

## 7. 原始材料索引（恢复细节时直接读这些，勿盲目 decompress）

项目内：
- `docs/reviews/audit-2026-12-14/` —— 本批 22 份切片报告（见 §4.1）。
- `docs/reviews/audit-2026-12-14/2026-12-14-backlog-remediation.md` —— 本轮 6 项修复归档。
- `docs/reviews/audit-2026-12-14/ci-public-key-checklist.md` —— ① 公钥配置清单。
- `docs/reviews/2026-12-13-audit-handoff.md` —— 前序交接（含早期 5 模块完整发现与主题优化细节）。
- `docs/reviews/2026-12-10-theme-system-audit.md` —— 主题审计完整报告（529 行 / 32 KB）。

项目外（`C:\Users\zhcx\.dsh\profiles\desktop\docs\reviews\`）：`_raw-audit-rust-agent.md`、`_raw-audit-utils-wysiwyg.md`、`_raw-audit-state-ai.md`（仅 1–4）、`_raw-audit-ui-core.md`（仅 1–3）、`_raw-context-b21.md`/`_raw-b21-full.txt`。

---

## 8. 风险与注意事项

1. **覆盖率**：切片虽多，但没有形成全仓汇总清单；不要据此断言“全仓已审/无问题”，逐份报告读。
2. **两份早期报告截断**：`audit-state-ai` 5–12、`audit-ui-core` 4–9 需重派恢复。
3. **125 个未提交改动**：提交前按文件甄别，禁止 `git add -A`/`clean`/`reset`/强推。
4. **⑤ 仅缓解**：预览区 CSS 隔离的根治需 Shadow DOM（独立阶段，涉及 `Preview.tsx` 的 `innerHTML` 目标、`markdownEnhancers` 的 `container.querySelectorAll`、事件 `composedPath()` 等连锁改动）。
5. **⑥ 未联网实测**：Rust 下沉已落地，建议桌面导入含远程图片的 docx 实测。
6. **主题生成链**：改色板必须改 `src/themes/index.ts` 后重跑 `scripts/generate-theme-data.mjs`，否则运行时与产物不一致。
7. **待验证结论**：修复前先在可写环境实测，避免按错误推断改代码。
