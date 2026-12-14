# Zeditor 全量审计 · Handoff 交接文档

> 生成时间：2026-12-13 19:53（Asia/Shanghai）
> 分支：`main`　HEAD：`ae90666 fix(mcp): 修复 sidecar 握手写出任务顺序导致连接静默挂起`
> 状态：**审计阶段进行中，尚未进入修复与主题优化阶段**。本文件供后续接力 Agent 无上下文继续。
> 全程只读：仓库内**零代码改动**，唯一未跟踪新增文件是主题审计报告 `docs/reviews/2026-12-10-theme-system-audit.md`。

---

## 1. 任务与目标（原始需求）

- 用户原始需求（m00002）：**「完整审核代码，查找 bug 并修复，并参考业内成熟产品对明暗两个主题做进一步优化。」**
- 后续追加（m00283 / m00355）：**在当前 token 耗尽前形成本 handoff 文档，以便后续接力完成。**

拆解为三段工作，当前进度：

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| A. 审计 | 全仓只读审计，产出带 `file:line` 的问题清单 | **进行中**：5 个模块已交付，其余须重派（见 §3） |
| B. 修复 | 按清单修复 bug（原子提交，向后兼容） | **未开始** |
| C. 主题优化 | 参考成熟产品优化 light/dark 两套主题 | **未开始**（调研与报告已完成，见 §4.1） |

---

## 2. 环境、基线、硬约束

### 2.1 技术栈与环境
- 工作区：`D:\Projects\Zeditor`　Tauri 2 + React 18 + TypeScript + zustand + monaco-editor。
- DSH：`danger-full-access`，审批提示**禁用且在自动拒绝状态**——**不得设 `sandbox_permissions`**（会直接被拒）。
- 当前模型为 workbuddy/deepseek-v4.1-flash；上一段会话为 trae-cn/minimax-m4。

### 2.2 审计基线（改动前，供回归对比）
- `npm run lint` → **0 warning / 0 error**
- `npx tsc -b` → **通过**
- `npm test`（`node --test tests/*.test.ts`）→ **1163 项全通过**
- Rust：`cargo fmt` / `cargo clippy` / `cargo test` → **NOT RUN（本会话未执行，须后续补）**

### 2.3 用户流程约束（来自 OpenViking 记忆，具约束力，必须遵守）
- **code_audit_methodology**：审计严格只读（不建/改/删文件、不 git 写、不跑 build/test/npm/cargo/node；仅 read/grep/glob 与只读 bash）；每条结论须带 `file:line` + 关键代码 + 根因 + 影响；不确定标「待验证」；**禁止编造行号或代码**；仅 UI 字符串不算证据。
- **phase_gate_workflow / development_workflow**：每阶段以「书面报告 + 测试结果 + 基线告警检查 + 未决风险 + 停止门」收尾；本机无法运行的验证标 `NOT RUN`；进入下一阶段前需用户确认（与「质量门通过后自动进入下一阶段」并存时取**更严格**者）；偏好原子独立提交、自包含模块、向后兼容设置字段、保留回退路径。
- **repair_validation**：Windows 与 macOS 分别验证，禁以模拟测试冒充真机；产出须含 Windows 修复、macOS 修复、平台差异、测试结果、未决风险。
- **security_test_coverage**：安全边界修复须有对抗性测试（符号链接攻击、脚本替换、Python 解释器替换、IPC 超长/不完整请求、Windows Job 竞态、文件替换 TOCTOU、Helper 安装中断）；破坏性安全测试仅在隔离环境；P0 必修、P1 修复或以明确理由阻断；安全阶段验收门 = `cargo test --locked` + `cargo clippy` + 书面安全报告。
- **code_refactoring_constraints**：借鉴参考项目/主题资源前先核查许可证，不复制未发布或无许可代码；主题/公式/导出系统禁 `eval`/`Function`/任意 JS、不安全外部资源、破坏性 Markdown 改动。
- **汇报格式**（`~/.dsh/AGENTS.md`）：`## 完成内容 / ## 修改文件 / ## 验证 / ## 未完成风险 / ## 下一步`；事实、推断、建议分离、不编造、保护原始文件。

---

## 3. 审计覆盖矩阵（**接力第一件事就是按此表补齐未审范围**）

### 3.1 已交付（有报告，见 §4 / §7 原始文件）

| 子代理 | 范围 | 结论摘要 | 原始文件 |
| --- | --- | --- | --- |
| `audit-theme` | 主题系统 `src/themes/` + `src/styles/` + 校验脚本 | 529 行报告；P0×4 / P1×4 / P2×6；分级 C/D 缺陷 9 项 | `docs/reviews/2026-12-10-theme-system-audit.md` |
| `audit-rust-agent` | `src-tauri/src/agent/` 7 文件 6292 行 | 12 条（[高]×2、[中]×1 + 其余）；含正面结论与未通读区间 | `_raw-audit-rust-agent.md` |
| `audit-utils-wysiwyg` | `src/utils/wysiwyg/` 17 文件 + 编辑器 utils 13 文件 | 5 中 + 7 低，**无高** | `_raw-audit-utils-wysiwyg.md` |
| `audit-state-ai` | `src/stores/aiStore.ts` + `appStore.ts` | 12 条（[高]×2 + 中若干）；**本处仅保留第 1–4 条** | `_raw-audit-state-ai.md`（部分） |
| `audit-ui-core` | `src/components/` 核心编辑器 UI | 9 条（全[中]）；**本处仅保留第 1–3 条** | `_raw-audit-ui-core.md`（部分） |

### 3.2 失败、需重派（子代理 `failed before it finished. It left no closing message.`，**无报告**）

> 教训：单代理范围须 ≤ 约 **30 文件 / 6000 行**；子代理并发上限 **8**（超出整批报 `Error: subagent limit reached (active child limit: 8)`）。下列均因范围过大或超限失败。

| 子代理 | 原定范围 | 须切分后重派 |
| --- | --- | --- |
| `audit-rust` | `src-tauri/src/` 全量 30023 行（过大） | 见下方 Rust 切分 |
| `audit-rust-commands` | `src-tauri/src/commands.rs`（4983 行） | 仍过大，建议按命令域再拆 2–3 段 |
| `audit-rust-webdav` | `src-tauri/src/webdav/`（6499 行） | 拆 client/manifest 一段 + manager/path/s3/assets 一段 + 其余一段 |
| `audit-rust-ai-mcp` | `ai/`(3163) + `mcp/`(1425) + `bin/mcp_server.rs`(382) | 拆 ai 一段 + mcp 一段 |
| `audit-rust-io` | converter/recycle/recovery/main/local_history/pdf/… | 拆 2–3 段 |
| `audit-ui-rest` | `src/components/` 其余 UI（过大） | 拆多段 |
| `audit-state` | `src/stores`(4822) + `src/services`(1483) + `src/hooks`(126)（过大） | 拆 stores 一段 + services+hooks 一段 |
| `audit-state-rest` | 其余 stores（除 aiStore/appStore） | 单独派发 |
| `audit-utils` | `src/utils/` 105 文件 13695 行（过大） | 已拆出 wysiwyg/docs 两段；剩余按子目录拆 |
| `audit-utils-md` | utils Markdown 文本处理 | 直接重派即可 |

### 3.3 从未派发（须新增）

- `audit-ui-settings`：`src/components/Settings/`（3130 行）
- `audit-ui-knowledge`：`src/components/Knowledge/`(1801) + `Library/`(681) + `DocumentSwitcher/`(763)
- `audit-ui-chat`：`src/components/Chatbot/`(1727) + `AI/`(331) + `AIPalette/`(424)
- `audit-ui-webdav-export`：`src/components/WebDav/`(913) + `Export/`(601) + `ConverterDialog/`(135) + `src/i18n/`(1211) + `src/types/`(304)

### 3.4 规模切分参考（重派时直接照用）
- **前端组件行数**：Wysiwyg 4189、Editor 3814、Settings 3130、Sidebar 1876、Knowledge 1801、Chatbot 1727、MenuBar 1311、WorkflowViewer 1049、Toolbar 1045、WebDav 913。
- **Rust 文件行数 top**：commands.rs 4983、agent/mod.rs 2322、ai/client.rs 2260、webdav/client.rs 1432、agent/adapters.rs 1240、webdav/manager.rs 1190、converter.rs 1153、webdav/manifest.rs 1041、recycle.rs 1006、mcp/clients.rs 793、webdav/path.rs 782、webdav/s3.rs 718、main.rs 601、recovery.rs 615。
- **其它前端**：`src/stores/` 4822、`src/services/` 1483、`src/i18n/` 1211、`src/types/` 304、`src/hooks/` 126。

---

## 4. 已交付发现汇总（按模块）

> 说明：以下为**报告摘要级**记录，精确代码与上下文以各 `_raw-*.md` 原文为准（路径见 §7）。全部标注为审计级结论，未做运行期实测者沿用报告原文的「待验证/待实测」标记。

### 4.1 主题系统审计（**最完整，主题优化阶段直接依此执行**）
报告：`docs/reviews/2026-12-10-theme-system-audit.md`（529 行 / 32 KB）。审计范围 `src` 313 文件全量、`src/styles` 18 CSS、`tests/` 7 主题测试、`scripts/verify-theme-engine.mjs` 全文。对照基准：Morz、VS Code Dark/Light Modern、Obsidian、Material 3、Apple HIG。

**缺陷分级（§3）**：§3.1 系统主题监听分散 **C**；§3.2 高对比度零适配 + 对比度门禁过窄 **D**；§3.3 硬编码颜色治理 **C**；§3.4 CSS 选择器一致性 **C**；§3.5 设计文档四处色值互相矛盾 **D**；§3.6 verify 脚本项数虚标 **D**；§3.7 导出主题联动 **C**；§3.8 代码卫生 **D**；§3.9 主题包语义耦合 **B**。

**P0（正确性 / 用户可见）**
1. `ActivityBar` 明暗图标不同步 —— `src/components/ActivityBar/ActivityBar.tsx:39-41` 改为订阅系统主题变化。
2. 55 处 `[data-theme="dark"]` 不兼容自定义 `-dark` 主题 —— 批量改为 `[data-theme$="-dark"]` 或统一 `:is()`。
3. `assertThemeByteSize` 用字符数冒充字节数 —— `src/themes/loader.ts:65,70,75,82` 改用 `new TextEncoder().encode(s).length`。
4. `withAlpha` / `mixColors` 对非 hex 静默透传 —— 改为抛错或显式告警。

**P1（无障碍 / 契约一致性）**
5. 扩展对比度门禁 —— `scripts/verify-theme-engine.mjs:103` 从 1 组色对扩到全部文本类 token（语法色 11 + 次级文本 + 状态前景）；非 6 位 hex 从 `continue` 改为显式失败。
6. 高对比度适配 —— 至少为焦点环、选中态、边框增加 `@media (prefers-contrast: more)` 与 `@media (forced-colors: active)` 分支。
7. 统一设计文档色值 —— 以实现为准重写 `DESIGN.md:5-25`，同步 `docs/design/DESIGN_TOKENS.md:27` 与 `docs/design/THEME_SYSTEM_DESIGN.md` §4。
8. 修正 verify 项数虚标 —— `docs/design/THEME_SYSTEM_DESIGN.md` §7「10 项」改实际 6 项或补齐「明暗配对」检查；`KEY_TOKENS` 从 3 扩到全部 27 基础 token。

**P2（债务清理 / 功能增强）**
9. 机械替换同值硬编码 30 处改 `var(--token)`；野生色 `#d9534f` / `#b43d3d` / `#ef6840` 收编或删除。
10. 参照 Morz 增加「HTML 与 PDF 使用当前主题」设置项；确认导出是否应用 `theme_overrides`。
11. 删除死代码 `src/themes/schema.ts:306`。
12. `ThemeSettingsControls.tsx` 支持 rgba token alpha，或标注「由基础色派生，不可单独编辑」。
13. builtin `export.css` 补内容或从 manifest 移除 `export` 字段。
14. 评估 alias 冗余（`--info-color` / `--text-color` / `--bg-app` / `--bg-shell`）。

**主题系统架构要点**（实现级）
- 唯一事实源 `src/themes/index.ts`（`THEMES`/`THEME_MAP`/`getThemeById`/`themeModeOf`/`deriveThemeVars`/`derivedTokenKeys`/`defineTheme`/`resolveEffectiveVars`/`withAlpha`）；无障碍函数在 `src/themes/colorTokens.ts`（`accessibleSolidColor`/`accessibleTextColor`/`readableForeground`/`mixColors`）。仅 light（Clean Paper）/dark（Midnight Slate）。
- **构建期生成链**：改色板必须改 `src/themes/index.ts` 后重跑 `scripts/generate-theme-data.mjs`，它生成 `public/theme-boot.js`、`themes/builtin/{light,dark}/*.css`、`src/styles/main.css` 色块——不重跑则运行时与产物不一致。
- 现色值：light accent `#2563EB` / brand `#1D4ED8` / bg-app `#F5F7FA` / bg-document `#FFFFFF` / text-primary `#1E293B` / border `#DCE3EC`；dark accent `#60A5FA` / brand `#93C5FD` / bg-app `#111827` / bg-document `#111827` / text-primary `#E5EDF7` / border `#2C3A4F`。
- 主题优化可借鉴点（§4 Morz 对照 + 调研）：① dark 的 bg-app 与 bg-document 同为 `#111827`，缺 chrome/编辑区/浮层层级差（VS Code Dark Modern 用 `#181818`/`#1F1F1F`/`#202020` 三级）；② light chrome `#F5F7FA` 偏冷（VS Code `#F8F8F8`）、边框 `#DCE3EC` 偏蓝（VS Code `#E5E5E5`）；③ Obsidian 深色下次要文本更亮、强调色以 HSL 三元组派生 hover/active、1.13 起混色用 OKLCH；④ Material 3 用 tone-based surface 角色取代 elevation 叠色；⑤ Apple HIG 深色非简单反相。

### 4.2 Rust `agent/` 模块（12 条，`_raw-audit-rust-agent.md`）
- **[高] headless 固定 `--approval-policy never` 且可直达 `danger-full-access`** —— `src-tauri/src/agent/adapters.rs:181-194`：`let mode = if read_only { "read-only" } else if approval_mode == AllowAllSession { "danger-full-access" } else { "workspace-write" };` → `AllowAllSession` 无人工确认即全盘读写 + 任意命令执行，提示词注入无第二道闸门。建议 read-only/workspace-write 起步，全权限档要求显式一次性确认。
- **[高] 后端拉黑为进程内永久态且由非故障原因触发** —— `fn mark_bad_backend(backend: AgentBackendId)`（`src-tauri/src/agent/bridge.rs:456-462`）写入 `BAD_BACKENDS`（`OnceLock<Mutex<HashMap<..>>>`，`src-tauri/src/agent/bridge.rs:40-57`）；触发点含提示词超长（`bridge.rs:425-427`）与单次超时（`bridge.rs:443-449`），无 TTL、无清除接口，一次抖动即让该 CLI 在应用生命周期内彻底不可用。
- **[中] 模型/会话类子进程丢弃 stderr/stdin，失败无诊断** —— `src-tauri/src/agent/models.rs:39-45`（Pi）、`:150-159`（OpenCode）用 `.stderr(Stdio::null())`，与 `process.rs` 探测路径的 piped 策略不一致。
- 其余条目（原文第 53 行起，本次读取被截断）：前端字符串直入 argv 与 YAML（仅空值过滤）、附件路径未转义、`git add -A` 残留、临时目录共享、`ComSpec` 信任、JSON 坏行静默 `continue`；第 9/10/12 条标注「需实测才定论」。
- 正面结论：无 `unsafe`；生产代码 `unwrap`/`expect` 仅在 `#[cfg(test)]`；附件路径校验 `validate_context_paths`（`src-tauri/src/agent/mod.rs:258-275`，`fs::canonicalize` + `!path.is_file() || !path.starts_with(root)`）；编辑器引用上限 512 KB（`mod.rs:284-285`）；`kill_on_drop(true)` 兜底。
- **未通读区间（不得当作已验证）**：`adapters.rs:351-1240`、`models.rs:201-599`、`mod.rs:372-2322`、`git.rs` 除 `38-62`/`343-382`/`595-636` 外、`process.rs` 除 `51-94`/`274-321`/`354-376`/`524-605` 外、`types.rs` 全文。

### 4.3 `utils/wysiwyg` + 编辑器 utils（5 中 + 7 低，无高，`_raw-audit-utils-wysiwyg.md`）
- **中-1 O(n²) 解析**：`src/utils/wysiwyg/blocks.ts:108-142` 每行二次 parse、`:195-206` 每次 `parseWysiwygBlocks` 重建 `lineNumberAt` 闭包；`inlineMarkers.ts:81-115` 对每候选跑整段 `renderMarkdownSource`。
- **中-2 撤销栈字符上限对最新快照失效（已逐行核对，事实）**：`src/utils/wysiwyg/undoStack.ts:31-41` 的 `trim`，首轮 `first === stack.length` 使 `first < stack.length` 为 false → **最新一条快照永不被 `maxCharacters` 裁剪**，单条超大快照可长期驻留。
- **中-3 静默降级 + 双处硬编码**：`src/utils/wysiwyg/blockSerialize.ts:255-280` `allowMarkers` 只覆盖两条 `writeContainer` 分支，kind/DOM 不匹配时无日志无异常；`:198` `writer.write(\`\n${indent.trimEnd()}\n${continuationIndent}\`)` 与 `:203` `separator:` 同一拼接两处硬编码；`:168` `Number(list.attrs.start ?? 1)` 无有限性校验。
- **中-4 CRLF 边界四处不一致**：`blocks.ts:166-185`（`blockSource = source.slice(...).replace(/(?:\r\n|\n|\r)+$/, '')`）、`:217-223` `pairEnds` 按 `index % 2 === 1` 奇偶位取落点；`textLines.ts:46` 孤立 `\r` 留在 `TextLine.text`；`blockHtml.ts:19` `trailing === 0` 回退未归一化源码；`codeFence.ts:36-46` 首行带 `\r` 仅靠 `.trim()` 吞掉。**建议统一入口做一次换行归一化 + 原文长度映射。**
- **中-5（待验证）** `src/utils/wysiwyg/blockSourceDraft.ts:18` 草稿按位置绑定，重复块内容可能错位。
- 低-1 `listEditing.ts:31-33` 未校验 `delta > 0`；低-2 `inlineMarkers.ts:58-90` `rendersAsMarker` 后缀比较误判；低-3 `src/utils/markdownIndentGuides.ts:16/19/20-23` 无配对校验且每次整篇解析；低-4 `blockMenu.ts:48-49/55/57-58` 硬编码选区 + `indexOf('https://')` 无 -1 保护；低-5 `scrollSync.ts:101-102/112-120` 未透传 `range`（事件注册/清理配对正确）；低-6 `codeFence.ts:48-54` 清空语言语义不明；低-7 `headingFolds.ts:44-53` signature 未归一化（**O(n²) 已由单调栈修复**）。
- 存疑未证：`inlinePaste.ts` 是否经 `sanitizeRenderedHtml` 未确认（故不列 XSS）；`clipboard.ts:72`、`assistantEditor.ts` 未逐行读。
- 正面：宿主路径每次调用前重建节点（`src/components/Wysiwyg/wysiwygSession.ts:678/735/860/1635/1647`）→ 无快照过期正确性风险。

### 4.4 `state`（aiStore/appStore，12 条，本处仅存 1–4，`_raw-audit-state-ai.md`）
- **[高] AI 超时只断前端 Promise 不取消后端** —— `src/stores/aiStore.ts:77-94`（`invokeWithTimeout` 默认 `timeoutMs=60000`）与 `:187-198`（`cancelActiveChatRequest` 内 `void invoke('cancel_ai_chat', { requestId }).catch(() => undefined)` 存在但超时路径未调用）。
- **[高] 载入磁盘版本清空撤销历史 + 快照删除失败仅告警** —— `src/stores/appStore.ts:1248-1263`（`reloadExternalFile`）`documentHistory.get(conflict.tabId).clear()`，失败仅 `console.warn` → 数据不可逆丢失无提示。**本次审计风险最高处。**
- **[中] 关闭冲突提示后外部变更检测永久失效** —— `appStore.ts:1289` `dismissFileConflict: () => set({ fileConflict: null })` 不复位 `:1203` 写入的 `externalChangePending: true`，而 `:1182` 见该标记直接 return。
- **[中] 另存为后不更新 `fileVersion` 致假外部冲突** —— `appStore.ts:1520-1527`（`updateTabTitle`）无条件 `modified:false` 且不更新 `fileVersion`。
- 第 5–12 条**已丢失**（送达时被截断，原文 `~4107 tokens`），需重派 `audit-state-ai` 才能补全。
- 正面：写队列路径漂移保护 `appStore.ts:1298-1300`；`fileOpenSequence` 失效 `:1419`；`pendingVersionChecks` 引用比对清理 `:1210-1212`；`aiStore.ts:872-886` `requestSeq` 过期丢弃。

### 4.5 `components` 核心 UI（9 条全[中]，本处仅存 1–3，`_raw-audit-ui-core.md`）
- **中 1** AI 指令浮层无 Escape 关闭、且打开期间吞掉 Ctrl/Cmd+F/H —— `src/components/Wysiwyg/WysiwygChrome.tsx:247-249`；根因 Escape 仅在 slash 分支处理（`:177-179`），`:169` 对 textarea/input 提前 return；浮层定位用魔法数 `window.innerWidth - 392` / `window.innerHeight - 180`。
- **中 2** MenuBar 自建第三份 MarkdownIt 实例，与 `src/utils/markdownPipeline.ts:28-36`、`src/utils/markdownIndentGuides.ts:4` 配置漂移 —— `src/components/MenuBar/MenuBar.tsx:109-123`；任务列表/脚注渲染不一致，建议抽共享工厂（两处 sink 已 sanitize，非安全问题）。
- **中 3** `WysiwygChrome` 键盘 effect 依赖高频状态，每次重绑 5 个监听 —— `WysiwygChrome.tsx:240`（性能类，未实测）。
- 第 4–9 条**已丢失**（送达时被截断，原文 `~3137 tokens`），需重派 `audit-ui-core` 才能补全。
- 存疑：KaTeX 预览 mXSS（未实测，不列缺陷）；Sidebar 21 处 catch 可见性；Preview 主题切换只对含 Mermaid 文档重渲染（`Preview.tsx:75-89`）。正面：5 处 HTML sink 全部收敛 `sanitizeRenderedHtml`（`markdownPipeline.ts:456-458`）。

---

## 5. 建议的下一步执行计划

**第 1 步（补审计，仍是只读）**：按 §3.2 / §3.3 切分重派，单代理 ≤30 文件 / 6000 行，并发 ≤8。优先补齐：`commands.rs`、`webdav/`、`ai/`+`mcp/`（Rust 三大块）+ Settings / Knowledge / Chatbot / WebDav+Export（前端四大块）+ 重跑 `audit-state-ai`（补 5–12）、`audit-ui-core`（补 4–9）、`audit-state-rest`、`audit-utils-md`。**工具陷阱**：`ops_grep` 对 `src` 加 `glob: ["**/*.{ts,tsx,css}"]` 会返回 0 命中（文件全被 pattern 跳过），**必须省略 `glob`**。

**第 2 步（修复，需用户确认后进入）**：先修 P0（主题 4 条 + 各模块 [高]），再 P1。每个修复：最小改动 → `npm run lint` + `npx tsc -b` + `npm test` 回归 → 原子独立提交 → Diff 复核。安全相关修复须补对抗性测试（见 §2.3 security_test_coverage）。

**第 3 步（主题优化）**：依 §4.1 P0/P1/P2 执行；改色板必须改 `src/themes/index.ts` 后重跑 `scripts/generate-theme-data.mjs`；参照 VS Code Dark/Light Modern、Obsidian、Material 3、Apple HIG 的层级与对比度做法，**但先核查许可证、不复制代码**。

**每阶段收尾**：书面报告 + 测试结果 + 基线告警检查 + 未决风险 + 停止门；本机无法运行项标 `NOT RUN`。

---

## 6. 验证状态（截至交接）

- 已完成：审计只读操作；仓库 `git status` 仅 1 个未跟踪报告文件。
- **NOT RUN（交接时）**：所有单元/集成测试、`tsc`、`lint`、构建、`cargo fmt/clippy/test` 在**本轮会话均未重新执行**（基线数据见 §2.2，是本次审计开始前的历史值，非交接时实测）。
- 所有标注「待验证 / 待实测」的条目均为基于代码结构的静态推断，**未经运行期确认**（尤其：中-4 CRLF 场景、中-5 重复块、低-1/2/3/6/7；state 层超时写回、快照删除失败；交互与性能类全部）。
- Rust 侧未运行任何 cargo 检查，`cargo test --locked` / `cargo clippy` 验收门**尚未满足**。

---

## 7. 原始材料索引（**写续篇或恢复细节时直接读这些文件，勿重新 decompress**）

项目内（未跟踪，勿误提交）：
- `D:\Projects\Zeditor\docs\reviews\2026-12-10-theme-system-audit.md` —— 主题审计完整报告（529 行 / 32 KB）。

项目外（`C:\Users\zhcx\.dsh\profiles\desktop\docs\reviews\`）：
- `_raw-audit-rust-agent.md`（6332 B）—— Rust agent 模块 12 条完整原文。
- `_raw-audit-utils-wysiwyg.md`（10937 B）—— utils/wysiwyg 5 中 + 7 低完整原文。
- `_raw-audit-state-ai.md` —— state/ai 审计（仅第 1–4 条，5–12 已丢失）。
- `_raw-audit-ui-core.md` —— UI core 审计（仅第 1–3 条，4–9 已丢失）。
- `_raw-context-b21.md` / `_raw-b21-full.txt`（7526 B）—— 审计基线、主题参考调研（VS Code/Obsidian/Material3/HIG 色值）、Rust/前端规模切分清单。
- `_raw-b15-full.txt` / `_raw-b15-tier1.txt`（1876 B）—— 历史 compress 记录，**内容无用**，勿据此恢复。

已丢失、需重派恢复：`audit-ui-core` 第 4–9 条、`audit-state-ai` 第 5–12 条（送达时被上下文截断）。全部失败子代理（§3.2）无任何报告留存。

---

## 8. 风险与注意事项

1. **覆盖率低**：Rust 仅 `agent/` 一块审过（且 6292 行里约半数未通读）；前端仅核心 UI 与 utils/wysiwyg 审过。**大量模块（commands.rs、webdav、ai/mcp、Settings、Knowledge、Chatbot、WebDav/Export、services、其余 stores）完全未审**。不要把本 handoff 的发现当成「全仓结论」。
2. **两份报告被截断**（`audit-ui-core`、`audit-state-ai`），原消息 ref 已跨模型代失效，只剩本文件留存的可见部分。
3. **审计全程只读、零代码改动**：修复阶段从零开始，不存在「改了一半」的半成品。
4. 主题优化涉及构建期生成链，漏跑 `generate-theme-data.mjs` 会导致运行时与产物不一致——这是最容易踩的坑。
5. 所有「待验证/待实测」结论在修复前应先在可写环境实测确认，避免按错误推断改代码。
