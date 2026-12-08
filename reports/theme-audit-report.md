# Zeditor 明暗主题系统审计报告

- 日期：2026-12-08
- 基线：main @ 84f074a（v0.7.3「主题收敛为明亮/深色两套」）
- 范围：任务书列出的 16 个文件 + 样式表/组件硬编码色普查
- 结论先行：主题系统的「注册表 → 注入 → Monaco/Markdown」主干链路健康，但存在 **四套色板并存且已漂移**、**覆盖值不触发派生色重算**、**设置面板预览/回滚不完整**、**首屏垫片手工重复色板** 四类结构性问题。本报告为改造前快照，改造后的状态见同目录《主题改造交付说明》。

---

## 一、逐文件审计结论

### 1. src/themes/index.ts（321 行）— 主题注册表（核心）
- 现状：THEMES 仅 light/dark 两套（Notion 风），defineTheme 合并 base+vars → 派生 code-*（自 syntax）→ md-* → accent-solid/on-*/\*-text（自 colorTokens.ts 无障碍函数）。
- 问题：
  - **P1 派生不可重放**：派生逻辑内联在 defineTheme 中，apply.ts 注入 overrides 时只能「基础 vars + 覆盖」直接叠加，覆盖 accent-color 后 accent-solid/on-accent/accent-text 全部失配（代码注释自认）。
  - **P2 code-title 漂移**：lightBase/darkBase 含 code-title，但 SYNTAX_TO_CODE_VAR 不覆盖它，main.css 也手工维护一份——同名 token 三处来源。
  - **P3 色板与任务书目标不一致**：现为 Notion 暖灰系（#f7f6f3/#37352f/#2383e2），任务书要求 Professional Minimalism + Warm Neutral + Blue Accent（#F5F7FA/#1E293B/#2563EB 系）。
  - **P4 ThemeTerminal 无消费者**：terminal 18 色定义后 src 内无任何使用（预留），且色值与旧色板绑定。

### 2. src/themes/apply.ts（98 行）— 运行时注入
- 现状：resolveThemePreference（system/dark/light/遗留 id 归一）→ injectThemeVars（先清上次注入键再全量 setProperty）→ data-theme + colorScheme + 广播 zeditor-theme-change。
- 问题：
  - **P5 注入不重算派生色**（P1 的运行时面）：`{...theme.vars, ...overrides}` 直接合并，派生 token 保持旧值。
  - **P6 事件 detail 只有主题 id**：监听方（Editor/applyChrome）无法得知 overrides 是否变化，Monaco 主题不会因覆盖而重建。

### 3. src/themes/colorTokens.ts（83 行）— 无障碍色彩工具
- parseHex/toHex/relativeLuminance/contrastRatio/mixColors/readableForeground/accessibleSolidColor（最多 24 步向黑/白混合）/accessibleTextColor。
- 结论：实现正确、纯函数、可复用，**保留不动**，作为派生管道的底座。

### 4. src/themes/monaco.ts（249 行）— Monaco 主题构建
- 现状：buildMonacoTheme(theme) 从 theme.vars/syntax 派生约 50 项 colors + 24 条 rules；toMonacoColor 归一 rgba→hex（否则 Monaco 判非法回退纯红）；ensureMonacoTheme 用 definedThemes Set 缓存。
- 问题：
  - **P7 缓存只认主题 id**：overrides 变化后 ensureMonacoTheme 命中旧缓存，编辑器语法色/画布色不跟随覆盖。
  - **P8 rules 直接读 theme.syntax**：绕过了 vars 中可被覆盖的 code-* token，覆盖语法色对 Monaco 无效（对 Markdown 预览有效——两处不一致）。

### 5. src/themes/themeSettings.ts（53 行）— 设置 schema
- 现状：THEME_TOKEN_SETTINGS 仅 10 项（md-h1..h6、md-link、md-blockquote、code-bg、code-text），control:'color'。
- 问题：**P9 覆盖面过窄**——任务书要求基础/文字/交互/状态/编辑器五组完整控制区；现无分组、无 HEX 文本输入、无系统模式生效态显示。

### 6. src/themes/schema.ts（355 行）— 清单/设置校验
- ThemeManifest、CSS_VAR_PATTERN、大小限制、CSS 安全校验（禁 @import/expression/外部 url）、ThemeSettingDefinition{id,control,label,tokens?}。
- 结论：校验完备，**保留**；仅需为分组增加可选 group 字段或在外层组合。

### 7. src/themes/loader.ts（110 行）— 文件主题加载
- extractRootVars/parseThemeFiles/resolveUnknownTheme（遗留暗色 id 迁移）。
- 结论：健康，**保留**。v0.7.3 后已无外部主题文件消费方，仅 builtin 镜像与测试使用。

### 8. themes/builtin/{light,dark}/ — 镜像 CSS + manifest + export.css
- 现状：light.css/dark.css 是注册表 22 个核心键的手工镜像，由 themeTokens.test.ts 防漂移。
- 问题：**P10 手工镜像**——每次改注册表都要手同步两处 CSS，属「第二份色板」的变种。应改为构建期生成。

### 9. src/components/Settings/SettingsPanel.tsx（2179 行）— 设置面板
- 现状：主题下拉（THEME_OPTIONS=两主题+跟随系统）；三色块预览（bg-document/text-color/accent-color）；折叠式配色设置（10 个 color input）；updateThemeToken/resetThemeTokens 即时 applyThemeToDocument 预览并写 localSettings.appearance.theme_overrides。
- 问题：
  - **P11 主题切换不即时预览**：下拉 onChange 只 setLocalSettings，要等「保存」才生效。
  - **P12 取消不回滚主题预览**：handleCancel 只回滚字体/排版预览；主题色预览改动在取消后仍残留（直到下次 applyThemeToDocument）。
  - **P13 system 模式盲区**：`THEMES.find(t => t.id === 'system')` 恒为 undefined，跟随系统时主题预览/自定义区整体隐藏，也不显示实际生效的是哪套。
  - **P14 color input 无 HEX 文本框**：只能拾色，不能精确输入；无分组；无工作台缩略预览。

### 10. src/stores/appStore.ts — 设置存储
- Settings.appearance.theme 默认 'dark'；theme_overrides?: Record<themeId, Record<token(无--), value>>；normalizeSettings 浅合并。
- 结论：存储结构已支持按主题独立覆盖（明暗 Overrides 天然独立），**保留**；Rust 端 AppearanceSettings.theme_overrides 透传（commands.rs:273-293），持久化格式无需变更。

### 11. src/styles/main.css（11592 行）— 样式表默认色板
- 现状：:root（行 8-126）与 `[data-theme$="-dark"],[data-theme="dark"]`（行 128-205）各维护一整套颜色。
- 问题：
  - **P15 第三套色板且已漂移**：样式表默认是旧「cobalt」系（light bg-app #f7f8fa、accent #356ae6；dark bg-app #171b22、accent #6ea8fe），与注册表 Notion 系（#ffffff/#2383e2、#191919）不一致。运行时因 theme-boot/apply 行内注入而不可见，但任何注入失败的场景（JS 错误、CSP 拦截）都会露出旧色板；且手工维护成本高。
  - 含大量 var() 别名（--accent: var(--accent-color) 等）与结构 token（shadow/radius/spacing/font/transition）——别名与结构部分健康，保留。

### 12. src/styles/settings-ui.css（行 195-279）— 主题设置样式
- theme-preview-swatches/theme-swatch/theme-settings-toggle/theme-settings-panel/theme-token-row/theme-settings-actions，全部 var(--ui-*) token。
- 结论：健康，**保留并扩展**（新增分组/HEX 输入/缩略预览样式）。

### 13. public/theme-boot.js（82 行）— 首帧垫片
- 现状：head 同步执行；读 localStorage 设置 → 解析主题（白名单+遗留迁移）→ data-platform/data-theme/colorScheme → 硬编码 9 个关键变量垫片 → 字体/字号变量。
- 问题：
  - **P16 手工重复色板**：9 键 × 2 主题硬编码，注释自认「须与 builtin CSS 及 index.ts 保持同步」——正是任务书禁止的「首屏独立维护第二份完整色板」。应构建期生成（数据内嵌，保持外置文件满足 CSP）。
  - 垫片只覆盖 9 键，首帧其余 token 仍落回 main.css 旧色板（P15 叠加暴露面）。

### 14. index.html — 启动画面
- 现状：html 初始 data-theme="vscode-dark"（遗留 id，靠 -dark 后缀命中暗色块）；#boot-splash 内联样式硬编码 #f7f8fa/#2e3640（light）、#15171b/#c6cdd6（dark）。
- 问题：**P17 splash 第四套色值**（与注册表 #ffffff/#191919 都不同）；初始 data-theme="vscode-dark" 属遗留残留。应改用 var(--bg-app)/var(--text-primary)（theme-boot 先于 body 解析注入）。

### 15. src-tauri/src/commands.rs — Rust 设置模型
- AppearanceSettings{theme, language, ui_font_family, ui_font_size, letter_spacing, font_family, font_size, line_height, theme_overrides: Option<HashMap<String, HashMap<String,String>>> #[serde(default)]}。
- 结论：纯透传、无主题逻辑、对历史缺 theme_overrides 的配置兼容（Option+default），**保留不动**。本次改造不涉及持久化格式变更。

### 16. tests/themeTokens.test.ts + tests/themeSettings.test.ts — 既有测试
- themeTokens：注册表两套唯一配对、Notion 色值断言（#ffffff/#191919/#2383e2 等，**改造后须更新为新色板断言**）、builtin 文件↔注册表防漂移、export.css 占位。
- themeSettings：schema 校验、overrideKeyFor、resolveThemeTokenValue、hasThemeOverrides、每 token 6 位 hex。
- 另有 themeDesignTokens.test.ts（Notion 色值断言+AA 对比度）、themeMarkdown.test.ts（md-* 派生回退+对比度）、themeLoader.test.ts（文件加载/遗留迁移）。
- 结论：测试骨架健康；色值断言随新色板更新，并新增 10 类测试（见交付说明）。

### 17. scripts/verify-theme-engine.mjs（132 行）
- 6 组检查（manifest 解析/注册表/文件↔注册表/导出 CSS/md token/正文 AA 对比度）。结论：健康，随新色板更新期望值。

---

## 二、硬编码颜色普查（组件与样式表）

| 位置 | 性质 | 处置 |
| --- | --- | --- |
| src/styles/main.css :root/dark 色块 | chrome 色板（漂移源） | 构建期生成对齐注册表（P15） |
| index.html #boot-splash | 启动画面（漂移源） | 改用主题变量（P17） |
| public/theme-boot.js 垫片 | 首帧（漂移源） | 构建期生成（P16） |
| themes/builtin/*.css | 镜像（漂移源） | 构建期生成（P10） |
| src/styles/library.css | var(--ui-*, fallback) 模式 | fallback 仅兜底，保留 |
| src/styles/macos.css --macos-accent #007aff/#0a84ff | macOS 平台强调色 | 平台规范，保留并记录 |
| src/components/WorkflowCanvas/WorkflowCanvas.tsx 行 30-57 | 图图画布专用明暗色 | 画布非 chrome，保留并记录 |
| src/components/Export/{Image,WeChat}ExportDialog | 导出文档专用色 | 导出产物独立于 UI 主题，保留 |
| src/styles/{ai-palette,encoding,recycle}.css 遮罩 rgb() | 弹窗遮罩 | 统一改 var(--overlay-bg)（本次修正） |

## 三、问题清单汇总（按优先级）

1. **P1/P5 派生色不重算**：overrides 与派生 token 失配（架构级，必须修）。
2. **P15/P16/P17/P10 四套色板并存漂移**：注册表 / main.css / theme-boot / splash / builtin 镜像（必须收敛为「单一来源 + 构建期生成」）。
3. **P7/P8 Monaco 不感知 overrides**：缓存与 rules 双缺口（必须修）。
4. **P11/P12/P13/P14 设置面板体验缺口**：不即时预览、取消不回滚、system 盲区、控件不完整（必须修）。
5. **P2 code-title 三处来源**：收敛入注册表派生。
6. **P4 ThemeTerminal 未消费**：随新色板更新色值，保持预留并记录。
7. **P6 事件载荷不足**：detail 扩展或监听方自取 overrides（选后者，避免破坏既有监听）。
8. **P3 色板换代**：Notion 暖灰 → Professional Minimalism + Warm Neutral + Blue Accent（任务书给定值，微调须记录）。

## 四、改造方案（目标架构）

```
ThemeDefinition(baseVars + syntax + markdown + terminal)   ← 唯一来源 src/themes/index.ts
        │ defineTheme 内部调用
        ▼
deriveThemeVars(base, syntax, markdown, mode)              ← 纯函数派生管道（code-*/md-*/alpha/无障碍）
        │                                    │
        ▼ 运行时                              ▼ 构建期
resolveEffectiveVars(theme, overrides)      scripts/generate-theme-data.mjs
 = 基础+覆盖 → 重算派生 → 派生键覆盖回写      ├─ public/theme-boot.js（内嵌全量 vars）
        │                                    ├─ themes/builtin/{light,dark}/*.css（镜像）
        ▼                                    └─ src/styles/main.css 标记色块（:root/dark）
injectThemeVars → CSS / Monaco(缓存键含覆盖哈希) / Markdown 预览
```

- Overrides 合并规则：覆盖先落在基础键上 → 派生管道重算 → 用户对派生键（md-*/code-语法色等）的覆盖最后回写，保证「改 accent 联动 solid/on-accent，改 md-h1 不被重算冲掉」。
- 明暗 Overrides 天然按 themeId 分桶（theme_overrides[themeId]），互不影响。
- 持久化格式不变（settings.json 的 appearance.theme/theme_overrides），历史配置零迁移。
