# Zeditor 主题系统只读审计报告

- 审计对象：`D:\Projects\Zeditor`（v0.7.4）
- 审计日期：2026-12-10
- 审计性质：**只读**（仅 read / grep / glob 与只读 bash，未做任何写操作或 git 变更）
- 证据规则：每条结论标注 **confirmed**（附 `file:line` 与关键代码）或 **inferred / 待验证**
- 分级：**A** 优秀 / **B** 良好 / **C** 需改进 / **D** 有缺陷 / **E** 严重

---

## 0. 执行摘要

主题引擎的**架构设计是本次审计最强的部分**：单源注册表 + 可重放派生管道 + 构建期生成器 + 运行时行内注入 + 首帧垫片，五层职责清晰、无循环依赖，且已具备运行时对比度修正能力（`accessibleSolidColor` / `accessibleTextColor`）。Monaco 缓存键、主题切换清理、`theme-switching` 帧抑制等细节显示实现者踩过坑并修好了。

问题集中在**架构之外的三条边界**：

1. **文档层三套色值互相矛盾**（`DESIGN.md` ↔ `DESIGN_TOKENS.md` ↔ `THEME_SYSTEM_DESIGN.md` ↔ 实现），四处色值无一相同。
2. **CSS 手工层未收编**：`main.css` 11522 行中，生成器只接管 2 个色板区（80 处颜色），区外仍有 **239 处手写硬编码颜色**；dark 选择器 5 种写法并存，55 处精确匹配对自定义 `-dark` 主题不生效。
3. **无障碍门禁形同虚设**：verify 脚本只算 1 组颜色对的对比度，其余 token 全无门禁；`prefers-contrast` / `forced-colors` 零适配。

> 本次实测**推翻了 3 条先前怀疑**：`injectThemeVars` 已清理残留键；语法色对比度声明实测成立（最低 4.76:1）；`terminal-*` 确认为无消费者的预留 token。详见 §5。

---

## 1. 架构总览（confirmed）

| 层 | 文件 | 职责 |
|---|---|---|
| 单源注册表 | `src/themes/index.ts` | lightBase（Clean Paper，accent `#2563EB`）/ darkBase（Midnight Slate，accent `#60A5FA`），各 27 键 + 11 语法色 |
| 派生管道 | `src/themes/index.ts` | `deriveThemeVars` / `derivedTokenKeys()` / `resolveEffectiveVars`（纯函数、可重放） |
| 对比度工具 | `src/themes/colorTokens.ts`（83 行） | `parseHex` / `contrastRatio` / `accessibleSolidColor` / `accessibleTextColor` |
| 运行时注入 | `src/themes/apply.ts` | `injectThemeVars` + `data-theme` / `colorScheme` 同步 + `zeditor-theme-change` 事件 |
| 编辑器主题 | `src/themes/monaco.ts` | `ensureMonacoTheme`（缓存键含 overrides 后缀）/ `toMonacoColor` 归一化 |
| 设置 UI | `src/themes/themeSettings.ts`、`src/components/Settings/ThemeSettingsControls.tsx` | 5 组 token 控件 |
| 校验 | `src/themes/schema.ts` | CSS 安全断言 + `MAX_THEME_FILE_BYTES` |
| 加载 | `src/themes/loader.ts` | `extractRootVars`（只认单 `:root`）、未知主题回退 |
| 内置主题包 | `themes/builtin/{light,dark}` | manifest 13 行 + 71 行纯色镜像 CSS |
| 构建期生成 | `scripts/generate-theme-data.mjs` | `replaceColorRegion` 锚点式回写 `main.css` + 产 builtin 镜像 + `public/theme-boot-data.js` |
| 首帧垫片 | `public/theme-boot.js` | `FALLBACK_THEME = 'dark'`，CSP 外链，macOS 分支见 `:41-51` |

**语法色 → 代码变量映射**：`SYNTAX_TO_CODE_VAR`，`src/themes/index.ts:150-162`（11 token → `--code-*`），Monaco 与 Markdown 预览共用同一份值。

**注入优先级**（confirmed，`docs/design/THEME_SYSTEM_DESIGN.md` §3）：行内变量 > 样式表 `:root` / `[data-theme]`。

### 1.1 主题切换清理机制（confirmed，良好实践）

```ts
// src/themes/apply.ts:47-60
let injectedVarKeys: string[] = [];

function injectThemeVars(theme: ThemeDefinition, overrides?: Record<string, string>): void {
  const root = document.documentElement;
  for (const key of injectedVarKeys) root.style.removeProperty(`--${key}`);
  const merged = resolveEffectiveVars(theme, overrides);
  injectedVarKeys = Object.keys(merged);
  for (const [key, value] of Object.entries(merged)) {
    root.style.setProperty(`--${key}`, value);
  }
}
```

切换主题前先 `removeProperty` 上一次注入的全部键，**不存在残留键问题**。`src/themes/apply.ts:79-83` 派发 `zeditor-theme-change` 并用 `requestAnimationFrame` 摘除 `theme-switching` 类，抑制切换闪烁。

### 1.2 覆盖 token 的联动重算（confirmed）

```ts
// src/themes/apply.ts:52-54（注释）
// 有效 token = 基础色板 + 用户覆盖 → 派生管道重算 → 派生键覆盖回写
//（resolveEffectiveVars，见 index.ts）。覆盖 accent-color 会联动重算
// accent-solid/on-accent/accent-text；覆盖 md-*/code-* 等叶子 token 则原样生效。
```

`src/themes/index.ts:236` `derived['tab-active-bg'] = base['bg-document'] ?? derived['tab-active-bg'];` —— 基础键被覆盖时派生键自动跟随。

---

## 2. 分级评分

| 维度 | 等级 | 依据 |
|---|---|---|
| 架构分层与单一真源 | **A** | 注册表 → 派生 → 注入 → 垫片，无循环依赖；`resolveUnknownTheme` 回退集中于一处 |
| 运行时注入正确性 | **A** | `src/themes/apply.ts:47-60` 清理残留键；`:75-86` 同步 `data-theme` / `colorScheme` / 事件 |
| 对比度修正能力 | **A** | `src/themes/colorTokens.ts:55,71` 提供 `accessibleSolidColor` / `accessibleTextColor`（AA 4.5:1 兜底） |
| 语法色可读性 | **A** | **本次实测通过**：light 最低 4.76:1，dark 最低 5.71:1，11 色全部 ≥4.5:1 |
| 系统主题跟随 | **C** | 监听逻辑分散在 3 处；`ActivityBar` 持快照不订阅（§3.1） |
| 无障碍 / 高对比度 | **D** | `prefers-contrast` / `forced-colors` 全仓 0 命中；对比度门禁只覆盖 1 组色对（§3.2） |
| 硬编码颜色治理 | **C** | `main.css` 生成器区外仍有 239 处手写颜色（§3.3） |
| CSS 选择器一致性 | **C** | dark 选择器 5 种写法，55 处精确匹配不兼容自定义 `-dark`（§3.4） |
| 设计文档一致性 | **D** | 四处色值互相矛盾，verify 项数虚标 10→6（§3.5、§3.6） |
| 导出主题联动 | **C** | 长图跟随主题正确；HTML/PDF 强制浅色**无开关**，builtin `export.css` 为空占位（§3.7） |
| 代码卫生 | **D** | 死代码 + 字符数冒充字节数（§3.8） |

---

## 3. 缺陷清单

### 3.1 系统主题监听分散 — **C**（confirmed）

`src/themes/apply.ts` 内只有一次性 `matchMedia`（`systemPrefersDark`），**无 `change` 监听**。真实监听分散在两处 `App.tsx`：

```tsx
// src/App.tsx:879-897
useEffect(() => {
  const preference = settings.appearance.theme;
  const overrides = settings.appearance.theme_overrides;
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => applyThemeToDocument(preference, overrides);
  applyTheme();
  if (preference !== 'system') {
    return () => { document.documentElement.classList.remove('theme-switching'); };
  }
  mediaQuery.addEventListener('change', applyTheme);
  return () => {
    mediaQuery.removeEventListener('change', applyTheme);
    document.documentElement.classList.remove('theme-switching');
  };
}, [settings.appearance.theme, settings.appearance.theme_overrides]);
```

```tsx
// src/App.tsx:715-746（macOS 专用）
window.addEventListener('zeditor-theme-change', applyChrome);
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
colorScheme.addEventListener('change', applyChrome);
```

**问题**：`apply.ts` 未导出一个可订阅的 `subscribeSystemTheme()`，导致每个需要"明暗"信息的组件各自 `matchMedia`。已发现一处缺陷：

```tsx
// src/components/ActivityBar/ActivityBar.tsx:39-41
const isDark = theme === 'system'
  ? window.matchMedia('(prefers-color-scheme: dark)').matches
  : theme === 'dark' || theme.endsWith('-dark');
```

`isDark` 是**渲染期快照，不订阅 `change`**。`theme === 'system'` 时系统明暗切换不会触发 ActivityBar 重渲染 → **图标可能与实际主题不同步**（待运行时验证：切换系统主题观察活动栏图标）。

**建议**：在 `src/themes/apply.ts` 导出单一 `subscribeSystemTheme(cb): () => void`，`App.tsx` 与 `ActivityBar` 均改为订阅。

### 3.2 高对比度零适配 + 对比度门禁过窄 — **D**（confirmed）

**（a）高对比度完全未适配**：对 `src` 313 个文件全量扫描 `prefers-contrast|forced-colors|contrast-more`，**0 命中**。`docs/design/DESIGN_TOKENS.md:73` 的 Do 条款只要求「尊重 `prefers-reduced-motion`」（实测 5 个 CSS 文件有 7 处 `prefers-reduced-motion`，**这一条是做到了的**），未提高对比度。

**（b）verify 脚本对比度门禁只覆盖 1 组色对**：

```js
// scripts/verify-theme-engine.mjs:102-119
// 6. 正文对比度 AA：凡 6 位 hex 的 text-color/bg-document，对比度 ≥ 4.5:1。
check('正文对比度 AA', () => {
  let checked = 0;
  for (const theme of THEMES) {
    const textVar = theme.vars['text-color'];
    const bgVar = theme.vars['bg-document'];
    if (!textVar || !bgVar) continue;
    const text = parseHex(textVar);
    const bg = parseHex(bgVar);
    if (!text || !bg) continue; // 非 6 位 hex，跳过（无法计算）
    const ratio = contrastRatio(text, bg);
    assert.ok(ratio >= 4.5, `${theme.id} 正文对比度 ${ratio.toFixed(2)}:1 < 4.5:1`);
    checked += 1;
  }
  assert.ok(checked >= 2, `参与对比度检查的主题过少（${checked}），可能颜色格式异常`);
});
```

**问题**：语法色 11 个、次级文本、边框、状态色、按钮前景等**全部无对比度门禁**；且 `if (!text || !bg) continue;` 让非 6 位 hex（rgba）**静默跳过**而非报错。

**（c）无障碍测试缺失**：`tests/` 下 7 个主题测试共约 43 个用例，**无任何对比度 / 高对比度 / dark 选择器变体测试**：

| 测试文件 | 用例数 |
|---|---|
| `tests/themeSystem.test.ts` | 10 |
| `tests/themeLoader.test.ts` | 8 |
| `tests/themeSettings.test.ts` | 6 |
| `tests/themeTokens.test.ts` | 6 |
| `tests/themeDesignTokens.test.ts` | 5 |
| `tests/themeMarkdown.test.ts` | 3 |
| `tests/exportTheme.test.ts` | ~5 |

> 补充：对比度工具 `contrastRatio` 已被 `tests/themeDesignTokens.test.ts`、`tests/themeMarkdown.test.ts`、`tests/themeSystem.test.ts` 与 `scripts/benchmark-theme-tokens.mjs` 引用，说明**测试里有对比度断言，但未纳入 CI 门禁脚本**。建议把 `verify-theme-engine.mjs` 的对比度检查扩展到全部文本类 token。

### 3.3 硬编码颜色治理 — **C**（confirmed，已按生成器边界拆分）

`src/styles/main.css` 共 **11522 行**。生成器 `replaceColorRegion` 只替换 2 个锚点区间：

| 区间 | 行范围 | 颜色数 |
|---|---|---|
| light `:root` 色板区 | `src/styles/main.css:97-133` | 7 |
| dark 色板区 | `src/styles/main.css:135-265` | 73 |
| **区外手写硬编码** | 其余全部 | **239** |

**区外高频颜色**：

| 颜色 | 次数 | 备注 |
|---|---|---|
| `#fff` | 23 | 未用 `var(--bg-document)` |
| `#ffffff` | 13 | 与 `#fff` 混用 |
| `#1e293B` | 8 | 与 dark 侧栏同值但硬编码 |
| `#000` | 6 | 纯黑 |
| `#f3f5f8` | 5 | sidebar 同值硬编码 |
| `#d9534f` | 5 | **未进 token 的野生红** |
| `#475569` | 5 | secondary-text 同值硬编码 |
| `#2563eb` | 5 | accent 同值硬编码 |
| `#1d4ed8` | 5 | brand 同值硬编码 |
| `#64748b` | 3 | muted 同值硬编码 |
| `#b43d3d` / `#ef6840` | 2 / 1 | **野生红橙，token 表中不存在** |

全仓统计：`src` 391 处、`src/styles` 361 处（`main.css` 302、`presentation.css` 26、`macos.css` 11、`workbench.css` 8、`wysiwyg.css` 5、`ai-palette.css` 3、`markmap-viewer.css` 3、`comfort.css` 1、`onboarding.css` 1、`settings-select.css` 1）。

**根因**：`docs/design/DESIGN_TOKENS.md:77` 自承「`main.css` 保留历史选择器与平台专用颜色，待按组件迁移」——**这是已知且被接受的债务**，但 239 处中至少 30 处（`#f3f5f8`/`#475569`/`#2563eb`/`#1d4ed8`/`#64748b`）与 token 值完全相同，属可直接替换的机械债务。

**建议**：先做机械替换（同值 → `var(--token)`），再处理 `#d9534f` / `#b43d3d` / `#ef6840` 这类需要新增 token 的野生色。

### 3.4 CSS 选择器一致性 — **C**（confirmed）

`src/styles/main.css` 中 `data-theme` 选择器 5 种写法并存：

| 选择器 | 出现次数 | 对自定义 `xxx-dark` 主题 |
|---|---|---|
| `[data-theme="dark"]` | **55** | ❌ 不生效 |
| `[data-theme$="dark"]` | 4 | ✅ 生效 |
| `[data-theme$="-dark"]` | 2 | ✅ 生效 |
| `[data-theme="light"]` | 3 | — |
| `[data-theme]` | 1 | — |

**问题**：55 处精确匹配对内置 `dark` 有效，但对用户导入的 `xxx-dark` 主题**不生效** → 自定义深色主题在这些规则上回退到 light 值。

**另有 `::selection` 规则重复 3 次**：`src/styles/main.css:266`、`:3771`、`:4553`，后者覆盖前者，易产生"改了不生效"的错觉。

**与设计文档矛盾**：`docs/design/THEME_SYSTEM_DESIGN.md` §3 声明「新引擎不再引入 `[data-theme]` CSS 块，全走行内变量」，但实际 `main.css` 仍有 65 处 `[data-theme]` 选择器，且文档自称 `main.css:128` 的 `[data-theme$="-dark"]` 深色块「对两套 JS 注入主题基本为死代码（仅首帧/回退有效）」。

> **待验证**：`src/styles/main.css:135-265` 的 dark 色板区若被行内变量覆盖，则该区确实只在首帧生效；但 55 处零散 `[data-theme="dark"]` 规则是否也被行内变量覆盖，需逐条判断（部分规则作用于伪元素/滚动条等行内变量无法覆盖的场景）。

### 3.5 设计文档四处色值互相矛盾 — **D**（confirmed）

| 来源 | 明亮主题主色 | 画布 | 状态 |
|---|---|---|---|
| `DESIGN.md:5-25` | `primary #356AE6` | `canvas #F7F8FA` | 声明为契约（`version: alpha`） |
| `docs/design/DESIGN_TOKENS.md:11-25` | 同 `DESIGN.md` | 同上 | 声称「令牌值以 `DESIGN.md` 与 `src/themes/` 为准」（`:3`） |
| `docs/design/DESIGN_TOKENS.md:27` | 强调 `#2383E2` | 画布 `#FFFFFF` | **同文档内自相矛盾** |
| `docs/design/THEME_SYSTEM_DESIGN.md` §4 | 强调 `#2383E2` | 画布 `#FFFFFF` | Notion 旧值 |
| **实现** `src/themes/index.ts:111,143` | accent `#2563EB` | light `#FFFFFF` / dark `#111827` | Clean Paper / Midnight Slate |

`DESIGN.md` 与实现的 **11 处色值不符**（confirmed）：

| Token | `DESIGN.md` | 实现 |
|---|---|---|
| `primary` | `#356AE6` | `#2563EB` |
| `brand` | `#173E7A` | `#1D4ED8` |
| `canvas` | `#F7F8FA` | `#F5F7FA` |
| `sidebar` | `#EEF1F5` | `#F3F5F8` |
| `ink` | `#202938` | `#1E293B` |
| `secondary-text` | `#5D6B7E` | `#475569` |
| `muted-text` | `#6B7280` | `#64748B` |
| `hairline` | `#E2E6ED` | `#DCE3EC` |
| `success` | `#249B68` | `#16803C` |
| `warning` | `#D99A24` | `#a76114` |
| `danger` | `#D94B55` | `#C24150` |

**`DESIGN.md` 并非废弃文档**（confirmed）——仍被 4 处引用：
- `docs/design/DESIGN_TOKENS.md:3`（指为机器可读契约）
- `docs/reviews/2026-12-06-phase1-theme-engine.md:186`（「**DESIGN.md 未更新**：新主题色板未写入设计契约文档（文档工作，暂缓）」——**明确承认欠账**）
- `docs/architecture/REFERENCE_COMPARISON_AUDIT.md:328`（主题 ID 语义不可破坏）
- `.design-qa/DESIGN_QA_REPORT.md:5,9`（以 `DESIGN.md` 为 design contract 源真值）

**排版契约同样漂移**：`DESIGN.md:26-30` 声明 `fontFamily: '"Microsoft YaHei", "Segoe UI", "Noto Sans CJK SC", system-ui, sans-serif'`，与 `public/theme-boot.js:41-51` 的 macOS 分支**不同源**，且 typography / rounded 契约**无任何自动化校验**。

### 3.6 verify 脚本项数虚标 — **D**（confirmed）

`docs/design/THEME_SYSTEM_DESIGN.md` §7 宣称 `scripts/verify-theme-engine.mjs` 有 **10 项**检查（"文件包解析、注册表 2 套主题、文件↔注册表 token 一致、导出 CSS 无 `@import`/`javascript:`/`script`/`url`、正文对比度 AA≥4.5、明暗配对"）。

**实测仅 6 处 `check(` 调用**（`grep -c` = 6）：

| 行 | 检查名 | 备注 |
|---|---|---|
| `:43` | `主题文件包解析：${dir}` | 循环 2 个 builtin 目录 → 2 项 |
| `:49` | `注册表含 明亮/深色 两套主题` | |
| `:65` | `文件↔注册表一致：${dir}/${mode}` | 循环内 |
| `:83` | `导出 CSS 生成` | `:85` `buildThemeExportCss(id)`、`:89` `assert.equal(buildThemeExportCss('nonexistent-theme'), null, '未知主题应返回 null')` |
| `:93` | `Markdown 渲染层 token` | |
| `:103` | `正文对比度 AA` | |

**「明暗配对」检查在脚本中不存在**。此外 `:57` 的关键 token 抽查仅 3 个：

```js
// scripts/verify-theme-engine.mjs:56-57
// 3. 文件 ↔ 注册表关键 token 一致（抽查 accent-color/text-color/bg-document，防文件与注册表漂移）。
const KEY_TOKENS = ['accent-color', 'text-color', 'bg-document'];
```

27 个基础 token 中只校验 3 个，其余 24 个在 builtin CSS 与注册表之间漂移不会被发现。退出码逻辑正确：`:132` `if (failed.length > 0) process.exit(1);`。

### 3.7 导出主题联动 — **C**（confirmed，含一处对先前结论的更正）

**Zeditor 自带文档是准确的**（先前怀疑有误，已更正）：

```
docs/guide/export.md:37
长图跟随当前明暗主题；HTML / PDF / Word / 公众号的页面是浅色，
图表固定使用浅色（Word 为白底 PNG）。
```

实现与之一致：

```tsx
// src/components/MenuBar/MenuBar.tsx:770-790
if (format !== 'word') {
  const enhanced = await enhanceExportHtml(renderMarkdown(snapshot.content), {
    mode: 'svg',
    // HTML / PDF 模板是浅色页面：图表固定用浅色，避免暗色主题下浅字落在白底上。
    theme: 'light',
    workflowViewerEnabled: settings.workflow?.render_in_preview !== false,
  });
  htmlBody = applyExportTemplate(enhanced.html, documentTitle, template);
}
```

`buildThemeExportCss` 的调用面（confirmed，全仓扫描）：

| 位置 | 用途 |
|---|---|
| `src/components/Export/exportTemplates.ts:48` | 定义 `buildThemeExportCss(themeId: string): string \| null` |
| `src/components/Export/ImageExportDialog.tsx:82` | **唯一业务调用方**（长图 / PNG） |
| `scripts/verify-theme-engine.mjs:85` | 门禁 |
| `tests/exportTheme.test.ts` | 4 个用例 |

**问题 1 — builtin `export.css` 是空占位却仍被 manifest 引用**（confirmed）：

```
themes/builtin/light/export.css（2 行）
themes/builtin/dark/export.css（2 行）
/* 主题导出 CSS：阶段 4「导出主题联动」时将注入导出 HTML/PDF 的 <style>。
   阶段 1 占位：声明式安全（不含 import 规则、外部资源、脚本执行），内容暂空。 */
```

`themes/builtin/light/manifest.json:12` 与 `themes/builtin/dark/manifest.json:12` 均为 `"export": "export.css"` → **manifest 声明的导出 CSS 实体为空**，导出联动完全依赖运行时 `buildThemeExportCss`。这与 `docs/design/THEME_SYSTEM_DESIGN.md` §6「主题联动经独立开关接入」的表述不符。

**问题 2 — HTML/PDF 强制浅色无开关**（confirmed，与 Morz 对比见 §4）。

### 3.8 代码卫生 — **D**（confirmed）

**（a）恒假死代码**：

```ts
// src/themes/schema.ts:306
if (!SETTING_CONTROLS.length) throw new Error('主题设置控件白名单为空');
```

位于 `for (const raw of value.settings)` 循环内，但 `SETTING_CONTROLS` 是模块级常量，`length` 恒大于 0 → **永远不会抛错**，是防御性代码误放位置。

**（b）字符数冒充字节数**：

```ts
// src/themes/loader.ts:65,70,75,82
assertThemeByteSize(files.manifest.length, 'manifest.json');
assertThemeByteSize(files.lightCss.length, manifest.light ?? LIGHT_CSS_FILE);
assertThemeByteSize(files.darkCss.length, manifest.dark ?? DARK_CSS_FILE);
assertThemeByteSize(files.exportCss.length, manifest.export ?? EXPORT_CSS_FILE);
```

`.length` 是 UTF-16 码元数，非字节数。中文注释/内容会让实际字节数超出（1 汉字 = 1 码元 = 3 字节）→ `MAX_THEME_FILE_BYTES` 上限可被绕过约 3 倍。`assertThemeByteSize` 这个函数名本身就是误称。

**（c）rgba token 在设置 UI 中无法编辑**（confirmed）：

```ts
// src/components/Settings/ThemeSettingsControls.tsx:12-19
function normalizeHex(value: string): string | null {
  const s = value.trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return null;
  const full = s.length === 4
    ? `#${s.slice(1).split('').map((c) => c + c).join('')}`
    : s;
  return full.toLowerCase();
}
```

只接受 3/6 位 hex → `--overlay-bg` / `--hover` / `--active` / `--selected` / `--accent-soft` / `--border-soft` 等 rgba token **无 UI 入口**。另：`normalizeHex` 统一转小写，与注册表混合大小写（`#2563EB` / `#a76114`）不同源，保存后会丢失大小写信息（功能无影响，但 diff 噪音）。

**（d）alias 冗余**（confirmed）：`--info-color` == `--accent-color`、`--text-color` == `--text-primary`、`--bg-app` 与 `--bg-shell` 语义重叠；无独立 info / 暖色强调色。

**（e）`withAlpha` 静默透传**（confirmed）：

```ts
// src/themes/index.ts:198-208
function withAlpha(hex: string, alpha: number): string {
  const value = hex.trim();
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  if (!match) return value;   // ← 非 6 位 hex 原样返回，不报错
  ...
}
```

若基础色被误设为 `rgba()` 或 3 位 hex，派生 alpha token 会静默变成非法 CSS 值。同理 `src/themes/colorTokens.ts:33` `mixColors` 对非 hex「原样返回 first」。

### 3.9 主题包语义耦合 — **B**（confirmed）

`src/themes/loader.ts:68-77` 的 `extractRootVars` **只认单 `:root` 块**：

```ts
varsByMode.light = extractRootVars(files.lightCss);
varsByMode.dark = extractRootVars(files.darkCss);
```

而 `themes/builtin/{light,dark}` 的镜像 CSS 恰好是「单 `:root` + 71 行纯色」结构 → **加载器与内置主题包存在隐式格式契约**，但该契约未在 manifest schema 中声明。自定义主题若用 `:root` + `[data-theme="dark"]` 双块写法，dark 块会被静默丢弃。

> **待验证**：这是刻意约束（保证声明式安全）还是历史遗留。建议在 `docs/design/THEME_SYSTEM_DESIGN.md` 明确写出「主题包 CSS 只允许单 `:root`」。

---

## 4. 与 Morz `export.md` 对照

> 对照源：`D:/Temp/zeditor-morz-refs/Morz/docs/manual/export.md`（6443 B，**位于 Zeditor 仓库之外**）。Zeditor 侧仅存 `docs/guide/export.md`。

### 4.1 主题相关能力差距

| 能力 | Morz | Zeditor | 结论 |
|---|---|---|---|
| **HTML/PDF 主题开关** | 「设置 › 导出」有开关 **「HTML 与 PDF 使用当前主题」**，关掉则用素色排版 | `src/components/MenuBar/MenuBar.tsx:779-780` **硬编码 `theme: 'light'`**，无开关 | **Zeditor 缺失（B/C）**——用户无法导出深色 HTML/PDF |
| 长图主题跟随 | 跟随当前主题 | 跟随当前主题底色（`docs/guide/export.md:84`） | ✅ 一致 |
| 长图宽度档位 | 阅读版 920 / 手机 430 | 无（5 种画布比例） | Zeditor 缺档位 |
| 长图超长分页 | 每张 ≤ ~6000 CSS px，多张打包 `标题-images.zip`（`标题-1.png`…） | 未取证到分页 | **待验证** |
| 品牌行明暗切换 | 完整字标 / M 字标，都按明暗切换 | 未取证 | 待验证 |
| 选区分享卡片 | 右键「分享为图片」生成带主题的卡片并复制 PNG | 未取证 | 待验证 |
| 导出分辨率 | DPR 桌面 2x / 手机 1.5x | 2 倍分辨率 | Zeditor 简化 |
| 本地图片内嵌 | data URL | 未取证 | 待验证 |
| HTML 变体 | 「HTML」+「HTML（无样式）」+「复制为 HTML 代码」 | 6 个原创公众号主题（翡翠指南/朱砂论述/石墨刊读/留白随笔/琥珀便签/橄榄书页，`docs/guide/export.md:100`） | Zeditor 差异化更强 |
| 图表主题 | — | 固定浅色内联 PNG（`docs/guide/export.md:103`；`MenuBar.tsx:779-780` `theme: 'light'`） | ✅ 策略一致 |
| 发布为静态站 | 全工作区全部 Markdown → `index.html` + `assets/style.css` + 搜索索引；`[[wikilink]]` / `[text](notes/b.md)` 改写为 `.html`，找不到目标降级为不可点文字 | **未取证** | 待验证 |

### 4.2 值得借鉴的 Morz 细节

- **PDF**：`[TOC]` 自动填**真实页码**带点线引导；书签按 H1 → H2 → H3 分层；中文标题写 UTF-16BE 不乱码；macOS / Linux 走系统打印（**无书签**，平台差异在文档中明确标注）。
- **Word**：真标题样式（Word 导航窗格可见 H1–H6）、块级公式转图片、行内公式保留 TeX、任务列表 ☑/☐、嵌套列表重新编号。
- **平台差异表格化**：Morz 在手册中用「平台 × 能力」表格明确标注缺失能力，Zeditor `docs/guide/export.md` 未见同类表格。

### 4.3 对照结论

Zeditor 的主题系统在**架构**上明显强于 Morz 手册所描述的实现（Morz 无 token 体系描述），但在**导出可配置性**上弱于 Morz：Morz 把「HTML/PDF 是否跟随主题」做成用户开关，Zeditor 硬编码。考虑到 Zeditor 已有 `theme_overrides` 的 token 覆盖能力，**导出时是否也应用 overrides** 同样值得确认（`ImageExportDialog.tsx:82` 传入的是 `theme` id，未见 overrides）。

---

## 5. 本次实测推翻的先前怀疑（重要）

| # | 先前怀疑 | 实测结果 | 证据 |
|---|---|---|---|
| 1 | `injectThemeVars` 未清理旧主题残留键 | **不成立**——`src/themes/apply.ts:47-51` 明确记录 `injectedVarKeys` 并在注入前 `removeProperty` 全部旧键 | `src/themes/apply.ts:47-60` |
| 2 | `src/themes/index.ts:183-186` 声称语法色对画布 ≥4.5:1 未实测 | **声明成立**——按 WCAG 相对亮度公式实测：light vs `#FFFFFF` 最低 **4.76:1**（`#64748B` comment）；dark vs `#111827` 最低 **6.92:1**；dark vs `#1E293B` 最低 **5.71:1**；11 色在 3 种背景上**全部 ≥4.5:1，0 失败** | 见 §6 复算脚本 |
| 3 | `terminal-*` token 消费者不明 | **确认无消费者**——`grep -rn "terminal-" src`（排除 `src/themes/index.ts`）**0 命中**；`src/themes/index.ts:320-321` 注释自承「当前无终端组件消费（预留 token）」 | 全仓扫描 |

**修正后的语法色对比度明细**（light，最小值）：

```
LIGHT vs #FFFFFF: min=4.76  fails=0/11
DARK  vs #111827: min=6.92  fails=0/11
DARK  vs #1E293B: min=5.71  fails=0/11
```

---

## 6. 复算脚本（可复现，验证 §5 第 2 条）

```js
// node /tmp/contrast.mjs
const L=h=>{const v=parseInt(h.slice(1),16);const c=[(v>>16)&255,(v>>8)&255,v&255]
  .map(x=>{x/=255;return x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4});
  return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]};
const R=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
const LS={keyword:'#1D4ED8',string:'#15803D',comment:'#64748B',number:'#B45309',
  operator:'#475569',function:'#7C3AED',variable:'#BE123C',type:'#0F766E',
  tag:'#0E7490',attribute:'#A16207',regexp:'#9F1239'};
const DS={keyword:'#93C5FD',string:'#86EFAC',comment:'#94A3B8',number:'#FCD34D',
  operator:'#CBD5E1',function:'#C4B5FD',variable:'#FCA5A5',type:'#5EEAD4',
  tag:'#67E8F9',attribute:'#F0ABFC',regexp:'#FDBA74'};
// 背景取自 src/themes/index.ts:111 ('bg-document': '#FFFFFF') 与 :143 ('#111827')
```

语法色取值：`src/themes/index.ts:187-196`（`LIGHT_SYNTAX` / `DARK_SYNTAX`）；画布取值：`src/themes/index.ts:111`、`:143`。

---

## 7. 优先级建议

### P0（正确性 / 用户可见）

1. **`ActivityBar` 明暗图标不同步**（§3.1）——`src/components/ActivityBar/ActivityBar.tsx:39-41` 改为订阅系统主题变化。
2. **55 处 `[data-theme="dark"]` 不兼容自定义 `-dark` 主题**（§3.4）——批量改为 `[data-theme$="-dark"]` 或统一 `:is()` 写法。
3. **`assertThemeByteSize` 用字符数冒充字节数**（§3.8b）——`src/themes/loader.ts:65,70,75,82` 改用 `new TextEncoder().encode(s).length`。
4. **`withAlpha` / `mixColors` 对非 hex 静默透传**（§3.8e）——改为抛错或显式告警，避免派生 token 静默非法。

### P1（无障碍 / 契约一致性）

5. **扩展对比度门禁**（§3.2b）——`scripts/verify-theme-engine.mjs:103` 从 1 组色对扩展到全部文本类 token（语法色 11 + 次级文本 + 状态前景）；非 6 位 hex 从 `continue` 改为显式失败。
6. **高对比度适配**（§3.2a）——至少为焦点环、选中态、边框增加 `@media (prefers-contrast: more)` 与 `@media (forced-colors: active)` 分支。
7. **统一设计文档色值**（§3.5）——以实现为准重写 `DESIGN.md:5-25`，同步 `docs/design/DESIGN_TOKENS.md:27` 与 `docs/design/THEME_SYSTEM_DESIGN.md` §4；补齐 `docs/reviews/2026-12-06-phase1-theme-engine.md:186` 承认的欠账。
8. **修正 verify 项数虚标**（§3.6）——`docs/design/THEME_SYSTEM_DESIGN.md` §7 从「10 项」改为实际的 6 项，或补齐缺失的「明暗配对」检查；`KEY_TOKENS` 从 3 个扩到全部 27 个基础 token。

### P2（债务清理 / 功能增强）

9. **机械替换同值硬编码**（§3.3）——30 处与 token 同值的颜色改 `var(--token)`；野生色 `#d9534f` / `#b43d3d` / `#ef6840` 决定收编或删除。
10. **HTML/PDF 主题开关**（§3.7、§4.1）——参照 Morz 增加「HTML 与 PDF 使用当前主题」设置项；顺带确认导出是否应用 `theme_overrides`。
11. **删除死代码**（§3.8a）——`src/themes/schema.ts:306`。
12. **rgba token 设置入口**（§3.8c）——`ThemeSettingsControls.tsx` 支持 alpha 或明确标注"由基础色派生，不可单独编辑"。
13. **builtin `export.css` 决策**（§3.7）——补内容或从 manifest 移除 `export` 字段。
14. **清理 alias 冗余**（§3.8d）——评估 `--info-color` / `--text-color` / `--bg-app` / `--bg-shell` 是否可合并。

---

## 8. 未取证 / 待验证清单

| # | 事项 | 状态 | 建议验证方式 |
|---|---|---|---|
| 1 | 长图超长分页、品牌行明暗、选区分享卡片（Morz 有，Zeditor 未知） | 未取证 | 查 `src/components/Export/` 全部文件 |
| 2 | 「发布为静态站」Zeditor 侧是否有对应能力 | 未取证 | `grep -rn "静态站\|publishSite" src` |
| 3 | 导出长图是否应用 `theme_overrides` | 未取证 | 读 `ImageExportDialog.tsx:70-95` 完整上下文 |
| 4 | 55 处 `[data-theme="dark"]` 是否被行内变量覆盖（伪元素/滚动条等场景无法覆盖） | 待验证 | 逐条判断规则是否作用于 `::before`/`::-webkit-scrollbar` |
| 5 | `DESIGN.md` 是否有废弃计划 | 待验证 | 查 git log / 近期 review 文档 |
| 6 | `extractRootVars` 单 `:root` 约束是刻意还是遗留 | 待验证 | 查 `docs/design/THEME_SYSTEM_DESIGN.md` 是否明文规定 |
| 7 | ActivityBar 图标实际不同步（运行时表现） | 待验证 | 实机：系统主题设为自动 → 手动切换明暗 → 观察活动栏图标 |
| 8 | Morz `export.md` 不在 Zeditor 仓库内 | 已确认 | 引用时注明外部路径 `D:/Temp/zeditor-morz-refs/Morz/docs/manual/export.md` |

---

## 9. 审计方法与边界

- **只读**：全程仅用 `read` / `grep` / `glob` 与只读 bash（`sed` / `grep` / `wc` / `cat` / `ls` / `node` 计算），**未修改任何文件，未执行任何 git 变更**。
- **证据格式**：每条 confirmed 结论附 `file:line` 与关键代码片段；不确定项标 inferred / 待验证。
- **对比度复算**：独立实现 WCAG 2.x 相对亮度公式（未复用仓库代码），结果见 §5、§6。
- **扫描范围**：`src` 313 个文件全量；`src/styles` 18 个 CSS 文件全量；`tests/` 7 个主题测试文件；`scripts/verify-theme-engine.mjs` 全文（132 行）。
- **一处工具陷阱记录**：`ops_grep` 对 `src` 加 `glob: ["**/*.{ts,tsx,css}"]` 会使全部文件被 pattern 跳过而返回 0 命中；必须省略 `glob` 才是有效全量扫描。
