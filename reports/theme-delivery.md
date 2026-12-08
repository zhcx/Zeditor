# Zeditor 明暗主题深度改造 — 交付报告

> 任务书：m05895「明暗主题系统深度优化与统一改造」。
> 本报告覆盖第二阶段（设置面板五组控制 + 工作台缩略预览 + 首屏一致 + 测试 + 验收）。
> 审计与问题清单见 `reports/theme-audit-report.md`；工具栏图标化见 `reports/toolbar-icon-delivery.md`。

## 1. 概述

在检查点 `a3c89d4`（统一色板与首屏一致）基础上，本轮完成主题系统的「设置 → 外观 → 主题」完整控制区、工作台缩略预览、首屏与挂载后一致性收尾，并补齐 10 类系统测试。明暗两套主题（Clean Paper / Midnight Slate）共用同一 `ThemeDefinition → deriveThemeVars → resolveEffectiveVars → 注入 / Monaco / 构建期生成` 管线，Overrides 合并后派生色重算，首屏不再维护第二份完整色板。

验证结论：**tsc -b 0 · eslint 0 · node --test 1163 pass / 0 fail · vite build 0 · cargo clippy -D warnings 0 · cargo test 297 pass / 0 fail**；浏览器实测明暗首页与设置面板渲染正确（截图见 §7）。

## 2. 完整 token 表

### 2.1 基础色板（注册表单一来源，`src/themes/index.ts` lightBase / darkBase）

| Token | 明亮 Clean Paper | 深色 Midnight Slate |
| --- | --- | --- |
| `--bg-app` | #F5F7FA | #111827 |
| `--bg-shell` | #F3F5F8 | #151E2D |
| `--bg-panel` | #F8FAFC | #182233 |
| `--bg-document` | #FFFFFF | #111827 |
| `--bg-elevated` | #FFFFFF | #202D40 |
| `--bg-tertiary` | #EEF2F7 | #263449 |
| `--surface-raised` | #FFFFFF | #202D40 |
| `--surface-subtle` | #F8FAFC | #182233 |
| `--surface-muted` | #EDF1F6 | #263449 |
| `--text-primary` | #1E293B | #E5EDF7 |
| `--text-secondary` | #475569 | #B5C2D3 |
| `--text-muted` | #64748B | #91A0B5 |
| `--border` | #DCE3EC | #2C3A4F |
| `--border-strong` | #B8C4D3 | #45566E |
| `--brand-color` | #1D4ED8 | #93C5FD |
| `--accent-color` | #2563EB | #60A5FA |
| `--accent-hover` | #1D4ED8 | #93C5FD |
| `--success-color` | #16803C | #4ADE80 |
| `--warning-color` | #B66A16 | #FBBF24 |
| `--danger-color` | #C24150 | #F87171 |
| `--info-color` | #2563EB | #60A5FA |
| `--code-bg` | #EEF2F7 | #1E293B |
| `--code-text` | #1E293B | #E5EDF7 |
| `--code-title` | #1D4ED8 | #93C5FD |
| `--overlay-bg` | rgba(15, 23, 42, .28) | rgba(2, 6, 23, .60) |
| `--font-reading` | Noto Serif SC 衬线栈 | Noto Serif SC 衬线栈 |

### 2.2 派生 token（`deriveThemeVars`，Overrides 合并后重算，共 43 个）

`text-color`(=text-primary 别名)、`toolbar-bg`/`menubar-bg`/`tab-bg`/`statusbar-bg`(=bg-shell)、`tab-active-bg`(=bg-document)、`border-soft`/`hover`/`active`/`selected`(=withAlpha(text/accent))、`accent-soft`(=withAlpha(accent))、`code-keyword`…`code-regexp`(11 项，自语法色)、`md-h1`…`md-h6`/`md-link`/`md-blockquote`、`accent-solid`/`accent-solid-hover`/`on-accent`/`on-success`/`on-warning`/`on-danger`、`accent-text`/`secondary-text`/`muted-text`/`success-text`/`warning-text`/`danger-text`(accessibleTextColor/ readableForeground 派生)。

### 2.3 编辑器语法色（Monaco 与 Markdown 共用同一 token）

| 语义 | 明亮 | 深色 |
| --- | --- | --- |
| keyword | #1D4ED8 | #93C5FD |
| string | #15803D | #86EFAC |
| comment | #64748B | #94A3B8 |
| number | #B45309 | #FCD34D |
| operator | #475569 | #CBD5E1 |
| function | #7C3AED | #C4B5FD |
| variable | #BE123C | #FCA5A5 |
| type | #0F766E | #5EEAD4 |
| tag | #0E7490 | #67E8F9 |
| attribute | #A16207 | #F0ABFC |
| regexp | #9F1239 | #FDBA74 |

## 3. 设置面板五组配色控制（本轮新增）

`src/components/Settings/ThemeSettingsControls.tsx` + `SettingsPanel.tsx` 主题区重写：

- **五组**（`THEME_TOKEN_GROUPS`，共 43 个 color 控制）：基础（应用外壳/面板/画布表面 9）、文字（正文/次级/弱化，联动派生别名 3）、交互（强调/品牌/边框，联动实心按钮与选中态 5）、状态（成功/警告/危险/信息 4）、编辑器（代码块/Markdown 渲染/语法高亮，编辑器与预览共用 22）。
- 每行 = **颜色选择器 + HEX 文本输入 + 当前值**；HEX 支持 `#rgb`/`#rrggbb` 手输，Enter/失焦提交、Esc 撤销、非法回退。
- **即时应用**：改动经 `applyThemeToDocument(preference, overrides)` 注入 `:root`，工作台预览与真实界面同步联动。
- **Overrides 按生效主题 id 独立存储**（`resolveThemePreference` 解析 system→实际 light/dark），明亮与深色互不污染。
- **恢复默认**：`hasThemeOverrides(themeId, overrides)` 为假时禁用按钮。
- **取消完整回滚**：`handleCancel` 调用 `applyThemeToDocument(settings.appearance.theme, settings.appearance.theme_overrides)`，丢弃未保存预览。
- **系统模式显示实际生效主题**：`preference==='system'` 时显示「当前生效：{label}（{labelEn}）」提示，下方编辑该主题配色。
- **保存持久化**：经既有 `saveSettings` 写 `settings.appearance.theme_overrides`，重启由 `theme-boot.js` 读回注入（§5）。

## 4. 工作台缩略预览（本轮新增）

`ThemeWorkbenchPreview`：静态结构示意（标题栏/资源管理器/工具栏/标签页/编辑区/预览区/按钮输入框/状态栏），**全部颜色消费实时主题 token（`var(--token)`）**，随主题切换与配色改动即时联动，无需单独传色板。样式见 `src/styles/settings-ui.css`（`.theme-workbench-preview` / `.twp-*` / `.theme-token-group` / `.theme-token-hex`）。

## 5. 首屏与挂载后一致性

- `public/theme-boot.js`：首帧读 `__ZEDITOR_THEME_BOOT__[theme]` 全量注入；本轮新增读 `appearance.theme_overrides[theme]` 逐键覆盖，使被覆盖 token 首帧即与挂载后一致（派生重算仍由 React 完成）。
- `FALLBACK_THEME='dark'` 与 `appStore` 默认 `theme:'dark'` 对齐，消除首跑 light→dark 闪色。
- 构建期生成 `public/theme-boot-data.js`（`scripts/generate-theme-data.mjs`），首屏垫片不再手工维护第二份完整色板；CSP 友好（外置文件）。

## 6. 修改文件清单

本轮（主题剩余，检查点 `a3c89d4` 之后）：

| 文件 | 变更 |
| --- | --- |
| `src/components/Settings/ThemeSettingsControls.tsx` | 新增：`ThemeTokenRow`（色块+HEX+值）与 `ThemeWorkbenchPreview`（缩略工作台） |
| `src/components/Settings/SettingsPanel.tsx` | 主题区重写：五组控制/工作台预览/系统模式生效提示/切换即时预览/取消回滚/恢复默认 |
| `src/styles/settings-ui.css` | 新增工作台预览、五组容器、HEX 输入样式（全 `var(--ui-*)`/token，无硬编码色） |
| `public/theme-boot.js` | 首帧注入 overrides，覆盖 token 首帧一致 |
| `src/themes/apply.ts` / `src/themes/monaco.ts` | 导入改 `./index.ts`（Node ESM 类型剥离兼容） |
| `tests/themeSystem.test.ts` | 新增 10 类系统测试 |

检查点 `a3c89d4`（统一色板与首屏一致，已提交）另含：`index.html`、`package.json`、`src-tauri/src/commands.rs`、`src/components/Editor/Editor.tsx`、`src/styles/main.css`、`src/themes/{index,themeSettings}.ts`、`themes/builtin/*`、`public/theme-boot-data.js`、`scripts/generate-theme-data.mjs`、`reports/theme-audit-report.md`。

## 7. 对比度报告（WCAG AA，正文 ≥ 4.5）

对 `bg-document` 计算 `contrastRatio`（`src/themes/colorTokens.ts`）：

| 前景 | 明亮 | 深色 |
| --- | --- | --- |
| text-color | #1E293B → **14.63** ✓ | #E5EDF7 → **15.03** ✓ |
| text-secondary | #475569 → **7.58** ✓ | #B5C2D3 → **9.82** ✓ |
| text-muted | #64748B → **4.76** ✓ | #91A0B5 → **6.67** ✓ |
| accent-text | #2563EB → **5.17** ✓ | #60A5FA → **6.98** ✓ |
| success-text | #16803C → **5.02** ✓ | #4ADE80 → **10.18** ✓ |
| warning-text | #a76114 → **4.81** ✓ | #FBBF24 → **10.63** ✓ |
| danger-text | #C24150 → **5.04** ✓ | #F87171 → **6.41** ✓ |
| on-accent / accent-solid | #fff on #2563EB → **5.17** ✓ | #101828 on #60A5FA → **6.98** ✓ |

全部达标。`border`/`bg-document`（1.29 / 1.54）为非文本装饰色，不作 AA 文本要求。

## 8. 测试报告

- `npx tsc -b` → exit 0
- `npm run lint` → exit 0
- `npm test`（node --test）→ **1163 pass / 0 fail**（含新增 `tests/themeSystem.test.ts` 10 类）
- `npm run build`（tsc -b && vite build）→ exit 0
- `cargo clippy --all-targets -- -D warnings` → exit 0（无警告）
- `cargo test` → **297 passed / 0 failed / 10 ignored**
- `tests/themeSystem.test.ts` 覆盖：① resolveThemePreference 分支（含 system 双向 mock）② resolveEffectiveVars 派生重算/回写/透传 ③ 五组 43 项结构 ④ resolveThemeTokenValue 优先级 ⑤ overrideKeyFor/hasThemeOverrides 明暗独立 ⑥ derivedTokenKeys 集合 ⑦ 对比度 AA ⑧ theme-boot-data 防漂移 ⑨ 首屏一致（默认 dark + boot 注入 overrides）⑩ 设置面板接线。
- 既有 19 项主题测试（themeSettings/themeTokens/themeDesignTokens/themeMarkdown）全过。

## 9. 视觉验收截图

浏览器实测（dev server localhost:5173，Playwright），存于 `C:\Users\zhcx\.dsh\profiles\desktop\`：

- `home-light.png` / `home-dark.png` — 首页（WYSIWYG 工作台）明亮 / 深色。
- `theme-settings-light-controls.png` / `theme-settings-dark-controls.png` — 设置面板：工作台缩略预览 + 五组配色控制（明亮 / 深色）。

明亮呈 Clean Paper（白文档面、浅灰外壳、蓝强调 #2563EB）；深色呈 Midnight Slate（深蓝黑文档面 #111827、柔蓝强调 #60A5FA）；工作台预览、代码块、表格、引用、状态栏均随主题正确联动。

## 10. 遗留风险

- **浮动选中工具栏**触发依赖编辑器内部 session 模型，浏览器自动化未驱动其出现；组件与主工具栏同源（同一 `Toolbar`/token），已在工具栏交付注明，主题层无额外风险。
- **HEX 手输**仅校验格式（`#rgb`/`#rrggbb`），不做色盲/对比度实时预警；对比度保障由派生 token 的 accessibleTextColor/accentSolidColor 兜底。
- **自定义主题**（schema/loader 支持的 manifest 主题）未纳入五组控制的注册表枚举——五组控制面向内置 light/dark；自定义主题 token 仍可经 overrides 透传生效，但设置面板不列出其全部 token（范围外，任务书未要求）。
- `--font-reading` 依赖系统衬线字体（Noto Serif SC 等），缺字环境回退 Georgia/serif，属预期。