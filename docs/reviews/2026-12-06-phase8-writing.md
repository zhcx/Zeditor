# 阶段 8 报告 · 写作体验（专注 / 打字机 / 阅读进度 / 大纲）

> Zeditor 对标 Morz 升级 · P0/P1 路线 · 阶段 8
> 日期：2026-12-06 · 分支 `fix/code-file-highlighting` · 基线 HEAD `10a04d9`（v0.7.2）
> 范围口径：`docs/implementation/IMPLEMENTATION_ROADMAP.md` 阶段 8「写作体验」

---

## 0. 范围与口径

阶段 8 目标（roadmap:146-148）：**专注写作模式扩展 + 打字机模式 + 阅读进度 + 大纲 scrollspy + 搜索 + 层级折叠**。

约束遵守：保留现有 Monaco / WYSIWYG / 五模式工作区（split/source/wysiwyg/immersive/zen）；打字机基于 Monaco 自身滚动 API（`getTopForLineNumber`/`setScrollTop`），不引入新编辑器内核；阅读进度仅读取沉浸阅读既有滚动容器（`immersivePreviewScrollElement`）；大纲复用既有 `parseMarkdownHeadings` 与 `[data-source-line]` 锚点；全部新样式走 `--ui-*` / 主题 token；P2 未触碰。

用户授权（m02675/m02676）：阶段完成后综合判断可继续即进入下一阶段，疑问时选建议方案。

---

## 1. 完成内容

### 1.1 大纲 scrollspy（当前章节高亮）
- **沉浸大纲**（`ImmersiveOutline.tsx`）：
  - zen（写作）模式：订阅 `editorView.onSelectionChange`，光标行 → `resolveActiveHeading(headings, line)` 得当前章节。
  - immersive（阅读）模式：订阅 `previewScrollElement` 滚动（rAF 节流），取视口顶部第一个 `[data-source-line]` 锚点行 → `resolveActiveHeading`。
  - 当前章节行 `.is-active` 高亮（替代原「仅记录最近点击」）。
- **标准大纲**（`OutlinePanel.tsx`）：订阅 `editorView.onSelectionChange` 光标行 → `resolveActiveHeading`；新增 `.is-active` 高亮（原标准大纲无高亮）。

### 1.2 大纲搜索
- 两处大纲顶部新增搜索输入（`.immersive-outline-search` / `.outline-search`），按标题文本（小写 `includes`）实时过滤；搜索词为空时显示全部。

### 1.3 大纲层级折叠
- `findCollapsibleHeadingLines` 计算「拥有子标题」的标题集合（下一标题层级更深者为可折叠父级）。
- 可折叠标题前渲染折叠箭头（▸ 折叠 / ▾ 展开），折叠后 `filterCollapsedHeadings` 隐藏其子树（层级更深的标题），被折叠标题自身保持可见。
- 折叠状态组件内 `collapsedLines: Set<number>` 管理。

### 1.4 打字机模式
- 设置项 `settings.editor.typewriter`（默认关），设置中心「写作体验」组开关。
- `Editor.tsx` 新增 effect：开启时订阅 `editor.onDidChangeCursorPosition`，将当前行垂直居中（`getTopForLineNumber(line) - height/2`，clamp 到滚动范围，`Math.abs(diff) > 1` 才 `setScrollTop(Smooth)`）。
- 依赖 `[settings.editor.typewriter, editorReady]`，编辑器就绪后自动挂载；切换设置即时生效/卸载。滚轮滚动不移动光标故不干预；与大纲 `revealOffset` 居中共存无冲突。

### 1.5 阅读进度
- 设置项 `settings.editor.reading_progress`（默认关），设置中心「写作体验」组开关。
- 新组件 `ReadingProgress.tsx`：沉浸**阅读**模式（`mode === 'immersive'`）下于文档区顶部渲染 2px 进度条，跟踪 `immersivePreviewScrollElement` 滚动百分比（rAF 节流 + `aria-valuenow`）。
- 命令式 ref 更新（无 setState，避免每帧重渲染与 `react-hooks/set-state-in-effect`）。

### 1.6 设置与持久化
- `appStore.ts`：`editor.typewriter?` / `editor.reading_progress?` 类型字段 + 默认值 `false`（经 `saveSettings` 持久化到 Rust `settings.json`，沿用既有设置双写机制）。
- `SettingsPanel.tsx`：编辑器 tab「写作体验」分组新增两个 `SettingToggle`（打字机模式 / 阅读进度），走 `applyEditorDisplay` 即时保存。

---

## 2. 修改 / 新增文件

| 文件 | 变更 | 说明 |
|---|---|---|
| `src/utils/markdownOutline.ts` | M | 新增 `resolveActiveHeading` / `findCollapsibleHeadingLines` / `filterCollapsedHeadings` 三纯函数 |
| `src/components/Immersive/ImmersiveOutline.tsx` | M | scrollspy + 搜索 + 层级折叠 |
| `src/components/Outline/OutlinePanel.tsx` | M | scrollspy + 搜索 + 层级折叠 + `.is-active` |
| `src/components/Editor/Editor.tsx` | M | 打字机 effect |
| `src/components/Immersive/ReadingProgress.tsx` | 新增 | 阅读进度组件（命令式 ref） |
| `src/components/Immersive/reading-progress.css` | 新增 | 进度条样式（主题 token） |
| `src/App.tsx` | M | 导入 + 渲染 `ReadingProgress`（沉浸阅读） |
| `src/stores/appStore.ts` | M | `typewriter` / `reading_progress` 设置字段 + 默认值 |
| `src/components/Settings/SettingsPanel.tsx` | M | 「写作体验」设置分组 |
| `src/styles/workbench.css` | M | `.immersive-outline-row/-search/-fold` + item flex |
| `src/styles/main.css` | M | `.outline-row/-search/-fold` + `.is-active` + item flex |
| `tests/markdownOutline.test.ts` | M | 新增 3 工具单元测试 |

---

## 3. 关键设计与调用链

- **scrollspy 数据流**：光标/滚动 → 行号 → `resolveActiveHeading(headings, line)`（取最后一个 `line <= 当前行` 的标题）→ `activeLine` state → 对应大纲行 `.is-active`。复用既有 `parseMarkdownHeadings`（ATX + Setext，跳代码块）与 Preview 的 `[data-source-line]` 锚点（`preview_source_lines` 渲染规则）。
- **层级折叠**：`findCollapsibleHeadingLines`（`headings[i+1].level > headings[i].level` ⇒ i 可折叠）→ 折叠箭头切换 `collapsedLines` → `filterCollapsedHeadings` 渲染时隐藏子树。
- **打字机**：Monaco `onDidChangeCursorPosition` → 当前行顶 `getTopForLineNumber` → 目标 `scrollTop = 行顶 - 视口高/2`（clamp）→ 差值 > 1px 才 `setScrollTop(Smooth)`。仅编辑器可见模式（source/zen/split）生效；WYSIWYG 模式无 Monaco 故不适用（符合「打字机为源码/专注写作体验」定位）。
- **阅读进度**：`ReadingProgress` 读 `immersivePreviewScrollElement` 的 `scrollTop/(scrollHeight-clientHeight)`，命令式写 `barRef.style.width` + `aria-valuenow`，rAF 节流。

---

## 4. 测试与验收

| 项 | 命令 | 结果 |
|---|---|---|
| 前端单元测试 | `npm test` | ✅ **1151 / 1151 pass**（基线 1148 + 新增 3） |
| Lint | `npm run lint` | ✅ exit 0（修复 1 处 `react-hooks/set-state-in-effect`） |
| 构建 | `npm run build` | ✅ 1.90s（`tsc -b` + `vite build`，dist 正常） |
| 类型检查 | `npx tsc -b` | ✅ TSC_OK |
| Rust | — | 阶段 8 无 Rust 改动（沿用阶段 7 基线 cargo 297/0） |

新增单元测试（`tests/markdownOutline.test.ts`）：
- `resolveActiveHeading`：空标题 null / 首标题前 null / 命中当前标题 / 命中上级标题 / 越过下一标题 / 文末 / 边界相等。
- `findCollapsibleHeadingLines`：父级集合 / 单标题空 / 空数组。
- `filterCollapsedHeadings`：空集返原数组 / 折叠 level1 隐整子树 / 折叠 level2 仅隐 level3 / 多折叠叠加。

---

## 5. 剩余风险（透明标注）

1. **运行时真机冒烟 NOT RUN**：scrollspy 高亮跟随、打字机居中手感、阅读进度条、大纲搜索/折叠交互未在运行应用中手工演练（本环境无 headless GUI）；逻辑层由单元测试与类型检查覆盖，视觉/交互需用户在 Windows 实机 `npm run tauri dev` 验收。
2. **macOS / Linux NOT RUN**：未在对应平台验证布局与滚动行为。
3. **打字机居中手感**：`Smooth` 滚动 + 1px 阈值已避免抖动，但不同文档长度/字号下的居中观感建议实机微调（阈值/缓动可调）。
4. **阅读进度仅沉浸阅读**：zen（写作）模式未显示进度条（写作场景进度意义弱）；如需可在 zen 复用编辑器滚动容器扩展。
5. **大纲组件行数**：`ImmersiveOutline.tsx` / `OutlinePanel.tsx` 重写后行数接近知识 UI ≤200 行守护约定上限（该守护针对 Knowledge 目录组件，大纲不在其列，但已保持精简）。

---

## 6. Git 状态

- 分支 `fix/code-file-highlighting`，HEAD `10a04d9`（v0.7.2），**阶段 0–8 全部未提交**。
- 累计 37 个已跟踪文件变更（+2330 / -149），另含未跟踪新增（各阶段报告、脚本、主题/图片/知识/写作新组件）。
- 阶段 8 净变更：修改 10 文件 + 新增 2 文件（`ReadingProgress.tsx` / `reading-progress.css`）。
- LF/CRLF git 提示为 Windows 换行符告警，无害。

---

## 7. 停止门禁与下一步

1. **阶段 8 目标达成**：是（大纲 scrollspy / 搜索 / 层级折叠 / 打字机 / 阅读进度 / 设置持久化全部完成，前端质量门全绿）。
2. **未解决风险**：运行时真机冒烟 NOT RUN、macOS/Linux NOT RUN（见 §5）；均为环境限制，非代码缺陷。
3. **下一步**：按用户自主授权（m02675/m02676），综合判断可继续 → 进入**阶段 9 · 专业导出**（PDF 书签 / TOC 页码先评估可行性、DOCX 增强不换库，roadmap:150-152）。

> 本报告遵循 phase-gate 工作流：显式测试结果、基线告警核对、未解决风险标注；阶段边界依用户授权自主推进。