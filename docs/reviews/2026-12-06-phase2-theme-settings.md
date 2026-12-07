# 阶段 2 复核报告 — 主题设置与 Markdown 渲染层 Token

> 日期：2026-12-06 · 阶段：2（主题设置）· 基线：阶段 1 完成后工作树（阶段 0/1/2 同树未提交）
> 上游依据：`docs/implementation/IMPLEMENTATION_ROADMAP.md` 阶段 2、`docs/architecture/REFERENCE_COMPARISON_AUDIT.md` §1.1.3/§1.5/§1.6
> 用户确认：m00734/m00735「确认结果，执行下一阶段」

---

## §0 范围界定

**阶段 2 本阶段交付单元 = 主题设置核心 + Markdown 渲染层 Token**，并吸收阶段 1 暂缓的 UX 项（预览色卡、恢复默认）。

| 交付项 | 状态 |
|---|---|
| Markdown 渲染层 Token（--md-h1..h6 / --md-link / --md-blockquote）+ Blue Topaz 标题梯度 | ✅ 已完成 |
| theme_overrides 持久化（Rust Settings + appStore + apply.ts + App.tsx） | ✅ 已完成 |
| 声明式设置 schema（themeSettings.ts，10 个叶子颜色 token） | ✅ 已完成 |
| 设置面板 ⚙ 主题设置 UI（颜色输入 + 即时预览 + 恢复默认） | ✅ 已完成（代码级，真机交互 NOT RUN） |
| 主题预览色卡（三色点） | ✅ 已完成 |
| Blue Topaz 六套配色预设 | ⏸ 暂缓（见 §5） |
| 主题导入导出 + SHA-256 校验 | ⏸ 暂缓（见 §5） |
| 导出跟随主题开关（roadmap §1.6） | ⏸ 暂缓至阶段 4（导出阶段，见 §5） |

---

## §1 完成内容

### 1.1 Markdown 渲染层 Token（Blue Topaz 标题梯度）
- `src/themes/index.ts` 新增 `export interface ThemeMarkdown { h1?..h6?; link?; blockquote? }`；`defineTheme` 增加第 9 参数 `markdown?: ThemeMarkdown`，在语法 token 派生后写入 8 个 `--md-*` 变量到 `vars`：
  - `--md-h1..h4` 缺省回落 `text-color`、`--md-h5` 回落 `text-secondary`、`--md-h6` 回落 `text-color`（与 .preview-document 基色一致）、`--md-link` 回落 `accent-color`、`--md-blockquote` 回落 `text-secondary` —— **缺省即等价既有渲染，零回归**。
- Blue Topaz 两模式传入标题梯度：light `#1e5fa8→#5a6b82`（品牌蓝→石板蓝）、dark `#6fcf97→#9fb0c8`（绿→青→蓝→紫，参考实现的签名），均对各自 bg-document ≥ 4.5:1。
- `src/styles/main.css` `.preview-document`：h1-h4 共享规则移除 `color:var(--text-color)`，各级标题改 `color:var(--md-hN, var(--text-color))`；新增 `h6` 规则；blockquote/a 分别改 `var(--md-blockquote,…)` / `var(--md-link,…)`。回退值与既有逐字一致。

### 1.2 theme_overrides 持久化链路
- **Rust**（`src-tauri/src/commands.rs`）：`AppearanceSettings` 新增 `#[serde(default)] pub theme_overrides: Option<HashMap<String, HashMap<String,String>>>`（theme id → token 名(不带--) → 值）；`Default for Settings` 构造器补 `theme_overrides: None`。旧 settings.json 无此字段 → 反序列化为 None，**向后兼容**。
- **前端类型**（`src/stores/appStore.ts`）：`Settings.appearance` 新增 `theme_overrides?: Record<string, Record<string,string>>`。
- **注入**（`src/themes/apply.ts`）：`injectThemeVars(theme, overrides?)` 以 `{...theme.vars, ...overrides}` 合并注入；`applyThemeToDocument(preference, overrides?)` 取 `overrides?.[theme.id]` 传入。overrides 可选，旧调用不变。
- **接线**（`src/App.tsx`）：主题 effect 读取 `settings.appearance.theme_overrides` 传入 `applyThemeToDocument` 并加入依赖（设置面板改动 → 新对象 → effect 重跑 → 即时预览）；`toggleThemeVariant` 同样携带 overrides。

### 1.3 声明式设置 schema
- `src/themes/themeSettings.ts`（新建）：`THEME_TOKEN_SETTINGS`（10 个叶子颜色 token：md-h1..h6、md-link、md-blockquote、code-bg、code-text，`control:'color'`）；`overrideKeyFor`（去 `--` 前缀）；`resolveThemeTokenValue`（覆盖优先，空串视为无覆盖，回落 `getThemeById(themeId).vars`）；`hasThemeOverrides`（恢复默认按钮态）。
- **设计约束**：设置面板只暴露叶子 token；`accent-solid` 等派生 token 由 `defineTheme` 从基础色板算出，覆盖 `accent-color` 本身不会联动重算派生色 → 故不暴露，避免派生色失配。

### 1.4 设置面板 UI（外观 tab）
- `src/components/Settings/SettingsPanel.tsx`：主题选择器后新增（仅具体主题，非 system）：
  - **预览色卡**：按 `currentTheme.vars` 渲染 bg-document/bg-app、text-color、accent-color 三色点。
  - **⚙ 自定义配色…** 展开区：`THEME_TOKEN_SETTINGS.map` 渲染 `<input type="color">`（值经 `resolveThemeTokenValue`），onChange → `updateThemeToken`（构建 nextOverrides → `setLocalSettings` + `applyThemeToDocument` 即时预览）。
  - **恢复默认** 按钮（`disabled={!hasThemeOverrides}`）→ `resetThemeTokens`（删除该主题覆盖 → 重应用）。
- `src/styles/settings-ui.css`：新增 `.theme-preview-swatches/.theme-swatch/.theme-settings-*/.theme-token-row/.theme-token-value/.theme-settings-reset`，全部使用语义 token（--ui-*/--surface-*/--text-*），无硬编码颜色。

---

## §2 修改文件清单（阶段 2 增量）

**新增（3）**
- `src/themes/themeSettings.ts` — 声明式 token 覆盖 schema + 解析/恢复辅助
- `tests/themeMarkdown.test.ts` — Markdown token 派生/回退/梯度/对比度（4 测试）
- `tests/themeSettings.test.ts` — schema 校验/覆盖解析/恢复/全主题 hex 完整性（6 测试）

**修改（7）**
- `src/themes/index.ts` — ThemeMarkdown 接口 + defineTheme markdown 参数 + Blue Topaz 梯度（阶段 2 增量约 +42 行；累计 +134）
- `src/themes/apply.ts` — injectThemeVars/applyThemeToDocument overrides 支持（累计 +18）
- `src/App.tsx` — 主题 effect + toggleThemeVariant 携带 overrides（+7）
- `src/stores/appStore.ts` — Settings.appearance.theme_overrides 字段（+2）
- `src/components/Settings/SettingsPanel.tsx` — ⚙ 设置 UI + 色卡 + 恢复默认（+78）
- `src/styles/main.css` — .preview-document 标题/链接/引用 --md-* 映射（+17/-）
- `src/styles/settings-ui.css` — 主题设置样式（+86）
- `src-tauri/src/commands.rs` — AppearanceSettings.theme_overrides + Default 构造器（阶段 2 增量 +5；累计 +23）

**未改动（守边界）**：Monaco/WYSIWYG 内核、文件保存、AI/MCP、legacy 12 主题 id、现有 localStorage 键、colorTokens.ts 对比度逻辑。

---

## §3 关键调用链

**Markdown token 渲染链**
```
ThemeMarkdown(index.ts)
  → defineTheme 派生 --md-h1..h6/link/blockquote 进 vars（缺省回落既有值）
  → apply.ts injectThemeVars 注入 `<html>` 行内变量
  → main.css .preview-document h1-h6/a/blockquote 消费 var(--md-*, fallback)
```

**theme_overrides 持久化链**
```
写：SettingsPanel.updateThemeToken → setLocalSettings(appearance.theme_overrides)
     + applyThemeToDocument(themeId, overrides)[即时预览]
     → 「保存」saveSettings → Rust save_settings_inner → settings.json.theme_overrides
读：get_settings → appStore settings.appearance.theme_overrides
     → App.tsx 主题 effect → applyThemeToDocument(preference, overrides)
```

**设置 UI 链**
```
SettingsPanel 外观 tab → currentTheme = getThemeById(theme)
  → 色卡（currentTheme.vars）+ THEME_TOKEN_SETTINGS.map
  → resolveThemeTokenValue(themeId, setting, overrides) → <input type=color>
  → onChange → updateThemeToken → 即时预览 + 持久化
```

---

## §4 测试与验收对照

**质量门（全绿）**
| 门 | 结果 |
|---|---|
| `node --test tests/themeSettings.test.ts` | 6/6 通过 |
| `node --test tests/themeMarkdown.test.ts` | 4/4 通过 |
| `node --test`（全量主题）themeLoader/themeTokens/themeDesignTokens | 18/18 通过 |
| `npm test`（全量） | **1049 通过 / 0 失败** |
| `npm run lint` | exit 0，无错误 |
| `npm run build`（tsc -b && vite build） | ✓ built，exit 0 |
| `cargo test` | **280 通过 / 0 失败 / 10 ignored** |
| `cargo clippy --all-targets -- -D warnings` | exit 0，无警告 |

**验收对照**
| 验收项 | 状态 |
|---|---|
| 主题设置即时预览 + 持久化 | ✅ 代码级（applyThemeToDocument 即时 + saveSettings 持久化） |
| 恢复默认 | ✅ resetThemeTokens 逻辑 + 按钮态 |
| 声明式 schema 驱动 UI | ✅ themeSettings.ts → map 渲染 |
| Markdown 标题梯度（Blue Topaz） | ✅ --md-h1..h6 + 对比度测试 |
| legacy 12 套主题零回归 | ✅ --md-* 缺省回落既有值；18 套配对/对比度测试绿 |
| colorTokens AA 对比度 | ✅ 继承（新主题沿用 defineTheme 派生） |
| 向后兼容（旧 settings.json） | ✅ theme_overrides serde(default) → None |

---

## §5 剩余风险 / 未验证

1. **设置 UI 真机交互 NOT RUN**：⚙ 展开、颜色选择器、即时预览、保存、重开生效——仅代码级 + 单元测试覆盖，未在浏览器/桌面实机点验。
2. **Rust serde 真机往返 NOT RUN**：theme_overrides 序列化/反序列化经编译 + 现有测试，但未在真实 settings.json 上验证写入/读取往返。
3. **theme_overrides 仅暴露叶子颜色 token**：排版/布局类覆盖（字号、行宽）仍走原编辑器/外观 tab，未纳入本设置区。
4. **Blue Topaz 单色板**：六套配色预设（默认/极简/牛油果/蜂蜜牛奶/榛子巧克力/秋）未实现。
5. **导入导出 + SHA-256 未实现**：主题文件式加载/分发仍缺。
6. **导出跟随主题开关未实现**（roadmap §1.6）：暂缓至阶段 4（导出阶段），届时 applyExportTemplate 注入主题 token 子集。
7. **文件式自定义主题加载运行时未实现**：注册表仍为 defineTheme 内存式，Rust 主题目录扫描属后续。
8. **工作树含阶段 0/1/2 未提交**：用户未要求提交；git diff 为三阶段累计。

---

## §6 Git diff 摘要

**tracked（累计，阶段 0+1+2）**：14 文件 +382/−33。阶段 2 主要增量：
- `src/themes/index.ts` +134（含阶段 1）、`src/styles/settings-ui.css` +86、`src/components/Settings/SettingsPanel.tsx` +78、`src/themes/apply.ts` +18、`src/styles/main.css` +17/-、`src/App.tsx` +7、`src-tauri/src/commands.rs` +23（含阶段 0）、`src/stores/appStore.ts` +2。

**untracked（新增）**：`src/themes/{schema,loader,themeSettings}.ts`、`tests/{themeLoader,themeMarkdown,themeSettings,themeTokens}.test.ts`、`themes/builtin/{ocean-blue,midnight,paper,blue-topaz}/*`（14 文件）、`docs/{architecture,implementation}/` + 三份 review md。

> 注：`src-tauri/gen/schemas/capabilities.json` 的 2 行 diff 为阶段 0 N3 capabilities 去重后的合法构建产物（cargo build 重新生成）。

---

## §7 停止门禁

阶段 2 核心（Markdown token + theme_overrides + 声明式 schema + 设置 UI + 色卡 + 恢复默认）已完成并通过全部质量门。按阶段门禁工作流在此停止，等待用户确认。

**待用户决策：**
1. 是否认可阶段 2 核心为交付单元，进入阶段 3（表格公式引擎，方案 A：源码保留公式注释 + 显示计算值）？
2. 暂缓项排期：Blue Topaz 六套预设、主题导入导出 + SHA-256 —— 并入后续主题相关阶段，还是单列？
3. 导出跟随主题开关确认归入阶段 4（导出阶段）？
