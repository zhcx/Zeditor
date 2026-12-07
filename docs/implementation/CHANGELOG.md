# Zeditor 升级变更日志（Changelog）

> P0/P1 对标 Morz 升级，阶段 0–10。分支 `fix/code-file-highlighting`，基线 HEAD `10a04d9`（v0.7.2）。所有改动**尚未提交**（累积工作树）。各阶段详细报告见 `docs/reviews/2026-12-0{4,6,7}-*.md`。

## 阶段 0 — 安全修复包（P0-1）

- **S3** `mcp_bridge.json` 写入后设 0600 权限（`mcp/mod.rs`，复用 `clients.rs` 模式）。
- **S1（部分）** `settings.json` 凭证落盘 0600 缓解（`commands.rs`）；完整 keychain/DPAPI 迁移延后。
- **N3** `capabilities/default.json` 去重（`core:window:allow-hide/show/set-focus/set-background-color/set-theme` 各 ×2）。
- **N1** 三覆盖写命令补 `ensure_fs_authorized`（`save_file_bytes`/`save_file_content`/`save_file_content_checked`）。
- 记录待办：S2 转换器签名 fail-closed、S4 assetProtocol scope、N2 shell:allow-open 收紧。
- 报告：`2026-12-06-phase0-security-fixes.md`。

## 阶段 1 — 主题引擎基础（P0-2/3/5）

- 新增 `src/themes/loader.ts` + `schema.ts`（manifest 解析/校验/损坏回退）。
- 四套旗舰主题文件 `themes/builtin/{ocean-blue,midnight,paper,blue-topaz}/`（manifest + light/dark/export CSS）。
- `theme-boot.js` 白名单扩展（首帧防闪覆盖全主题）。
- 导出跟随主题开关 + 主题预览卡 + 恢复默认。
- 测试 `theme_loader.test`/`theme_tokens.test`（18 项）。
- 报告：`2026-12-06-phase1-theme-engine.md`。

## 阶段 2 — 主题设置面板 + Blue Topaz（P0-4）

- 声明式设置 schema（`themeSettings.ts`）+ `theme_overrides` 持久化（`settings.json` 扩展，缺省=无覆盖）。
- ⚙ 设置 UI（强调色/背景/字体/字号/行距/标题配色/圆角/边框强度，即时预览 + 恢复默认）。
- 主题导入导出 + SHA-256 校验。
- Blue Topaz 标题梯度 token（`--md-h1..h6`）+ 六套配色预设（`blueTopazPresets.ts`）。
- 测试（18 注册表主题/文件包/token-manifest 校验/防漂移）。
- 报告：`2026-12-06-phase2-theme-settings.md`。

## 阶段 3 — 表格引擎（P0-6/7）

- 公式引擎 `src/utils/tableFormula.ts`（纯函数解析器，禁 eval/Function；SUM/AVERAGE/MIN/MAX/COUNT + 四则；循环引用检测；增量重算；公式注释内嵌不破坏原始 Markdown）。
- 编辑补强 `markdownTable.ts` `TableAction` 扩 sort/move/fill + TSV/HTML 粘贴 + 宽表预览。
- 复制导出 `tableExport.ts`（Markdown/HTML/TSV）。
- 测试 `tableFormula.test`(30)/`tableOps.test`(25)/序列化(9)。
- 报告：`2026-12-06-phase3-table-formula.md`、`phase3-supplement.md`。

## 阶段 4 — Markdown/WYSIWYG/阅读 + 导出缺陷修复（P0-8/9/10）

- PDF 页码修复：`chrome.rs` 透传 `footerTemplate` + 移除失效 `counter(page)` + 关闭 URL 泄露（`header_template=Some("")`）。
- 长图裁切修复：`ImageExportDialog` 自适应高度。
- 导出主题联动：`buildThemeExportCss` 接入。
- 延后：表格写回规范化（`blockSerialize.ts:237-241`）、WYSIWYG `window.alert` 替换。
- 报告：`2026-12-06-phase4-export.md`。

## 阶段 5 — 基础性能与回归测试（P0-11）

- 基准脚本 `benchmark-table-formula.mjs`/`benchmark-theme-tokens.mjs` + 集成门 `verify-theme-engine.mjs`（17 项）。
- 回归清单建立（前端 1112→、Rust 281→、lint/build/clippy/fmt）。
- 报告：`2026-12-06-phase5-performance-regression.md`。

## 阶段 6 — 知识管理闭环（P1-1/2/3/4）

- **P0 WikiLink 引用同步**：`update_wiki_references`（Rust 批量改写，保留锚点/别名，可见性状态机，dry-run + 确认弹窗 + 原子写）+ `Sidebar.commitRename` 接入 + 标签/索引同步。
- **局部图谱**：`graphLayout.ts`（BFS 邻域 + radialLayout）+ `useGraphViewport`（缩放/平移/悬停高亮/过滤）+ `GraphView` 全局/局部切换。
- **Database 基础查询**：`databaseQuery.ts`（TABLE/LIST/TASK + FROM/WHERE/SORT/LIMIT 白名单字段）+ `DatabaseQueryResults.tsx` + `DatabaseView` 接线。
- **Frontmatter 属性卡**：`PropertiesView` 动态化（读全部键按值类型渲染）。
- 测试 `graphLayout.test`(6)/`databaseQuery.test`(25)/wiki 引用改写(8)。
- 报告：`2026-12-06-phase6-knowledge.md`。

## 阶段 7 — 图片资源管理（P1-5/6/12）

- **拖拽导入**：核实既有（`App.tsx` `tauri://drag-drop` 处理图片/媒体/目录，审计误报 D 级）。
- **资源面板**：`AssetManagerDialog.tsx`（`.assets` 图片列表 + 缩略图 + 引用计数 + 插入/删除/优化）+ `list_image_assets`/`delete_image_asset`（Rust，越界防护）+ `removeImageReferences`（`imageSyntax.ts`）。
- **WebP 优化**：`optimize_image_asset`（Rust，image crate 无损 WebP，保留原图，`default-features=false` 仅轻量编解码器）+ 面板「优化」按钮。
- 测试 `image_asset`(5)/WebP(3)/`imageSyntax.test`(+5)。
- 报告：`2026-12-06-phase7-images.md`。

## 阶段 8 — 写作体验（P1-7/8）

- **大纲 scrollspy**：`ImmersiveOutline`/`OutlinePanel`（`resolveActiveHeading`，zen=光标行/immersive=预览滚动锚点）。
- **大纲搜索 + 层级折叠**：`searchQuery` 过滤 + `findCollapsibleHeadingLines`/`filterCollapsedHeadings`。
- **打字机模式**：`settings.editor.typewriter` + `Editor.tsx` 当前行居中。
- **阅读进度**：`settings.editor.reading_progress` + `ReadingProgress.tsx`（沉浸阅读进度条）。
- 测试 `markdownOutline.test`(+3)。
- 报告：`2026-12-06-phase8-writing.md`。

## 阶段 9 — 专业导出（P1-9/10）

- **DOCX 图片对齐/图注**：`docxExport.ts` `scanStandaloneImage`（独立图片居中 + alt/title 图注，内联图片保持流式）。
- 评估降级：PDF 书签/TOC 页码（Chrome PrintToPdf 无 outline 参数）、Callout（需三端一致净新功能）、块公式转图（需 KaTeX→image 基础设施）。
- 测试 `docxExport.test`(+1)。
- 报告：`2026-12-06-phase9-export.md`。

## 阶段 10 — 跨平台与性能（P1-11）

- **SSE O(n²)→O(n)**：`ai/client.rs` 事件循环偏移 `start` + `split_off` 一次性裁前缀（语义保持）。
- 评估记录：文件树虚拟化（延后）、macOS 回收站（NOT RUN）、知识索引持久化（延后）、三平台 Word/WPS（NOT RUN）。
- 报告：`2026-12-07-phase10-platform.md`。

## 阶段 11 — 最终验收与文档收尾

- 补齐 `docs/design/{THEME_SYSTEM_DESIGN,DESIGN_TOKENS,EDITOR_UX_DESIGN,KNOWLEDGE_SYSTEM_DESIGN}.md`、`docs/testing/{TEST_PLAN,PERFORMANCE_BENCHMARK}.md`、`docs/implementation/{CHANGELOG,KNOWN_ISSUES,ACCEPTANCE}.md`。
- 验收标准 17 条逐项核对（`ACCEPTANCE.md`）。
- 最终报告 `docs/reviews/2026-12-07-phase11-acceptance.md`。

## 质量基线（阶段 10 复核）

前端 1152 测试 / lint / build ✓；Rust 297 测试 / fmt / clippy 全绿。全部未提交。