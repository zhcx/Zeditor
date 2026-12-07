# 阶段 4 复核报告：导出专业化（第一批）

> 日期：2026-12-06 ｜ 分支：`fix/code-file-highlighting`（HEAD 10a04d9，v0.7.2）｜ 状态：本批次完成，全部离线质量门绿，待真机项如实标注 NOT RUN
> 上游：阶段 0–3 + 补充批次已完成并逐阶段经用户确认。本批次为用户 m01161「之后进入阶段4」预授权下的阶段 4 首批离线可验证项。

## §0 范围与口径

阶段 4 = PDF/DOCX/HTML/长图专业导出。本批次只做**可离线验证**的核心项，凡需真机浏览器/打印渲染的项一律标注 **NOT RUN**，不臆造成功。

| 项 | 处置 | 验证层级 |
|---|---|---|
| PDF 页码页脚 | ✅ 已实施 | 代码 + 单元测试；真机渲染 NOT RUN |
| 导出跟随当前主题 | ✅ 已实施 | 代码 + 单元测试 |
| 长图裁切修复（自动高度） | ✅ 已实施 | 代码；真机渲染 NOT RUN |
| PDF 书签 | ⚠️ spike 结论：降级 | 用户 m00300 已接受 |
| PDF 目录页码 | ⚠️ 降级 | Chrome 打印不暴露标题落页 |
| DOCX 真机验证 | ⏸ 未做 | 已是最强（审计结论），本批未触及 |
| HTML 导出双样式源清理 | ⏸ 未做 | 审计记录在案，非本批范围 |

## §1 完成内容

### 1.1 PDF 页码页脚（P0 PDF 主项）
- `src-tauri/src/pdf/chrome.rs:151-153` 新增 `pdf_footer_template()`：返回 Chrome 页脚模板原始串，含 `.pageNumber` / `.totalPages` 占位符（Chrome 在 paged media 页脚区自动替换为实际页码/总页数），居中、10px、`#57606a`、微软雅黑字体栈。
- `chrome.rs:223` `PrintToPdfOptions` 构造追加 `footer_template: Some(pdf_footer_template())`（此前 `..Default::default()` 使 header/footer 模板为 None，导出 PDF 无页码）。
- `chrome.rs:272-281` `#[cfg(test)]` 单测 `footer_template_contains_chrome_page_number_placeholders`：断言模板同时含两个占位符。
- 效果：PDF 导出每页页脚显示「当前页 / 总页数」。占位符字符串已单测；**实际渲染需真机 Chrome 打印，NOT RUN**。

### 1.2 导出跟随当前主题（吸收阶段 2 暂缓项）
- `src/components/Export/exportTemplates.ts` 顶部新增 `import { getThemeById } from '../../themes/index.ts';`（.ts 扩展，node 测试可解析）。
- 新增 `buildThemeExportCss(themeId): string | null`：把主题语义 token（`text-color`/`accent-color`/`code-bg`/`code-text`/`border`/`surface-muted`）映射为 `.export-document` 系列 CSS 规则；未知主题返回 null。
- `applyExportTemplate` 新增第 4 参数 `themeCss = ''`，追加到模板 `<style>` 末尾（同特异性规则后到覆盖模板硬编码色 `#24292f`/`#f6f8fa`/`#d0d7de` 等）。
- 新增 `tests/exportTheme.test.ts`（4 测试）：未知主题 null / ocean-blue 映射 `#356ae6` / midnight 映射 `#6ea8fe` / 四主题输出不含 `@import`·`javascript:`·`script`·`url()`。

### 1.3 长图裁切修复（已确认缺陷）
- 缺陷（审计确认，与 memory `image_crop_bug` 一致）：`ImageExportDialog.tsx` 旧逻辑 `height = Math.round(width / current.ratio)`（固定高）+ 容器 `overflow:hidden` → 长文档被裁切，无完整长图导出。
- 修复：新增「长图」格式（`id:'long'`，`autoHeight:true`）。`handleExport` 中当 `current.autoHeight` 时，先以相同宽度/内边距/字号在离屏 `div` 渲染内容、取 `scrollHeight` 作为画布高度（`Math.max(400, …)`），再光栅化 → 完整文档导出为一张长图，不裁切。
- 既有固定比例格式（1:1 / 4:3 / 16:9 / 9:16 / A4）保持不变（社交卡片语义本就固定比例）；仅新增的「长图」走自动高度。
- 同时把 1.2 的主题联动接入图片导出：`applyExportTemplate(renderedHtml, 'Zeditor', template, buildThemeExportCss(theme) ?? '')` → PNG/长图导出跟随当前主题。
- **离屏测量 + canvas 光栅化需真机浏览器 DOM，NOT RUN**。

### 1.4 PDF 书签 spike 结论（降级）
- 核实 `headless_chrome = "1.0"`（`src-tauri/Cargo.toml:35`），`PrintToPdfOptions` 仅有 `header_template`/`footer_template`（`headless_chrome-1.0.22/src/types.rs:104/106`），无书签/outline 字段。
- Chrome/CDP `Page.printToPdf` 不从 HTML 生成 PDF outline/书签；headless_chrome 亦不附加。
- 结论：**PDF 书签降级**（用户 m00300 已接受「先 spike、不可行则降级」）。页码页脚经 `footer_template` 可行（已实施）。目录页码不可靠（Chrome 打印不暴露标题落页）→ 目录维持 `<ol>` 无页码。

## §2 文件清单

| 文件 | 变更 | 阶段 |
|---|---|---|
| `src-tauri/src/pdf/chrome.rs` | +`pdf_footer_template()` +`footer_template` 字段 + 单测 | 本批 |
| `src/components/Export/exportTemplates.ts` | +`buildThemeExportCss` +`themeCss` 参数 +`getThemeById` import | 本批 |
| `src/components/Export/ImageExportDialog.tsx` | +「长图」自动高度格式 + 离屏测量 + 主题联动接入 | 本批 |
| `tests/exportTheme.test.ts` | 新建，4 测试 | 本批 |

## §3 调用链

- **PDF 页码**：`MenuBar.handleExport('pdf')` → `export_pdf_direct` → `pdf/converter.rs` → `chrome.rs::generate_pdf_via_chrome` → `PrintToPdfOptions{ footer_template }`（:223）→ Chrome `printToPdf` → 带页码 PDF。
- **导出主题联动**：`ImageExportDialog.handleExport` → `applyExportTemplate(renderedHtml,'Zeditor',template, buildThemeExportCss(theme))` → 主题 CSS 追加于模板 CSS 之后 → PNG/长图跟随主题。
- **长图自动高度**：`handleExport` → `current.autoHeight` → 离屏 `div`（同宽/内边距/字号）→ `scrollHeight` → `canvas.height` → 全长 PNG。

## §4 测试与验收

| 门禁 | 结果 |
|---|---|
| `node --test tests/exportTheme.test.ts` | 4/4 ✅ |
| `cargo test`（含 chrome.rs 页脚单测） | 281 passed / 0 failed / 10 ignored ✅（较阶段 3 +1） |
| `npm test` | 1112 passed / 0 failed ✅ |
| `npm run lint` | exit 0 ✅ |
| `npm run build`（tsc -b && vite build） | exit 0 ✅（ImageExportDialog 改动后复跑确认） |
| `cargo clippy --all-targets -- -D warnings` | exit 0 ✅ |

验收对照：PDF 页码 ✅（代码+单测，真机 NOT RUN）；导出主题联动 ✅（单测）；长图自动高度 ✅（代码，真机 NOT RUN）；书签降级 ⚠️（spike 结论）。

## §5 剩余风险 / 未验证

1. **PDF 页脚真机渲染 NOT RUN**：`footer_template` 字符串已单测，但 Chrome 实际打印时页码替换、字体、位置需真机验证。
2. **长图自动高度 NOT RUN**：离屏 `scrollHeight` 测量 + foreignObject/canvas 光栅化需真机浏览器 DOM；node 测试无 DOM 无法覆盖。
3. **canvas 尺寸上限**：极长文档（`height*scale` 超浏览器 canvas 上限 ~32767px 或面积上限）可能 `toBlob` 失败——既有长图固有限制，本批未加分页/截断（如需可后续做分页 zip）。
4. **DOCX 真机验证未做**：DOCX 导出已是最强（审计结论：原生标题样式/自动目录/页眉页脚/页码/脚注），本批未触及；Word/WPS 实际兼容性 NOT RUN。
5. **HTML 导出双样式源**：审计记录 `export_html` 的 wrapper head 与模板 body 两处 `@page margin` 级联（模板胜），本批未清理（非范围）。
6. **主题联动覆盖范围**：`buildThemeExportCss` 只覆盖 `.export-document` 系列选择器；模板中 `!important` 或更高特异性规则可能仍覆盖主题色（themeCss 后到仅在同特异性生效）。
7. **目录页码降级**：TOC 维持 `<ol>` 无页码（Chrome 打印不暴露标题落页，无法可靠生成页码目录）。

## §6 Git 状态

阶段 0–4 累积**未提交**（用户未要求提交）。本批变更：`chrome.rs`、`exportTemplates.ts`、`ImageExportDialog.tsx`、`tests/exportTheme.test.ts`（新增）。`git diff --stat` 中本批新增约 +120/−10（chrome.rs +~35、exportTemplates.ts +~15、ImageExportDialog.tsx +~20/−8、exportTheme.test.ts +~30 新文件）。

## §7 停止门禁（待用户确认）

1. 是否认可本批（PDF 页码页脚 + 导出主题联动 + 长图自动高度修复 + 书签降级）作为阶段 4 首批交付单元？
2. 阶段 4 剩余项如何处置：(a) DOCX 真机验证、(b) HTML 导出双样式源清理、(c) 长图分页 zip（应对超长文档 canvas 上限）——排期还是接受降级/暂缓？
3. 是否进入下一阶段（阶段 5）？

> 遵循阶段门禁工作流：本批到此停止，等待用户确认后再进入下一阶段。所有需真机渲染的项已如实标注 NOT RUN，未臆造成功。