# Zeditor 编辑器与写作体验设计（Editor / UX）

> 实现以 `docs/reviews/2026-12-06-phase3-table-formula.md`、`phase4-export.md`、`phase8-writing.md` 为准；本文是设计契约汇总。

## 1. 编辑器内核与模式

**保留 Monaco 与 WYSIWYG 双内核**，不整体替换。五种工作模式（`workspaceMode.ts`）：

| 模式 | 持久化 | 说明 |
| --- | --- | --- |
| `split` | 是 | 源码 + 预览分栏（默认） |
| `source` | 否（临时） | 纯源码 |
| `wysiwyg` | 是 | 所见即所得（块编辑） |
| `immersive` | 否（临时） | 沉浸阅读（kind=reading） |
| `zen` | 否（临时） | 专注写作（kind=writing） |

`getImmersiveWorkspacePolicy(mode, chatbotVisible)`（`immersiveWorkspace.ts`）→ `{active, kind: 'reading'|'writing'|null, showEditorToolbar, showOutline, showChatbox, hideWorkbenchChrome}`；zen→writing（显示编辑器工具栏）、immersive→reading。Esc 退出沉浸（对话框/输入法守卫），回退 `settings.editor.mode ?? 'split'`。

## 2. 三模式内容一致性

源码为唯一真相（single source of truth）。WYSIWYG 输入流：`beginInput → markComposing（IME 暂停写回）→ handleInput → renderInlineMarker → scheduleWriteBack（250ms 防抖）→ writeBackBlock → commit`。外部源码变更经 `syncExternalSource`（先 flush 再重切块，`contentRevision++`）；磁盘重载 `resetSource`（清 undo）。序列化保留 Frontmatter/WikiLink/任务列表/公式注释。大文档（`largeDocument.ts` 阈值 `{bytes:512KB, blocks:1200, tableCells:2000}`）强制 source 模式 + 渐进渲染（`renderBudget.ts`）。

## 3. 表格引擎（阶段 3）

- **公式引擎** `src/utils/tableFormula.ts`（纯函数，禁 `eval`/`Function`）：tokenizer → 依赖图（`buildDependencyGraph`/`buildReverseGraph`）→ 求值。支持 `SUM/AVERAGE/MIN/MAX/COUNT` + 四则运算 + 单元格引用 + 递归公式引用。循环引用检测（DFS 三色 `detectCycles`）、无效引用检测、增量重算（`recalculateAfterChange`）。
- **数据不破坏原始 Markdown**：公式以注释形式内嵌（`encodeFormulaCell` → `value <!--zeditor-formula:=SUM(A1:A10)-->`），`recalculateTable` 复制 grid 不变更输入（方案 A：源码保留公式 + 显示计算值）。
- **编辑补强** `markdownTable.ts` `TableAction` 扩展 `sort`/`move`/`fill`（填充柄序列）+ TSV/HTML/网页表格粘贴 + 宽表预览。
- **导出**：Markdown/HTML/TSV/PNG（`tableExport.ts`）。

## 4. 写作体验（阶段 8）

- **打字机模式** `settings.editor.typewriter`（默认关）：源码/沉浸写作下，光标移动时当前行垂直居中（`Editor.tsx` effect，`getTopForLineNumber - height/2` clamp，`Math.abs>1` 才 `setScrollTop` Smooth）。滚轮不移动光标故不干预。
- **阅读进度** `settings.editor.reading_progress`（默认关）：沉浸阅读顶部 2px 进度条（`ReadingProgress.tsx`，命令式 ref 更新避免每帧 setState，rAF 节流）。
- **大纲 scrollspy**：`ImmersiveOutline`（zen→`onSelectionChange` 光标行；immersive→`previewScrollElement` scroll rAF→顶部 `[data-source-line]` 锚点）+ `OutlinePanel`（标准模式，`onSelectionChange`）。`resolveActiveHeading`（取最后 `line<=currentLine` 的标题）。
- **大纲搜索 + 层级折叠**：`searchQuery` 过滤标题文本；`findCollapsibleHeadingLines`/`filterCollapsedHeadings` 折叠子树。
- **专注写作**：zen 模式（`hideWorkbenchChrome` + 当前段落高亮 + 打字机增强）。

## 5. 表格/图片/代码块交互

- 单元格 `contentEditable`，表格导航（`navigateTableCell`），表格操作条（`WysiwygChrome`/`EditorContextMenu` 共用 `runTableAction`）。
- 图片：粘贴自动导入 `.assets`（`import_image_asset`/`import_image_bytes`），`{width= height=}` 语法（`imageSyntax.ts`），灯箱预览。
- 代码块：36 语言 Monarch（`monacoLanguages.ts`），折叠，语法高亮 `--code-*` token。

## 6. 快捷键与命令面板

Ctrl+B/I/K（粗体/斜体/链接）、Ctrl+Shift+T（插表）、Ctrl+Shift+I（图片）、表格内导航、智能 Tab 多光标、命令面板（中文或命令 id 搜索）、快捷键可重绑（撞键显示占用命令）。

## 7. 导出（阶段 4/9）

- **PDF**：Chrome `PrintToPdf`（`pdf/chrome.rs`），`footerTemplate`（页码）、`header_template=Some("")`（阻断 file:// URL 泄露）、字体注入、CSP `script-src 'none'`。书签/TOC 页码评估后降级（Chrome PrintToPdf 无 outline 参数，保留体内 TOC）。
- **DOCX**：`docxExport.ts`（docx 库，不换库）——原生标题样式/TOC/页眉页脚页码/脚注/图片（居中 + 图注）/表格/代码块/任务列表。块公式保留 TeX 原文（评估后降级）。
- **HTML/长图/公众号**：`exportTemplates.ts` 9 套版式模板；长图自适应高度（`ImageExportDialog`）。
- **导出主题联动**：`buildThemeExportCss`（可选开关，HTML/PDF 强制浅色页）。

## 8. 已知缺口

- 运行时真机冒烟（scrollspy/打字机/阅读进度/大纲交互）NOT RUN（无 headless 环境）。
- macOS/Linux 未实机验证。
- WYSIWYG `window.alert`/`confirm` 替换为应用弹窗体系（阶段 4 剩余，延后）。
- 表格写回规范化收口（`blockSerialize.ts:237-241`，阶段 4 剩余，延后）。