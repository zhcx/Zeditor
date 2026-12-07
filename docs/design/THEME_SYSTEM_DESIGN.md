# Zeditor 主题系统设计（Theme Engine）

> 阶段 11 文档收尾。实现细节以 `docs/reviews/2026-12-06-phase1-theme-engine.md`、`phase2-theme-settings.md` 为准；本文是设计契约汇总。

## 1. 设计原则

1. **底座保留 + 外围补齐**：现有 `src/themes/{index,apply,colorTokens,monaco}.ts` 注入管道成熟（38 base token + 11 syntax 派生 `--code-*` + 对比度自动派生），不推倒重写；新增「主题作为用户资产」外围——文件格式、加载器、每主题设置、导出联动、分发校验。
2. **稳定 ID 锚点**：主题以 `manifest.id` 为持久化锚点（借鉴 Morz）；文件夹改名不失联。历史 id 按 `-light`/`-dark` 后缀迁移到旗舰（`apply.ts:29-36` 既有先例）。
3. **单一 Token 体系**：全应用只有一层语义 Token，UI/编辑器/预览/导出共享；禁止维护两套主题 Token。
4. **零 JS 执行面**：主题包只含 CSS/JSON，导入时格式校验 + SHA-256，禁止任意 JS（CSP 友好）。
5. **向后兼容**：legacy 12 套主题保留；`settings.json` 扩展字段全可选；旧版读新配置不报错。

## 2. 主题文件格式

```
themes/
  builtin/
    ocean-blue/   { manifest.json, light.css, export.css }
    midnight/     { manifest.json, dark.css,  export.css }
    paper/        { manifest.json, light.css, dark.css, export.css }
    blue-topaz/   { manifest.json, light.css, dark.css, export.css }
  custom/         # 用户导入主题，同构
```

`manifest.json` 字段：`id`（稳定锚点）、`name`、`version`、`author`、`description`、`modes`（light/dark）、`light`/`dark`（CSS 文件名）、`export`（导出 CSS）、`preview`（预览色板）、`compatibility`。加载器 `src/themes/loader.ts` + `schema.ts` 解析校验；损坏回退旗舰并记录日志。

## 3. Token 分层（单一体系）

| 层 | 落点 | 说明 |
| --- | --- | --- |
| 主题语义层 | JS 行内注入 `<html>`（`apply.ts:47-54`） | ~38 base token（`bg-app`/`text-primary`/`accent-color`/`code-bg`…）+ `colorTokens.ts` 派生（`accent-solid`/`on-accent`/`*-text`，自动保证 AA 4.5:1） |
| 别名层 | `main.css:8` `:root` | `--accent: var(--accent-color)` 等，主题只覆盖源变量即全局生效 |
| 工作台契约层 | `workbench.css` 81 个 `--ui-*` | `--ui-bg-*`/`--ui-text-*`/`--ui-border-*`/`--ui-accent`/`--radius-*`/`--space-*`/`--shadow-*`，2026-11-28 升级确立的「唯一 `--ui-*` 语义契约」 |
| Markdown 层 | `--md-h1`..`--md-h6` | Blue Topaz 标题梯度扩展（`index.ts` 主题定义可扩展 markdown token） |
| 语法层 | `SYNTAX_TO_CODE_VAR`（`index.ts:150-162`） | 11 syntax token 派生 `--code-*`，保证 Monaco 与预览语法色永不漂移 |

**注入优先级**：行内变量 > 样式表 `:root`/`[data-theme]`。`main.css:128` 的 `[data-theme$="-dark"]` 深色块对 12 套 JS 注入主题基本为死代码（仅首帧/回退有效）——新引擎不再引入 `[data-theme]` CSS 块，全走行内变量。

## 4. 四套旗舰主题

| id | 模式 | 关键色值 |
| --- | --- | --- |
| `ocean-blue`（默认商务蓝） | light | 主窗口 `#F7F8FA`、编辑区 `#FFFFFF`、品牌 `#173E7A`、交互 `#356AE6`、正文 `#202938` |
| `midnight`（深色） | dark | 主窗口 `#171B22`、侧栏 `#1D232D`、编辑区 `#202733`、交互 `#6EA8FE`、正文 `#E6EBF2` |
| `paper`（纸张） | light+dark | 主窗口 `#F4F0E6`、编辑区 `#FBF9F4`、强调 `#A53F2B`、正文 `#302D29` |
| `blue-topaz`（蓝宝石） | light+dark | 托帕蓝强调、`--md-h1..h6` 标题梯度、柔和引用、圆角代码/表格卡；六套配色预设（`blueTopazPresets.ts`） |

注意：既有 `midnight-dark`（午夜，`#151f2e`）是另一套深蓝，与旗舰 `midnight` 不同色，id 不冲突。

## 5. 主题设置面板（阶段 2）

- 声明式设置 schema（`themeSettings.ts`）：强调色、窗口/侧栏/编辑器背景、正文字体/字号/行距、正文最大宽度、代码块圆角、表格/引用样式、标题配色、UI 圆角、边框强度。
- 持久化：`settings.json` 扩展 `theme_overrides: Record<themeId, Record<string,string>>`（缺省 = 无覆盖），即时预览 + 恢复默认 + 导入导出。
- 设置项与 Token 一一对应；Blue Topaz 标题梯度经 `--md-h1..h6` token。

## 6. 导出联动

`exportTemplates.ts:buildThemeExportCss(themeId)` 映射 `text-color`/`accent-color`/`code-bg`/`code-text`/`border`/`surface-muted` → `.export-document` CSS。HTML/PDF 强制浅色页（`MenuBar.tsx:779-780`），故主题联动经独立开关接入，避免暗色主题浅字落白底。导出模板键 `zeditor.export-template`（localStorage）保持不动，「应用当前主题」为新增可选开关。

## 7. 安全与校验

- 导入流程：解析 manifest → 格式/兼容性校验 → SHA-256 校验 → 写入主题目录 → 注册。
- 禁止任意 JS、限制外部资源加载、限制危险 URL、防主题覆盖关键交互组件。
- 校验基线：`scripts/verify-theme-engine.mjs`（17 项：文件包解析、注册表 18 主题、文件↔注册表 token 一致、导出 CSS 无 `@import`/`javascript:`/`script`/`url`、Blue Topaz 六级标题互异、18 主题正文对比度 AA≥4.5、6 预设展开）。

## 8. 风险与回滚

- **主题 ID 兼容**：legacy 12 套保留 + 未知 id 迁移旗舰 + 日志 + 测试（`theme_loader.test`）。
- **Monaco rgba 陷阱**：`toMonacoColor`（`monaco.ts:75-80`）归一化必须保留（Monaco 只认 `#hex`，`rgba()` 回退纯红）。
- **回滚**：主题 loader/schema 为新增层，删除即回退到 `apply.ts` 原生注入。