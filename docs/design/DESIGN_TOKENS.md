# Zeditor 设计令牌（Design Tokens）

> 机器可读契约见根目录 `DESIGN.md`（version alpha，name `zeditor-workbench`）。本文是人类可读汇总，令牌值以 `DESIGN.md` 与 `src/themes/` 为准。

## 1. 颜色（Colors）

品牌深蓝与交互强调色分离；明亮 / 深色两套主题共享语义 Token。

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `primary` | `#2563EB` | 交互强调色（链接、焦点、主按钮） |
| `on-primary` | `#FFFFFF` | 主按钮文字 |
| `brand` | `#1D4ED8` | 品牌识别（仅品牌，不用于交互） |
| `canvas` | `#F6F7F9` | 主窗口背景 |
| `sidebar` | `#F2F4F7` | 侧栏背景 |
| `editor` / `surface` | `#FFFFFF` | 编辑区 / 卡片表面 |
| `surface-subtle` | `#F8F9FB` | 次级表面 |
| `ink` | `#1E293B` | 主文字 |
| `ink-secondary` | `#475569` | 次级文字 |
| `ink-muted` | `#5B6B80` | 弱化文字 |
| `secondary-text` | `#475569` | 派生次级文字（AA） |
| `muted-text` | `#5B6B80` | 派生弱化文字（AA） |
| `hairline` | `#DFE4EC` | 发丝边框 |
| `focus` | `#2563EB` | 焦点环 |
| `success` / `warning` / `danger` / `info` | `#16803C` / `#B66A16` / `#C24150` / `#2563EB` | 状态色 |

明亮主题 = `light`（`#FFFFFF`/`#F2F4F7`/`#1E293B`/`#2563EB`）；深色主题 = `dark`（`#151E2E`/`#131C2E`/`#E6EEF8`/`#60A5FA`）。派生文字色（`*-text`）由 `colorTokens.ts` 自动混色保证对比度 ≥ 4.5:1（`accessibleTextColor`/`accessibleSolidColor`）。

## 2. 字体排印（Typography）

UI 字体栈：`"Microsoft YaHei", "Segoe UI", "Noto Sans CJK SC", system-ui, sans-serif`（Windows 优先雅黑，Linux 回退 Noto Sans CJK SC，macOS 系统覆盖）。阅读字体 `--font-reading`（Noto Serif SC/Songti SC）。代码字体栈：`"JetBrains Mono", "Cascadia Code", "SFMono-Regular", Consolas, monospace`。

| 令牌 | 字号/行高/字重 |
| --- | --- |
| `ui-xs` | 11px / 1.25 / 400 |
| `ui-sm` | 12px / 1.5 / 400 |
| `ui-md` | 13px / 1.5 / 400（UI 默认） |
| `panel-title` | 14px / 1.35 / 600 |
| `document-body` | 15px / 1.6 / 400 |
| `document-title` | 28px / 1.25 / 650 / -0.4px |
| `code-md` | 13px / 1.55 / 400 |
| `button-md` | 13px / 1.2 / 600 |

## 3. 圆角与间距

- **圆角**：`none` 0 / `xs` 4 / `sm` 5 / `md` 8 / `lg` 12 / `full` 999px。控件 4–6px，面板输入区 8px，弹窗 12px；避免胶囊形工作台按钮。
- **间距**：`xxs` 4 / `xs` 8 / `sm` 12 / `md` 16 / `lg` 20 / `xl` 24 / `section` 32px。

## 4. 组件规格（Components）

| 组件 | 规格 |
| --- | --- |
| `button-primary` | bg `primary` / text `on-primary` / rounded `sm` / height 30 / padding 0 14 |
| `button-secondary` | bg `surface` / text `ink` / rounded `sm` / height 30 |
| `icon-button` | bg `sidebar` / text `secondary-text` / 30×30 / rounded `sm` |
| `text-input` | bg `surface` / text `ink` / rounded `sm` / height 34 / padding 0 12；焦点品牌色边框 + 3px 浅色外圈 |
| `tab` | bg `sidebar` / height 36 |
| 弹层（Menu/Popover/ContextMenu） | rounded 5–8px / 过渡 120–180ms |
| 模态（Modal） | rounded 12px / Esc 关闭 / 可见焦点 / `--shadow-lg` |

## 5. 布局尺寸

标题栏 38px / 活动栏 48px / 侧栏标题 40px / 标签栏 36px / 状态栏 26px；文件侧栏 220–260px、AI 侧栏 300–340px；分隔条保留拖动/键盘/双击复位。桌面最小窗口 800×600。

## 6. 主题令牌映射

- **品牌 vs 强调**：`brand-color` 只用于品牌识别；`accent-color` 用于交互。实心按钮用派生 `accent-solid`/`accent-solid-hover`；文字链接/状态文字用派生 `accent-text`/`success-text`/`warning-text`/`danger-text`。
- **状态表达**：禁止仅用颜色表达状态（须配图标/文字）。
- **层级**：默认工作台不用浮起卡片；仅菜单/弹窗/Toast/链接预览用 `--shadow-menu`/`--shadow-dialog`；边框与留白优先于阴影。

## 7. Do / Don't

**Do**：复用 `--ui-*` Token 与 `AppIcon`/`FileTypeIcon`/`PanelDivider`/`SettingsSelect`；为所有交互提供 default/hover/focus-visible/active/selected/disabled/loading/empty/error 状态；尊重 `prefers-reduced-motion`。

**Don't**：不新增硬编码颜色/阴影/独立圆角；不堆叠卡片/大面积渐变/高饱和背景；不改主题名称/用户配置/编辑器生命周期/文件保存/AI 审批/MCP 协议。

## 8. 已知缺口

- macOS/Linux 未实机视觉验证（NOT RUN）。
- `main.css` 保留历史选择器与平台专用颜色，待按组件迁移。
- 未引入大型 UI 框架（自绘组件体系）。
