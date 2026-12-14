# verify-features — Frontend 功能组 [高] 优先级复核

- 复核日期：2026-12-14
- 复核范围：`docs/reviews/audit-2026-12-14/fe-settings-export.md`（第 1–5 条）、`fe-chatbot-ai-i18n.md`（第 1–6 条）、`fe-knowledge-workflow.md`（第 1–6 条）的全部 `[高]` 项，共 17 条
- 复核基线：当前工作区源码，HEAD `ae90666`（含未提交改动）；行号为当前工作区行号
- 方法：只读读报告、按符号名 grep 当前源码、读上下文并用 `git diff` 对照基线；未改源码，未运行 build/test/npm/cargo
- 状态口径：**FIXED**＝已修复；**PARTIAL**＝部分修复；**OPEN**＝未见修复

## 总表

| 编号 | 报告·条 | 摘要 | 当前定位 | 状态 |
|---|---|---|---|---:|
| A1 | fe-settings-export #1 | SettingsPanel 数字输入未校验 / 4 项 EditorSettings 缺失 | `SettingsPanel.tsx:871-884,977-988,1370-1382,1721-1734,1750-1763,2134-2138,2188-2192,2014-2048`；`commands.rs:367-378,519-522` | **PARTIAL** |
| A2 | fe-settings-export #2 | 语言切换持久化草稿 / 异步回调陈旧闭包 | `SettingsPanel.tsx:675-687,1606-1611,1687-1702` | FIXED |
| A3 | fe-settings-export #3 | exportTemplates template.font 未转义 CSS/XSS | `exportTemplates.ts:52-53,85` | FIXED |
| A4 | fe-settings-export #4 | ImageExportDialog viewBox / 非法文件名 / 异常卡死 | `ImageExportDialog.tsx:114-115,123-147,151-168` | FIXED |
| A5 | fe-settings-export #5 | ConverterDialog Escape 传播 / 链式 onClose | `ConverterDialog.tsx:35-46,96,119,128`；`useModalFocus.ts:30,51` | FIXED |
| B1 | fe-chatbot-ai-i18n #1 | translateUiText 缺 Object.hasOwn 防护 | `src/i18n/index.ts:1105-1116` | FIXED |
| B2 | fe-chatbot-ai-i18n #2 | UiLanguageBridge 全树改写编辑器用户正文 | `src/i18n/UiLanguageBridge.tsx:16-33,35,49` | FIXED |
| B3 | fe-chatbot-ai-i18n #3 | UiLanguageBridge flush 缺 disposed | `src/i18n/UiLanguageBridge.tsx:83-118` | FIXED |
| B4 | fe-chatbot-ai-i18n #4 | AgentPanel isImplicitBackend 覆盖 model/reasoningEffort | `AgentPanel.tsx:100-106,175-191,265-267` | FIXED |
| B5 | fe-chatbot-ai-i18n #5 | Agent 运行中未禁用后端/会话选择器 | `AgentPanel.tsx:158,166,342,357,360,193-203`；`ChatSelectMenu.tsx:59,72-89` | **PARTIAL** |
| B6 | fe-chatbot-ai-i18n #6 | AgentMarkdown 流式节流误为防抖 | `AgentPanel.tsx:599-624` | FIXED |
| C1 | fe-knowledge-workflow #1 | useKnowledgeActions 重命名未同步 currentFile / Windows 路径 | `useKnowledgeActions.ts:24-34,54-61,95-96` | FIXED |
| C2 | fe-knowledge-workflow #2 | TasksView 路径比较 / 未保存保护 / 标签同步 | `TasksView.tsx:30-37,42-56` | FIXED |
| C3 | fe-knowledge-workflow #3 | DocumentSwitcher 批量替换未同步标签、计数低估 | `DocumentSwitcher.tsx:448-465,478-486` | FIXED |
| C4 | fe-knowledge-workflow #4 | PropertiesView 失焦篡改类型、数组按空白撕裂 | `PropertiesView.tsx:21-24,46-74,78-84` | FIXED |
| C5 | fe-knowledge-workflow #5 | WorkflowViewer patches 跨文档未重置 | `Preview.tsx:308`；`WorkflowViewer.tsx:76,107-122` | FIXED |
| C6 | fe-knowledge-workflow #6 | DatabaseView 误传原始 onOpenDocument | `DatabaseView.tsx:22,82` | FIXED |

**合计：FIXED 15 条 / PARTIAL 2 条（A1、B5） / OPEN 0 条。**

## 逐条核验

### A1 — PARTIAL — SettingsPanel 数字输入未校验 + EditorSettings 缺 4 项

原问题：`SettingsPanel.tsx` 数字设置输入未校验产生 NaN/负值导致 `save_settings` 整包失败；`auto_number_headings`、`link_preview`、`typewriter`、`reading_progress` 4 项编辑器开关在 Rust `EditorSettings` 缺失导致重启丢失。

已修部分：当前 9 个 `type="number"` 输入里，7 个已补 `Number.isFinite` 与范围钳制，例如 `SettingsPanel.tsx:877-879` 的 `const parsed = parseFloat(e.target.value); if (!Number.isFinite(parsed)) return; const clamped = Math.min(3.0, Math.max(1.0, parsed));`；`977-988`（auto_save_interval，`!Number.isFinite(parsed) || parsed < 1000` 返回）、`1370-1382`（pdf_margin 0–50）、`1721-1734`（temperature 0–1）、`1750-1763`（suggest_delay 500–10000）、`2134-2138`（tavily max 1–20）、`2188-2192`（searxng max 1–20）。Rust `src-tauri/src/commands.rs:367-378` 已有 `#[serde(default)] pub auto_number_headings: bool`、`#[serde(default = "default_true")] pub link_preview: bool`、`#[serde(default)] pub typewriter: bool`、`#[serde(default)] pub reading_progress: bool`，`519-522` 的 `Settings::default()` 给出 false/true/false/false。

**缺口**：`SettingsPanel.tsx:2014-2023` 的 `history_retention_days: parseInt(e.target.value) || 30` 与 `2040-2049` 的 `refresh_interval_seconds: parseInt(e.target.value) || 5` 仍未做 `Number.isFinite` 或范围校验（`min/max` 属性只是提示）。这两项对应 `commands.rs:159-165` 的 `pub history_retention_days: u32` / `pub refresh_interval_seconds: u32`，输入 -1 等负值会 JSON 反序列化失败，仍可使整包 `save_settings` 失败。→ **PARTIAL**（4 项编辑器开关部分已修）。

### A2 — FIXED — 语言切换持久化草稿 / 异步回调陈旧闭包

`SettingsPanel.tsx:675-687` 的 language `onChange` 现在先 `setLocalSettings(prev => ... language)`，再 `const current = useAppStore.getState().settings; void saveSettings({ ...current, appearance: { ...current.appearance, language: normalized } })`，不再把整个未保存的 `localSettings` 草稿落盘（注释 `:681` 明确“只将语言偏好局部持久化”）。`1606-1611` 的 `read_ai_env_key` 与 `1687-1702` 的 `fetchModelsFromApi` 都用 `const requestedProvider = localSettings.ai.provider` 捕获，回调里先判 `prev.ai.provider !== requestedProvider ? prev : ...` 再更新。→ **FIXED**，无缺口。

### A3 — FIXED — exportTemplates `template.font` CSS/HTML 注入

`exportTemplates.ts:53` 新增 `const safeFontFamily = (value: string) => value.replace(/[<>{};\\\r\n]/g, '').trim() || 'sans-serif';`；`:85` 的 `<style>` 模板改为 `font-family:${safeFontFamily(template.font)}`（原来直接 `${template.font}`）。`<` `>` `;` `{` `}` 等能闭合 `<style>` / 注入声明的字符已去除，空值回退 sans-serif。→ **FIXED**，无缺口。

### A4 — FIXED — ImageExportDialog viewBox / 非法文件名 / 异常卡死

`:114` 的 SVG 已带 `viewBox="0 0 ${width} ${height}"`（同时保留 width/height，长宽比不再错位）。`:115` `const safeRatioName = current.label.replace(/\s*:\s*/g, 'x').replace(/[\\/:*?"<>|\s]+/g, '');`，`:135` 文件名用 `zeditor-${safeRatioName || current.id}.png`（`1 : 1` → `1x1`）。`:123-127` 的 `if (!context) { setError(...); setExporting(false); return; }`、`:129-134` 的 `toBlob` 空值分支、`:139-142` 的 drawImage try/catch、`:144-147` 的 image.onerror 都设置错误并 `setExporting(false)`；另有 `exporting` 期间遮罩/关闭为 disabled（`:151-168`）。→ **FIXED**，无缺口。

### A5 — FIXED — ConverterDialog Escape 传播 / 链式 onClose

`ConverterDialog.tsx:35-46` 的 Esc 监听挂在 `document` 的 capture 阶段：`document.addEventListener('keydown', handleKeyDown, true)`，handler 内 `event.preventDefault(); event.stopPropagation(); onClose(); action.onCancel?.();`。这早于 `useModalFocus.ts:51` 的 `document.addEventListener('keydown', handleKeyDown)`（bubble）；`useModalFocus.ts:30` 还有 `if (event.defaultPrevented) return;`。三处关闭按钮已统一改为先 `onClose()` 再回调：`:96` 和 `:119` 的 `onClick={() => { onClose(); action.onCancel?.(); }}`、`:128` 的 `onConfirm` 同型（原来先调 `onCancel/onConfirm` 后无条件 `onClose()` 覆盖链式弹窗）。→ **FIXED**，无缺口。

### B1 — FIXED — translateUiText 原形链污染

`src/i18n/index.ts:1105-1107` 新增 `function ownGet<T>(record: Record<string, T>, key: string): T | undefined { return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined; }`；`1109-1116` 的 `translateUiText` 用 `ownGet(entries, value)`、`ownGet(englishEntries, value)`、`ownGet(japaneseEntries, value)`、`ownGet(koreanEntries, value)` 取代所有 `record[value]` 直查，并在 ja/ko 回退链补上 `direct?.en`。查询 `toString` / `constructor` / `valueOf` 等原型键现在得到 `undefined` → 原文本。→ **FIXED**。

### B2 — FIXED — UiLanguageBridge 全树改写用户正文

`UiLanguageBridge.tsx:16-17` 新增 `SKIPPED_TAGS = new Set(['SCRIPT','STYLE','TEXTAREA','PRE','CODE','SVG','MATH','NOSCRIPT'])` 与 `SKIPPED_SELECTOR = '[contenteditable="true"], [contenteditable=""], [data-i18n-ignore], .monaco-editor, .cm-editor, .wysiwyg-editor, .markdown-preview, .preview-document, .chatbot-messages, .agent-timeline, .agent-markdown'`；`:19-32` 的 `isSkippedElement` / `isInsideSkippedSubtree` 做祖先链判断，`:35` localizeTree 先 `if (isInsideSkippedSubtree(root)) return;`，`:49` visit 遇 `isSkippedElement(node)` 返回。编辑器、预览、聊天正文不再被改写。→ **FIXED**。

### B3 — FIXED — UiLanguageBridge flush 缺 disposed

`UiLanguageBridge.tsx:83` 新增 `let disposed = false`；`:85` observe 开头 `if (disposed) return;`；`:90-93` flush 开头 `if (disposed) { pendingRoots.clear(); return; }`；`:100` schedule 中 `if (disposed) return;`；`:114-118` cleanup 置 `disposed = true; pendingRoots.clear(); observer.disconnect();`。→ **FIXED**。

### B4 — FIXED — AgentPanel isImplicitBackend 覆盖 model / reasoningEffort

`AgentPanel.tsx:100-106` 仍保留 `const isImplicitBackend = effectiveBackend !== backend;` 的生效值派生，但新增选择处理器 `selectModel`（`:175-182`）：`if (isImplicitBackend) { setBackend(effectiveBackend); setProfile(backendConfig.profile); setReasoningEffort(backendConfig.reasoning_effort); } setModel(nextModel);`；`selectReasoningEffort`（`:184-191`）对称 `setModel(backendConfig.model)`；下拉 `onChange` 已改 `selectModel` / `selectReasoningEffort`，`:265-267` 的 modelOptions 条件也改用 `effectiveModel`。选择模型/推理强度时先把隐式后端显式化，不再被覆盖。→ **FIXED**。

### B5 — PARTIAL — Agent 运行中未禁用后端/会话选择器

已修部分：`AgentPanel.tsx:342` 后端选择器 `disabled={loading || availableBackends.length === 0}`、`:357` 会话选择器 `disabled={loading}`、`:360` 新会话按钮 `disabled={loading}`；`beginNewSession`（`:158`）和 `changeBackend`（`:166`）起点都加了 `if (loading) return;`。
**缺口**：`:193-203` 的 `resumeSession` 仍无 `loading` 守卫；`ChatSelectMenu.tsx:59` 只给触发按钮 `disabled={disabled}`，选项按钮 `:72-89` 无 `disabled`，`open` 也不会在 disabled 变 true 时清零（`:68` 仍按 `open` 渲染）。若在 `loading` 变成 true 前已打开会话下拉（键盘路径可绕开 pointerdown 关闭），仍可点选项走到 `resumeSession → selectSession`，在途回合不被取消也不被拦截。→ **PARTIAL**。

### B6 — FIXED — AgentMarkdown 流式节流误写防抖

`AgentPanel.tsx:599-624` 改为 trailing throttle：`:605-606` 新增 `latestRef` / `timerRef`；`:608-614` `latestRef.current = content; if (timerRef.current !== null) return; timerRef.current = window.setTimeout(() => { timerRef.current = null; setRendered(latestRef.current); }, STREAM_RENDER_INTERVAL_MS);`，`:615-620` 卸载时清 timer。原实现每次 content 变化都 `clearTimeout` 重置计时（防抖）导致高频流式永不刷新，现每 80ms 最多渲染一帧并最终收敛。→ **FIXED**。

### C1 — FIXED — useKnowledgeActions 重命名 / Windows 路径

`useKnowledgeActions.ts:24-34` 新增 `sameNormalizedPath`（反斜杠转 `/`，Windows 盘符路径大小写不敏感）；`:54-61` 在 `rename_fs_item` 成功后、`update_wiki_references` 之前就 `knowledgeIndexService.rename(node.path, newPath)` 并 setState 更新 `currentFile`（`sameNormalizedPath(state.currentFile, node.path) ? newPath : state.currentFile`）与 `tabs` 的 `path/title`；`:95-96` 删除时用 `sameNormalizedPath(candidate.path, node.path)` 找标签并 `closeTab`。→ **FIXED**。

### C2 — FIXED — TasksView 路径比较 / 未保存保护 / 标签同步

`TasksView.tsx:30-36` 新增 `samePath`（同样归一化 `\\`→`/`，Windows 盘符忽略大小写）；`:42` 先 `useAppStore.getState().editorView?.flushPendingEdits?.()`；`:43-44` 用 `samePath(tab.path, task.path)` 找打开标签并检查 `openTab?.modified` 抛错；`:48-56` 的 `useAppStore.setState` 对所有匹配标签写 `content: result.content, modified: false, fileVersion: result.fileVersion ?? tab.fileVersion`，活动文档同时写 `content`。→ **FIXED**。旁注：`:55` 的返回对象带一个 `isModified: false` 字段，`AppState`（`appStore.ts:358` 起）无此字段，未运行 tsc 验证是否为类型报错，不影响本项判定。

### C3 — FIXED — DocumentSwitcher 批量替换标签同步 / 计数

`DocumentSwitcher.tsx:448-465` 在 applyReplace 后用 `normalizePath`（`\\`→`/` + lowercase）与 `response.diffs` 的 path 集合匹配已打开 tabs：有 `modified` 或无 `encoding` 的进 `conflicted` 提示，其余 `await state.reopenTabWithEncoding(tab.id, tab.encoding)` 从磁盘重载，失败也列 conflicted，然后 `await runWorkspaceSearch()`。`:478-486` 的确认数优先用 `diffState` 的 `activeDiffs.reduce((sum,d)=>sum+d.replacements,0)`（受 fingerprint 校验），未预览时退回 `matches.length` 且在 truncated 时提示可能低估。→ **FIXED**。

### C4 — FIXED — PropertiesView 失焦篡改类型 / 数组撕裂

`PropertiesView.tsx:21-24` `parseValue` 的分隔正则改 `/[,，]+/`（不再 `.split(/[,，\s]+/)` 撕裂含空格数组项）；`:79-83` 的 `commit` 先 `if (raw === valueFor(key)) { setError(null); return; }`，再按 `Array.isArray(parsed.data[key])` 走数组分支并有 `JSON.stringify(parsed.data[key]) === JSON.stringify(value)` 早退，因此未改动的 boolean/number/object 不再被强转字符串；`:46-74` `applyPatch` 返回 `boolean` 并在失败路径 `return false`、`:103-106` 成功才清空输入。→ **FIXED**。

### C5 — FIXED — WorkflowViewer patches 跨文档未重置

`Preview.tsx:308` 的 `<WorkflowViewer key={activeTabId ?? currentFile ?? 'workflow'}` 已加文档 `key`，切换文档时强制 remount，`WorkflowViewer.tsx:76` 的 `const [patches, setPatches] = useState<WorkflowPatch[]>([])` 随之重建，不再把前一文档的未提交补丁带到新文档。→ **FIXED**。

### C6 — FIXED — DatabaseView 误传原始 onOpenDocument

`DatabaseView.tsx:22` 已改为 `const { openDocument, error } = useKnowledgeDocumentOpener(onOpenDocument);`，`:82` 的 `<DatabaseQueryResults outcome={queryOutcome} onOpenDocument={openDocument} />` 传的是包装后的 `openDocument`。→ **FIXED**。

## 本组 OPEN/PARTIAL 汇总

17 条中：**FIXED 15 条 / PARTIAL 2 条 / OPEN 0 条**（待确认 0）。

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| A1 | PARTIAL | `SettingsPanel.tsx:2014-2023` 的 `history_retention_days` 与 `2040-2049` 的 `refresh_interval_seconds` 仍用 `parseInt(e.target.value) || 30/5`，无 `Number.isFinite` 或范围钳制（对应 `commands.rs:159-165` 的 `u32` 字段）；负值/越界仍能否决整包 `save_settings`。其余 7 个 number 输入与 Rust 4 个 EditorSettings 字段已修。 |
| B5 | PARTIAL | 主路径已 `loading` 禁用后端/会话选择器并给 beginNewSession/changeBackend 加 guard；但 `AgentPanel.tsx:193-203` `resumeSession` 无 `loading` 守卫，且 `ChatSelectMenu.tsx:72-89` 的选项按钮无 `disabled`、`open` 不在 disabled 时清零（`:59` 只禁 trigger）→ 若加载前已展开菜单仍可触发 `selectSession`，在途回合不被取消。 |
