# Zeditor 主题系统设计（Theme Engine）

> 阶段 11 文档收尾。实现细节以 `docs/reviews/2026-12-06-phase1-theme-engine.md`、`phase2-theme-settings.md` 为准；本文是设计契约汇总。

## 1. 设计原则

1. **底座保留 + 外围补齐**：现有 `src/themes/{index,apply,colorTokens,monaco}.ts` 注入管道成熟（38 base token + 11 syntax 派生 `--code-*` + 对比度自动派生），不推倒重写；新增「主题作为用户资产」外围——文件格式、加载器、每主题设置、导出联动、分发校验。
2. **稳定 ID 锚点**：主题以 `manifest.id` 为持久化锚点（借鉴参考实现）；文件夹改名不失联。历史 id 按 `-light`/`-dark` 后缀迁移到旗舰（`apply.ts:29-36` 既有先例）。
3. **单一 Token 体系**：全应用只有一层语义 Token，UI/编辑器/预览/导出共享；禁止维护两套主题 Token。
4. **零 JS 执行面**：主题包只含 CSS/JSON，导入时格式校验 + SHA-256，禁止任意 JS（CSP 友好）。
5. **向后兼容**：遗留主题 id 通过映射自动迁移到 `light`/`dark`；`settings.json` 扩展字段全可选；旧版读新配置不报错。

## 2. 主题文件格式

```
themes/
  builtin/
    light/        { manifest.json, light.css, export.css }
    dark/         { manifest.json, dark.css,  export.css }
  custom/         # 用户导入主题，同构
```

`manifest.json` 字段：`id`（稳定锚点）、`name`、`version`、`author`、`description`、`modes`（light/dark）、`light`/`dark`（CSS 文件名）、`export`（导出 CSS）、`preview`（预览色板）、`compatibility`。加载器 `src/themes/loader.ts` + `schema.ts` 解析校验；损坏回退旗舰并记录日志。

## 3. Token 分层（单一体系）

| 层 | 落点 | 说明 |
| --- | --- | --- |
| 主题语义层 | JS 行内注入 `<html>`（`apply.ts:47-54`） | ~38 base token（`bg-app`/`text-primary`/`accent-color`/`code-bg`…）+ `colorTokens.ts` 派生（`accent-solid`/`on-accent`/`*-text`，自动保证 AA 4.5:1） |
| 别名层 | `main.css:8` `:root` | `--accent: var(--accent-color)` 等，主题只覆盖源变量即全局生效 |
| 工作台契约层 | `workbench.css` 81 个 `--ui-*` | `--ui-bg-*`/`--ui-text-*`/`--ui-border-*`/`--ui-accent`/`--radius-*`/`--space-*`/`--shadow-*`，2026-11-28 升级确立的「唯一 `--ui-*` 语义契约」 |
| Markdown 层 | `--md-h1`..`--md-h6` | 由主题 markdown token 扩展（`index.ts` 可定义标题梯度，缺省按强调色派生） |
| 语法层 | `SYNTAX_TO_CODE_VAR`（`index.ts:150-162`） | 11 syntax token 派生 `--code-*`，保证 Monaco 与预览语法色永不漂移 |

**注入优先级**：行内变量 > 样式表 `:root`/`[data-theme]`。`main.css:128` 的 `[data-theme$="-dark"]` 深色块对 两套 JS 注入主题基本为死代码（仅首帧/回退有效）——新引擎不再引入 `[data-theme]` CSS 块，全走行内变量。

## 4. 明亮 / 深色两套主题

| id | 模式 | 关键色值 |
| --- | --- | --- |
| `light`（默认明亮） | light | 画布 `#FFFFFF`、侧栏/面板 `#F2F4F7` / `#F8F9FB`、正文 `#1E293B`、次文本 `#475569`、边框 `#DFE4EC`、强调 `#2563EB` |
| `dark`（默认深色） | dark | 画布 `#151E2E`、侧栏/面板 `#131C2E` / `#182234`、浮层 `#1F2B3F`、正文 `#E6EEF8`、次文本 `#B8C5D6`、边框 `#2C3B52`、强调 `#60A5FA` |

两套主题采用 Clean Paper / Midnight Slate 色板：冷调纸白与深蓝灰中性底色、低饱和边框、单一强调蓝（`#2563EB` / `#60A5FA`）承载交互，语义色（成功 `#16803C`/`#4ADE80`、警告 `#B66A16`/`#FBBF24`、危险 `#C24150`/`#F87171`）明暗各自适配。遗留 id（ocean-blue/paper/blue-topaz → light，midnight/paper-dark/blue-topaz-dark → dark）由 `resolveUnknownTheme` 自动迁移。

## 5. 主题设置面板（阶段 2）

- 声明式设置 schema（`themeSettings.ts`）：强调色、窗口/侧栏/编辑器背景、正文字体/字号/行距、正文最大宽度、代码块圆角、表格/引用样式、标题配色、UI 圆角、边框强度。
- 持久化：`settings.json` 扩展 `theme_overrides: Record<themeId, Record<string,string>>`（缺省 = 无覆盖），即时预览 + 恢复默认 + 导入导出。
- 设置项与 Token 一一对应；标题梯度经 `--md-h1..h6` token（可选）。

## 6. 导出联动

`exportTemplates.ts:buildThemeExportCss(themeId)` 映射 `text-color`/`accent-color`/`code-bg`/`code-text`/`border`/`surface-muted` → `.export-document` CSS。HTML/PDF 强制浅色页（`MenuBar.tsx:779-780`），故主题联动经独立开关接入，避免暗色主题浅字落白底。导出模板键 `zeditor.export-template`（localStorage）保持不动，「应用当前主题」为新增可选开关。

## 7. 安全与校验

- 导入流程：解析 manifest → 格式/兼容性校验 → SHA-256 校验 → 写入主题目录 → 注册。
- 禁止任意 JS、限制外部资源加载、限制危险 URL、防主题覆盖关键交互组件。
- 校验基线：`scripts/verify-theme-engine.mjs`（11 项：文件包解析、注册表 2 套主题、文件↔注册表 token 一致、导出 CSS 无 `@import`/`javascript:`/`script`/`url`、正文对比度 AA≥4.5、明暗配对）。

## 8. 风险与回滚

- **主题 ID 兼容**：遗留 id（ocean-blue/paper/blue-topaz→light，midnight/paper-dark/blue-topaz-dark→dark）自动映射 + 未知 id 回退明亮 + 日志 + 测试（`themeLoader.test.ts`）。
- **Monaco rgba 陷阱**：`toMonacoColor`（`monaco.ts:75-80`）归一化必须保留（Monaco 只认 `#hex`，`rgba()` 回退纯红）。
- **回滚**：主题 loader/schema 为新增层，删除即回退到 `apply.ts` 原生注入。
