# verify-theme — 主题系统审计复核

- 复核日期：2026-12-14
- 复核范围：`docs/reviews/2026-12-13-audit-handoff.md` §4.1「主题系统审计」14 条（P0 1–4、P1 5–8、P2 9–14）
- 复核基线：`D:\Projects\Zeditor` 当前工作区（HEAD `ae90666`，2026-12-08；核验对象含未提交改动）
- 方法：只读检查当前源码、脚本与 `git diff`；按要求未运行 `generate-theme-data` / `verify-theme-engine`，未修改任何源码。行号为当前工作区行号。
- 状态口径：**FIXED**＝已修复；**PARTIAL**＝部分修复；**OPEN**＝未见修复。

## 逐条核验

| 编号 | 摘要 | 当前 file:line | 状态 | 证据 / 缺口 |
|---|---|---|---|---|
| 1 | ActivityBar 明暗图标不同步 | `src/components/ActivityBar/ActivityBar.tsx:4,40-48`；`src/themes/apply.ts:27-35` | FIXED | 新增 `subscribeSystemTheme(listener)`（`apply.ts:27-35`）；ActivityBar 用 `useState(() => matchMedia('(prefers-color-scheme: dark)').matches)`（`:40-44`）+ `useEffect(() => subscribeSystemTheme(setSystemDark), [])`（`:45`），`isDark = theme === 'system' ? systemDark : theme === 'dark' \|\| theme.endsWith('-dark')`（`:46-48`）。diff 确认为新增。 |
| 2 | 55 处 `[data-theme="dark"]` 不兼容自定义 `-dark` 主题 | `src/styles/main.css:135,266,5443` 等 | FIXED | 全仓精确 `[data-theme="dark"]` 从 55 处降到 1 处，唯一残留为 `:is([data-theme$="-dark"], [data-theme="dark"])`（`main.css:135`）的兼容分支；其余均改为后缀选择器 `[data-theme$="dark"]`（main.css 58 处、presentation.css 16 处、workbench.css 5 处）。相关 JS 判断同步改为 `endsWith('-dark')`。 |
| 3 | `assertThemeByteSize` 用字符数冒充字节数 | `src/themes/loader.ts:63,67,72,77,84` | FIXED | 新增 `const utf8ByteLength = (text: string): number => new TextEncoder().encode(text).length`（`:63`），4 处调用（`:67,72,77,84`）改用它（原为字符数）。小瑕疵：`:60-61` 的 JSDoc 仍写「以字符数近似字节数」，注释未同步。 |
| 4 | `withAlpha` / `mixColors` 对非 hex 静默透传 | `src/themes/index.ts:199-215`；`src/themes/colorTokens.ts:33-36` | PARTIAL | `withAlpha` 补了 `#rgb` 归一（`:201-204`），非 hex 走 `console.warn('[theme] withAlpha 收到非 hex 颜色，已回退安全透明色：' + hex)` 并返回 `rgba(128,128,128,alpha)`（`:206-209`）。但 `mixColors` 仍是 `if (!a \|\| !b) return first;`（`colorTokens.ts:36`），且该文件无 diff → 非 hex 仍静默透传。 |
| 5 | 扩展对比度门禁 | `scripts/verify-theme-engine.mjs:110-138` | FIXED | 新 `check('全文本与语法色对比度 AA')`：`docTextTokens` 17 项（text-color、text-secondary、accent-text、success-text、warning-text、danger-text + 11 个 code-* 语法色）对 `bg-document` 全部 ≥4.5:1；另 `secondary-text`/`muted-text` 对 `bg-panel` 检查；`assert.ok(fg, '必须为合法 6 位 hex')` 取代静默 `continue`；`checked >= 38`（2 主题 × 19）。 |
| 6 | 高对比度适配 | `src/styles/main.css:11524-11560` | FIXED | 新增 `@media (prefers-contrast: more)`（`:11525-11538`）：`--border`/`--border-soft` → `--border-strong`、`:focus-visible` 2px accent outline、`::selection`；新增 `@media (forced-colors: active)`（`:11540-11560`）：`Highlight` 焦点环、`CanvasText` 边框、`.active`/`[aria-selected="true"]` 强制配色。grep 仅 main.css 命中，diff 为新增。 |
| 7 | 统一设计文档色值 | `DESIGN.md:6-24`；`docs/design/DESIGN_TOKENS.md:11-27`；`docs/design/THEME_SYSTEM_DESIGN.md:41-44` | PARTIAL | `DESIGN.md` 已改（+16/−16，primary #2563EB、brand #1D4ED8、canvas #F6F7F9、sidebar #F2F4F7、ink #1E293B、success #16803C…，与 `index.ts` 一致）。但另外两文档 `git diff` 为 0、完全未改：DESIGN_TOKENS.md:11-27 仍是 #356AE6/#173E7A/#F7F8FA/#EEF1F5/#202938/#5D6B7E/#6B7280 等旧值，THEME_SYSTEM_DESIGN.md:41-44 仍是 Notion 旧值 #2383E2/#191919/#202020/#37352F → 文档间矛盾仍在。 |
| 8 | 修正 verify 项数虚标 | `scripts/verify-theme-engine.mjs:57-64,140-149`；`docs/design/THEME_SYSTEM_DESIGN.md:60` | PARTIAL | `KEY_TOKENS` 由 3 项扩到 25 项（覆盖 26 个基础键的 24 个，仍缺 overlay-bg、font-reading；另含派生别名 text-color）；新增 `check('明暗配对对称互补')`（`:141-149`）。但文档 `:60` 仍写「10 项」未改，而当前 `check()` 实际调用数为 11 项（43×2、49、72×4、90、100、110、141）。 |
| 9 | 同值硬编码→var；野生色收编 | `src/styles/main.css`（多处）；`src/styles/markmap-viewer.css:101-104`；`src/styles/comfort.css:127`；`src/styles/main.css:7336` | PARTIAL | main.css diff 162+/124−，12 个改动块把 hex 换成 var（.user-avatar #fff→--on-accent、.syntax-card-example #151b23→--code-bg、.status-mcp-dot #3fb27f→--success-color、.mermaid-error/.svg-figure-error #b43d3d/#d9534f→--danger-color、monaco-review 等）。计数：#fff 23→19、#1e293b 9→8、#f3f5f8 5→0、#d9534f 5→0、#b43d3d 2→0、#64748b 3→1。仍剩 #475569×5、#2563eb×5、#1d4ed8×5、#ffffff×13、#000×6 等；野生色 #ef6840 仍在 main.css:7336；markmap-viewer.css:101,103,104 与 comfort.css:127 未改（无 diff）→ 未完成。 |
| 10 | HTML/PDF「使用当前主题」设置项；导出应用 `theme_overrides` | `src/stores/appStore.ts:150,512`；`src/components/Settings/SettingsPanel.tsx:1400-1406`；`src/components/MenuBar/MenuBar.tsx:787-800`；`src/components/Export/PdfExportDialog.tsx:60,117-119,158`；`src/components/Export/exportTemplates.ts:57-60` | FIXED | 新增 `settings.export.use_current_theme?: boolean`（appStore:150，默认 false :512）；SettingsPanel:1400-1406 checkbox「HTML / PDF 导出使用当前主题」；MenuBar:787-800 读该开关，`buildThemeExportCss(activeThemeId, settings.appearance.theme_overrides?.[activeThemeId])` 并切 `diagramTheme`；PdfExportDialog:60/117-119/158 同步；`buildThemeExportCss(themeId, overrides?)` 在 :60 `resolveEffectiveVars(theme, overrides)`。ImageExportDialog:95 也传 overrides。 |
| 11 | 删除死代码 `src/themes/schema.ts:306` | `src/themes/schema.ts`（HEAD 原 :306，diff −1 行） | FIXED | diff 删除 `if (!SETTING_CONTROLS.length) throw new Error('主题设置控件白名单为空');`（HEAD :306，恒真死代码）；当前文件 354 行（原 355）。 |
| 12 | ThemeSettingsControls 支持 rgba token alpha 或标注「由基础色派生，不可单独编辑」 | `src/components/Settings/ThemeSettingsControls.tsx:12-24,43-65`；`src/themes/themeSettings.ts:29-108` | OPEN | 未实现：`normalizeHex` 只收 3/6 位 hex（:12-19）、`input type=color`（:43-48）无 alpha 支持；5 组 THEME_TOKEN_GROUPS 未列 alpha token，也无「由基础色派生，不可单独编辑」的说明文案。该文件唯一 diff 是 :62 Escape `preventDefault/stopPropagation`（无关）。 |
| 13 | builtin `export.css` 补内容或从 manifest 移除 export 字段 | `themes/builtin/light/export.css`；`themes/builtin/dark/export.css`；两个 `manifest.json` | OPEN | 未改：两个 export.css 仍 213 字节、仅占位注释无规则（「阶段 1 占位…内容暂空」）；manifest 仍含 `"export": "export.css"`；`git diff` 无这些文件。 |
| 14 | 评估 alias 冗余（`--info-color` / `--text-color` / `--bg-app` / `--bg-shell`） | `src/styles/main.css:12-13,32,37` | OPEN | 无修改、无评估记录：`--bg-app`（:12）与 `--bg-shell`（:13）仍并存；`--info-color`（:32）仍等于 `--accent-color`（:27）；`--text-color`（:37）仍等于 `--text-primary`（:21）；大量组件仍在用（`--text-color` 205 个 grep 命中）。 |

## 主题 OPEN/PARTIAL 汇总

14 条中：**FIXED 7 条（1、2、3、5、6、10、11） / PARTIAL 4 条（4、7、8、9） / OPEN 3 条（12、13、14）**。

| 编号 | 状态 | 未关闭缺口 |
|---|---|---|
| 4 | PARTIAL | `withAlpha` 已显式告警并回退；`src/themes/colorTokens.ts:33-36` 的 `mixColors` 非 hex 仍 `return first` 静默透传（该文件无 diff）。 |
| 7 | PARTIAL | 只改了 `DESIGN.md:6-24`；`docs/design/DESIGN_TOKENS.md:11-27`、`docs/design/THEME_SYSTEM_DESIGN.md:41-44` 仍是旧色值。 |
| 8 | PARTIAL | 脚本已扩 KEY_TOKENS/加明暗配对检查，但 `docs/design/THEME_SYSTEM_DESIGN.md:60` 仍写「10 项」；KEY_TOKENS 仍未覆盖 overlay-bg、font-reading。 |
| 9 | PARTIAL | 已换一批同值硬编码与 main.css 野生色；仍剩 #475569×5/#2563eb×5/#1d4ed8×5 等，`main.css:7336` #ef6840、markmap-viewer.css:101-104、comfort.css:127 仍在。 |
| 12 | OPEN | ThemeSettingsControls 不支持 rgba alpha，也未标注「由基础色派生，不可单独编辑」。 |
| 13 | OPEN | builtin export.css 仍是空占位，manifest 仍保留 export 字段。 |
| 14 | OPEN | alias 冗余未评估、未处理（四个 alias 仍在 main.css 定义并被引用）。 |
