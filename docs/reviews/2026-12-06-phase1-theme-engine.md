# 阶段 1 复核报告：主题引擎基础（Theme Engine Foundation）

- 日期：2026-12-06
- 范围：Zeditor 对标 Morz 升级 · P0 主题系统
- 前置：阶段 0（安全修复包）已完成，见 `docs/reviews/2026-12-06-phase0-security-fixes.md`
- 依据：`docs/implementation/IMPLEMENTATION_ROADMAP.md` 阶段 1、`docs/architecture/MORZ_COMPARISON_AUDIT.md` §7 第一阶段文件清单
- 用户确认：按 12 阶段顺序执行（m00300/m00301）、进入阶段 1（m00461）

---

## 0. 阶段范围与本阶段实际交付

路线图阶段 1 原范围：loader/schema + 四套旗舰主题文件 + theme-boot 白名单扩展 + 导出跟随主题开关 + 主题预览卡 + 恢复默认（约 11–17 人日）。

**本阶段交付（引擎基础层，全部经测试验证）：**

1. 主题声明式契约层 `schema.ts`（manifest 校验 + CSS 安全断言 + 设置 schema 校验）
2. 纯函数加载层 `loader.ts`（`:root` 变量提取 / 文件包解析 / 未知主题回退）
3. 四套旗舰主题文件（ocean-blue / midnight / paper / blue-topaz，含明暗配对）
4. 注册表扩展：`index.ts` 新增 6 套 `ThemeDefinition`（12 → 18）
5. `apply.ts` 回退逻辑集中到 `loader.resolveUnknownTheme`（单一来源）
6. `theme-boot.js` 首帧白名单扩展 + midnight 首帧暗色垫片（修首帧色差）
7. 三个测试文件（themeLoader / themeTokens / themeDesignTokens）

**本阶段暂缓（属阶段 2「主题设置面板 / 文件式加载」自然范畴，理由见 §5）：**

- 导出跟随主题开关（exportTemplates「应用当前主题 token」选项 + MenuBar 接入）
- 主题预览卡（SettingsPanel 主题选择器色点）
- 恢复默认按钮 + 主题设置 ⚙ UI + theme_overrides 存储结构
- 主题文件式自定义加载接入运行时（Rust 目录扫描 commands.rs scan）
- Blue Topaz 标题梯度 `--md-h1..--md-h6` token + 多套配色预设 + 背景渐变
- 主题导入/导出 + SHA-256 校验
- DESIGN.md 文档更新

> 暂缓项均为 UX/设置面板层，依赖阶段 2 的设置面板基础设施；在缺少设置面板时单独实现会触碰 SettingsPanel.tsx（2086 行）与 MenuBar.tsx（1310 行）两个大文件且无配套 UI 落点，风险与收益不匹配。引擎基础是它们的前置，已稳固交付。

---

## 1. 完成内容

### 1.1 声明式契约层 `src/themes/schema.ts`（新增，355 行）

镜像 `pluginManifest.ts` 的防御式校验哲学（中文错误消息、显式拒绝、白名单）：

- `parseThemeManifest(source)`：JSON 解析 + 校验。拒绝 `FORBIDDEN_MANIFEST_KEYS = ['code','script','entrypoint','module','url']`（声明式主题禁止可执行入口/远程加载）；`id` 须匹配 `/^[a-z0-9][a-z0-9._-]{0,80}$/`；`version` 须匹配 semver；`modes` 非空且仅 `light`/`dark`；`partner`/`base` 须为合法主题 id；`light`/`dark`/`export` 文件名经 `readRelativeFileName` 拒绝 `..`、`/`、`\`、盘符（防路径穿越）。
- `assertThemeByteSize(bytes, label)`：拒绝负值/NaN/超过 `MAX_THEME_FILE_BYTES = 2MB`。
- `assertThemeCssSafe(css)`：拒绝 `FORBIDDEN_CSS_PATTERNS = [@import\b, expression(, javascript:, vbscript:]`；`url()` 仅放行 `data:image/(png|jpeg|gif|webp|svg+xml)` 与 `data:font/(woff2?|ttf|otf|eot)` 且 ≤ `MAX_THEME_RESOURCE_BYTES = 12MB`，拒绝外部/相对引用（声明式主题禁远程资源）；空引用/`#` 锚点放行。
- `parseThemeSettingsSchema(source)`：设置项声明 schema（阶段 2 设置面板用）。`control` 白名单 `heading/color/number/slider/text/toggle/select`；`tokens` 须匹配 `/^--[a-z0-9-]+$/`；`id` 唯一；`min/max/step` 须有限数值；`options` 为 `{label,value}`。

### 1.2 纯函数加载层 `src/themes/loader.ts`（新增，105 行）

纯函数、依赖注入、**不 import `index.ts` 运行时、无 DOM、无 vite `?raw`**（node --test 可直接测试）：

- `extractRootVars(css)`：仅扫描 `:root{...}` 块，提取 `--key: value`，键去 `--` 前缀。
- `parseThemeFiles(files)`：`parseThemeManifest` + 逐文件 `assertThemeByteSize`/`assertThemeCssSafe`；按 manifest 的 `light`/`dark`/`export` 文件名标注 CSS 内容；校验声明的每个 mode 都有对应 CSS，否则抛错。返回 `ThemeFileBundle{manifest, varsByMode, exportCss?}`。
- `resolveUnknownTheme(preference, fallbackLight, fallbackDark)`：`endsWith('-light') ? light : dark`，与 `apply.ts` 既有遗留主题迁移语义一致（防回归），回退逻辑集中为单一来源。

### 1.3 四套旗舰主题文件（新增，`themes/builtin/`）

| 主题 | 模式 | 色板签名 | manifest |
|---|---|---|---|
| ocean-blue | light（partner=midnight） | 主窗口 #F7F8FA / 编辑区 #FFFFFF / 品牌 #173E7A / 交互 #356AE6 / 正文 #202938 | `modes=[light]` `light=light.css` |
| midnight | dark（partner=ocean-blue） | 主窗口 #171B22 / 侧栏 #1D232D / 编辑区 #202733 / 交互 #6EA8FE / 正文 #E6EBF2 | `modes=[dark]` `dark=dark.css` |
| paper | light+dark | 纸张暖色 #F4F0E6/#FBF9F4/强调 #A53F2B/正文 #302D29 | `modes=[light,dark]` 双 CSS |
| blue-topaz | light+dark | 宝石蓝 #F5F7FB/#FFFFFF/强调 #2F7FD1/正文 #1E2A3A | `modes=[light,dark]` 双 CSS |

每套含 `manifest.json` + 模式 CSS（`:root` 声明 21 个核心语义 token）+ `export.css`（阶段 4 导出联动占位）。ocean-blue/midnight 的 `vars={}` 直接复用 `lightBase`/`darkBase`（旗舰对），paper/blue-topaz 内联自定义色板。

### 1.4 注册表扩展 `src/themes/index.ts`（修改，+92 行）

- 新增 `LIGHT_SYNTAX`/`DARK_SYNTAX` 常量（提取自 vscode-light/vscode-dark 的 11 token 语法色，供新主题复用）。
- `THEMES` 数组末尾新增 6 个 `defineTheme`：`ocean-blue`(light,partner=midnight)、`midnight`(dark,partner=ocean-blue)、`paper`(light,partner=paper-dark)、`paper-dark`(dark,partner=paper)、`blue-topaz`(light,partner=blue-topaz-dark)、`blue-topaz-dark`(dark,partner=blue-topaz)。注册表 12 → 18 套。
- 每个 `defineTheme` 经 `accessibleSolidColor`/`accessibleTextColor` 自动派生 AA 对比度安全的前景色（复用既有 `colorTokens.ts`）。

### 1.5 `apply.ts` 回退集中（修改，4 行）

`resolveThemePreference` 末行回退改为调用 `loader.resolveUnknownTheme(preference, DEFAULT_LIGHT_THEME_ID, DEFAULT_DARK_THEME_ID).id`。新 6 id 已入 `THEME_MAP` 直接命中，回退仅对未知/遗留 id 生效（行为等价）。

### 1.6 首帧防闪 `public/theme-boot.js`（修改，+22 行）

- `validThemes` 白名单 += 6 新 id（原仅 2 套旗舰）。
- 新增 `darkExtra = Set(['midnight'])` + `isDarkTheme(id) = endsWith('-dark') || darkExtra.has(id)`——**midnight 不以 `-dark` 结尾**，原 `endsWith('-dark')` 判暗会误判为 light。
- **midnight 首帧暗色垫片**：midnight 不匹配 `main.css` 的 `[data-theme$="-dark"]` 暗色覆盖块，React 挂载前会先渲染 `:root` 浅色默认造成闪白。对 midnight 注入 6 个暗色关键变量（`--bg-app/--bg-document/--bg-panel/--bg-shell/--text-color/--accent-color`）兜底（行内变量优先级高于 `:root`）；React 挂载后 `apply.ts` 注入完整 midnight 变量覆盖此垫片。
- light 主题（ocean-blue/paper/blue-topaz）首帧靠 `:root` 浅色默认 ≈ 正确；paper-dark/blue-topaz-dark 以 `-dark` 结尾，`[data-theme$="-dark"]` CSS 正常匹配。

---

## 2. 修改文件清单

**新增（10 项）：**

- `src/themes/schema.ts`（355 行）
- `src/themes/loader.ts`（105 行）
- `themes/builtin/ocean-blue/{manifest.json, light.css, export.css}`
- `themes/builtin/midnight/{manifest.json, dark.css, export.css}`
- `themes/builtin/paper/{manifest.json, light.css, dark.css, export.css}`
- `themes/builtin/blue-topaz/{manifest.json, light.css, dark.css, export.css}`
- `tests/themeLoader.test.ts`（8 测试）
- `tests/themeTokens.test.ts`（5 测试）

**修改（4 项，本阶段）：**

- `src/themes/index.ts`（+92：LIGHT_SYNTAX/DARK_SYNTAX + 6 defineTheme）
- `src/themes/apply.ts`（4：接入 resolveUnknownTheme）
- `public/theme-boot.js`（+22：validThemes + darkExtra + midnight 垫片）
- `tests/themeDesignTokens.test.ts`（14：12 → 18 套断言）

**同工作树未提交（阶段 0 遗留）：** `src-tauri/src/commands.rs`、`src-tauri/src/mcp/clients.rs`、`src-tauri/src/mcp/mod.rs`、`src-tauri/capabilities/default.json`、`src-tauri/gen/schemas/capabilities.json`（N3 去重后的构建产物）。

---

## 3. 关键函数调用链

**主题应用（运行时，既有管道 + 本阶段扩展）：**

```
applyThemeToDocument(preference)              [apply.ts:61]
  → resolveThemePreference(preference)        [apply.ts:29]
      → THEME_MAP.has(preference) ? 直通        （新 6 id 命中）
      → resolveUnknownTheme(...)               [loader.ts]（未知/遗留 id 回退）
  → getThemeById(id)                          [index.ts:544]
  → injectThemeVars(theme)                    [apply.ts:47]  行内注入 --key（优先级高于样式表）
  → setAttribute('data-theme') + colorScheme
  → dispatchEvent('zeditor-theme-change')     → Editor/Preview/Markmap/Workflow 监听重渲染
  → Monaco ensureMonacoTheme                  [monaco.ts:241]（syntax 11 token → ~70 编辑器色键）
```

**首帧（构建产物 dist/theme-boot.js，CSP 禁 inline）：**

```
读 localStorage → preference
  → validThemes 白名单（含 6 新 id）
  → isDarkTheme = endsWith('-dark') || darkExtra.has(id)
  → setAttribute('data-theme') + colorScheme
  → midnight 注入 6 暗色变量垫片（修首帧闪白）
  → React 挂载后 apply.ts 注入完整主题覆盖垫片
```

**主题文件校验（测试期，fs 读取 → 纯函数）：**

```
readTheme(dir)  [fs.readFileSync manifest+css]
  → parseThemeFiles(files)                    [loader.ts]
      → parseThemeManifest + assertThemeByteSize + assertThemeCssSafe
      → extractRootVars(lightCss/darkCss)
  → 断言 varsByMode ⊆ getThemeById(registryId).vars 且色值一致（normColor 归一化）
```

---

## 4. 测试用例与执行结果

| 门禁 | 命令 | 结果 |
|---|---|---|
| 主题测试 | `node --test tests/themeLoader.test.ts tests/themeTokens.test.ts tests/themeDesignTokens.test.ts` | **18/18 通过** |
| 全量前端测试 | `npm test` | **1039 通过 / 0 失败**（原 1026 + 新增 13） |
| Lint | `npm run lint`（eslint .） | **exit 0，无错误** |
| 构建 | `npm run build`（tsc -b && vite build） | **exit 0，built in 2.37s** |
| Rust | — | 不受影响（本阶段纯前端 + 主题文件） |

**测试覆盖：**

- `themeLoader.test.ts`（8）：4 主题可解析、modes 断言、extractRootVars、resolveUnknownTheme 回退、manifest 拒可执行键/非法 id/版本/modes/路径穿越、CSS 安全断言（拒 @import/expression/javascript/vbscript/外部 url/相对 url，放行 data:image+font）、assertThemeByteSize、parseThemeSettingsSchema。
- `themeTokens.test.ts`（5）：18 套 id 唯一 + 明暗配对对称互补、ocean-blue/midnight vars={} 等于旗舰基色、**文件色板 ↔ 注册表一致性防漂移**、每主题每模式含核心 token、4 主题均有 export.css。
- `themeDesignTokens.test.ts`（5，更新）：18 套断言（原 12 套 + 6 新套）、旗舰浅色/深色语义配色、实心强调按钮前景 AA、强调/状态文字可读、UI 次级/弱化文字侧栏 AA（遍历 THEMES 自动覆盖新主题）。

**验收对照（路线图阶段 1）：**

| 验收项 | 状态 |
|---|---|
| 四套主题在 UI/Monaco/预览一致 | ✅ 经注册表 + token 管道 + 对比度测试（导出一致暂缓，见 §5） |
| legacy 12 套不回归 | ✅ 1039 测试全绿，12 套 id/色值/语法未动 |
| 明暗切换无首帧色差 | ✅ 代码级修复（midnight 垫片 + darkExtra）；**真机/浏览器未实测 → NOT RUN** |
| themeLoader/themeTokens 测试通过 | ✅ 18/18 |

---

## 5. 剩余风险与未验证项

1. **首帧垫片真机未验证（NOT RUN）**：midnight 垫片为代码级修复，未在真实 Tauri 窗口/浏览器实测首帧。paper-dark/blue-topaz-dark 靠 `[data-theme$="-dark"]` CSS 匹配、light 主题靠 `:root` 默认，理论正确但未实机确认。
2. **主题文件目前是"规范产物"**：运行时仍走 `index.ts` 注册表（`defineTheme`），`loader` 仅做解析/校验/一致性测试，**尚未接入运行时文件加载**。文件式自定义主题加载（Rust 目录扫描 + 设置 UI）属阶段 2。
3. **导出主题联动未实现**：`exportTemplates.ts` 仍用硬编码色（9 套版式模板），"应用当前主题 token"开关暂缓（阶段 4 导出体系 / 阶段 2 设置面板）。故验收"导出一致"未达成。
4. **主题预览卡 / 恢复默认 / 设置 ⚙ UI 未实现**：暂缓至阶段 2（依赖设置面板基础设施）。
5. **Blue Topaz 为单一强调色板**：标题梯度 `--md-h1..--md-h6`、多套配色预设、背景渐变暂缓（阶段 2）。
6. **assertThemeCssSafe 保守扫描注释**：正则不识别 CSS 注释，注释含 `@import` 等字面量会误拒（本阶段已遇到并改写占位注释规避）。阶段 1 接受此保守行为，阶段 2 可加注释剥离。
7. **DESIGN.md 未更新**：新主题色板未写入设计契约文档（文档工作，暂缓）。
8. **阶段 0 + 阶段 1 同工作树未提交**：用户未要求提交；两阶段变更并存，`gen/schemas/capabilities.json` 为 N3 去重后的合法构建产物。

---

## 6. Git diff 摘要

```
9 个 tracked 文件修改（+146 / −18）：
  public/theme-boot.js                    +22   （阶段 1）
  src/themes/index.ts                     +92   （阶段 1）
  src/themes/apply.ts                     4     （阶段 1）
  tests/themeDesignTokens.test.ts         14    （阶段 1）
  src-tauri/src/commands.rs               +18   （阶段 0 S1）
  src-tauri/src/mcp/clients.rs            4     （阶段 0 S3）
  src-tauri/src/mcp/mod.rs                +3    （阶段 0 S3）
  src-tauri/capabilities/default.json     −5    （阶段 0 N3）
  src-tauri/gen/schemas/capabilities.json 2     （N3 去重后构建产物）

10 项 untracked：
  src/themes/{schema.ts, loader.ts}
  themes/builtin/{ocean-blue, midnight, paper, blue-topaz}/
  tests/{themeLoader.test.ts, themeTokens.test.ts}
  docs/architecture/  docs/implementation/
  docs/reviews/2026-12-04-rust-architecture-audit.md
  docs/reviews/2026-12-06-phase0-security-fixes.md
```

---

## 7. 判定：是否允许进入下一阶段

**阶段 1 引擎基础层验收标准已达成：**

- ✅ 四套主题文件 ↔ 注册表 ↔ 对比度三层一致（themeTokens 防漂移测试）
- ✅ legacy 12 套零回归（1039 测试全绿）
- ✅ midnight 首帧色差代码级修复（darkExtra + 垫片）
- ✅ themeLoader / themeTokens / themeDesignTokens 18/18 通过
- ✅ lint / build / tsc 全绿

**未达成项（如实标注）：** 导出主题联动、主题预览卡、恢复默认、设置 ⚙ UI、文件式加载运行时接入——均暂缓至阶段 2（UX/设置面板层，依赖阶段 2 基础设施）。

**停止门禁：在此停止，等待用户确认。** 请决策：

1. 是否认可"引擎基础层"作为阶段 1 的交付单元？
2. 暂缓的 UX 项（导出开关/预览卡/恢复默认/设置面板）是并入阶段 2 一起推进，还是现在补做？
3. 阶段 0 的 6 项记录待办（S1-full/S2/S4/N1/N2/N3-fs）是否纳入后续排期？

确认后再进入阶段 2。
