# 工具栏图标化改造 — 改前审计报告

> 任务书 m06322：Professional Minimalism + Icon First + Contextual Toolbar。
> 本报告为「先审计后修改」的审计阶段产物，全部结论基于只读源码勘察（未改动任何文件）。

## 1. 审计范围（已读文件）

| 文件 | 行数 | 角色 |
| --- | --- | --- |
| `src/components/Toolbar/Toolbar.tsx` | 783 | 主工具栏（pinned/floating 共用） |
| `src/components/Editor/TableToolbar.tsx` | 199 | 表格浮动操作栏 |
| `src/components/Toolbar/ToolbarMenu.tsx` | 154 | 下拉菜单组件 |
| `src/components/Icons/AppIcon.tsx` | 18 | 图标渲染器 |
| `src/components/Icons/iconGeometry.ts` | 166 | 图标几何库（24×24） |
| `src/utils/workbenchNavigation.ts` | 39 | `fitToolbarButtons` 响应式算法 |
| `src/utils/markdownTable.ts` | 704 | `TableAction`/`ColumnAlignment` 枚举 |
| `src/components/Editor/Editor.tsx` | — | Monaco 模式工具栏集成 |
| `src/components/Wysiwyg/WysiwygChrome.tsx` | — | WYSIWYG 模式工具栏集成 |
| `src/styles/{main,workbench,comfort,icons,typography}.css` | — | 工具栏/表格栏样式 |

## 2. 现有架构事实

### 2.1 主工具栏 `Toolbar.tsx`
- `ToolbarIconName`(:32) 仅 13 个；`ToolbarGlyphNames`(:55) 映射到 `IconName`；`ToolbarGlyph`(:57) = `<AppIcon>`。
- `ToolbarButton`(:34-44) = `{label?, icon?, title, action?, menu?, picker?}`。**`renderButton`(:671-694) 已支持 `btn.icon → <ToolbarGlyph>`，否则 `btn.label`**——图标化基础设施已就位，当前所有按钮却只用 `label`（:462 注释明言"统一使用文字标签"）。
- `toolbarGroups`(:458-569) 4 组，全文字：①格式（加粗/斜体/删除线/样式▾/标题▾/列表▾）②编辑（撤销/重做/整理▾）③插入（表格-picker/插入▾/公式▾/图表▾）④资料（片段/模板/复制富文本）。
- 响应式：`fitToolbarButtons(widths, available, overflowWidth)`(:28-39 workbenchNavigation.ts) 贪心计数 → `directButtonCount`；超出部分进 `more` 溢出菜单(:719-752，portal，role=menu)。`useLayoutEffect`(:576) 用 `ResizeObserver` + `document.fonts.ready` 实测按钮宽。
- `variant`：`pinned`（常驻，`settings.editor.pin_toolbar`）/`floating`（选中文字时出现）。

### 2.2 表格栏 `TableToolbar.tsx`
- `actionIcons`(:6-15) 把 20 个 `TableAction` 映射到**复用图标**：row-above/below→arrowUp/Down、row-delete→trash、column-left/right→arrowLeft/Right、column-delete→trash、align-none→table、format→sliders、table-delete→trash、sort-asc/desc→chevronUp/Down、row-move→arrowUp/Down、column-move→arrowLeft/Right、fill-down/right→arrowDown/Right。
- **核心问题**：插入/删除/移动/排序/填充全部复用普通箭头/trash/chevron，语义冲突（↑行 vs 上移行 vs 下填充 都是 arrowUp/Down）。
- 按钮渲染 `renderEntry`(:132-143) = `<AppIcon size={16}/>{label 去箭头}`（图标+文字）；对齐按钮(:158-172) 带 `align-${alignment}` + `data-active`。
- **无响应式**：所有组 inline 渲染（ROW/COLUMN/ALIGN/SORT/MOVE/FILL/整理/删表 + size + hint），靠 `.table-toolbar{flex-wrap:wrap}`(icons.css:31) 换行，窄窗会折成多行。
- 定位 `placeToolbar`(:36-55)：实测尺寸、上/下翻转、夹视口、gap=12；`Escape` 关闭(:124-130)；`onMouseDown preventDefault`(:153) 保焦点。

### 2.3 图标系统
- `iconGeometry.ts`：24×24 网格、`strokeWidth 1.75`、`strokeLinecap/Join round`、`currentColor`、`fill none`。helper `p/r/c/e/dot`。`ICON_GEOMETRY` `satisfies Record<string, IconShape[]>`(:145)，`IconName = keyof typeof ICON_GEOMETRY`(:147)。
- **主工具栏所需图标已全部存在**：bold/italic/strike/undo/redo/heading/list/table/plus/fileText/filePlus/copyAs/alignLeft/alignCenter/alignRight/sliders/trash。
- **表格栏 14 个语义图标缺失**（需新增）：rowInsertAbove/rowInsertBelow/rowDelete/columnInsertLeft/columnInsertRight/columnDelete/rowMoveUp/rowMoveDown/columnMoveLeft/columnMoveRight/sortAscending/sortDescending/fillDown/fillRight。
- `AppIcon.tsx`：`<svg data-icon viewBox="0 0 24 24" stroke="currentColor">`，无硬编码色（符合主题任务）。

### 2.4 集成（关键）
- **Monaco 与 WYSIWYG 共用组件**：`Editor.tsx:1771` 与 `WysiwygChrome.tsx:244` 都渲染 `<Toolbar variant="floating">`（选中栏）；`Editor.tsx:1775` 与 `WysiwygChrome.tsx:245` 都渲染 `<TableToolbar>`。→ 改 `Toolbar.tsx`/`TableToolbar.tsx`/`iconGeometry.ts` 同时作用于两种模式，无需分别改。
- 选中浮动栏容器 `.selection-toolbar`（role=toolbar），表格栏 `.table-toolbar`（role=toolbar aria-label="表格操作"）。

## 3. 问题清单

| 编号 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P1 | 表格栏图标语义冲突（插入/移动/排序/填充全用普通箭头） | TableToolbar.tsx:6-15 | 新增 14 个独立组合图标 |
| P2 | 主工具栏全文字标签，非 icon-first | Toolbar.tsx:458-569 | 直接动作+结构触发器改纯图标 |
| P3 | 表格栏无响应式，窄窗无限换行 | TableToolbar.tsx:145-198 + icons.css:31 | 宽/中/窄 + 更多菜单收纳低频 |
| P4 | 表格栏 CSS 硬编码色（违反主题统一） | main.css:11258 `color:#fff`、:11259 `#c0392b`/`#fff` | 改 `var(--on-accent)`/`var(--danger)`/`var(--on-danger)` |
| P5 | 工具栏按钮为文字尺寸（min-width 36px），需图标尺寸 | comfort.css:80、main.css:3652 | 图标按钮方形点击区（见 §4 D6） |
| P6 | Tooltip 体系不完整（部分有 title，缺悬停+焦点统一 Tooltip） | Toolbar.tsx:688-689 仅 title | 补 Tooltip（悬停+键盘焦点） |
| P7 | 缺 `aria-pressed` 选中态 | 仅对齐 `data-active` | 补 aria-pressed |

## 4. 设计决策（含任务书歧义处的取舍，供确认）

- **D1 直接动作 → 纯图标（8）**：bold、italic、strike、undo、redo、片段(fileText)、模板(filePlus)、复制富文本(copyAs)。单击即执行，无下拉。
- **D2 下拉/picker 触发器 → 图标+caret/picker（4）**：标题(heading 图标 ▾)、列表(list 图标 ▾)、表格(table 图标，picker)、插入(plus 图标 ▾)。任务书 12 项清单明列 heading/list/table/plus。
- **D3 二级菜单 → 保留中文文字触发器（4）**：样式、整理、公式、图表。任务书 12 项图标清单未含这四者，且明言"下拉菜单内保留中文"；属低频格式化/高级菜单，保留文字标签提升可发现性（Contextual Toolbar）。⚠️ 此为歧义取舍——若要求全图标化可后续统一。
- **D4 菜单项 → 保留中文 label + 快捷键**；左图标为"可加"项，初期统一不加（保持菜单项一致、避免 underline/superscript/subscript/list-tree 等缺图标导致参差），列为后续增强。
- **D5 表格栏**：宽=行/列/对齐/更多（排序·移动·填充·整理·删表入"更多"菜单）；中=常用插入(行上/下·列左/右)+对齐+更多；窄=结构插入入口+对齐+更多；不无限换行；对齐保留 `data-active`；删整表在"更多"菜单底部；保留 `placeToolbar`/`TableAction`/`onMouseDown`/`Escape`。
- **D6 图标尺寸/点击区**（任务书 §⑤）：主/浮动栏图标 16px、点击区 32×32；表格栏图标 16px、点击区 30×30；紧凑图标 14px、点击区 ≥28×28；触控 ≥36×36。
- **D7 状态用主题 token**：default 中性文字色透明底；hover 主题 hover token（不改几何）；active 品牌强调色+柔底；disabled 降对比；focus-visible 清晰键盘边框；destructive 危险色。组件内不硬编码图标色。
- **D8 图标视觉语言**（区分四Category，禁全箭头）：插入=行/列条+加号；删除=行/列条+叉；移动=方向箭头（移动语义）；排序=阶梯线+方向箭头；填充=方向箭头+填充柄方块。具体路径 Phase 1 设计并渲染核验。

## 5. 实施计划（分阶段，每阶段跑对应验证）

1. **Phase 1 图标库**：`iconGeometry.ts` 新增 14 表格图标（+ 可选 alignNone）；渲染核验字形可区分。
2. **Phase 2 表格栏**：`TableToolbar.tsx` 改纯图标、更新 `actionIcons`、新增宽/中/窄响应式 + 更多菜单；保留定位/动作/焦点。
3. **Phase 3 主工具栏**：`Toolbar.tsx` 扩 `ToolbarIconName`/`ToolbarGlyphNames`，12 项改图标（D1/D2），4 项保留文字（D3）；`fitToolbarButtons` 沿用按图标宽重算。
4. **Phase 4 样式**：workbench/comfort/icons/main.css 调图标按钮尺寸与状态 token；修 P4 硬编码色；响应式断点；触控 ≥36px；`prefers-reduced-motion`。
5. **Phase 5 可访问性**：Tooltip（悬停+焦点）、`aria-pressed`、`aria-label`、键盘导航（ToolbarMenu 已有 Escape/方向键/Enter）、focus-visible。
6. **Phase 6 测试**：主工具栏/浮动栏/表格栏/主题/窗口尺寸（1440×900…400×700）矩阵；`npm test`、`npm run lint`、`npm run build`；复用 `scripts/verify-editor-ui.mjs`、`verify-wysiwyg-browser.mjs`。
7. **Phase 7 视觉验收**：主工具栏改前后、浮动栏、表格栏、明+暗、各窗口尺寸截图（真实浏览器/桌面）。
8. **Phase 8 交付**：审计报告（本文件）、新增图标清单、截图、测试结果、遗留风险。

## 6. 风险

- heading/list 改图标触发器可能降低可发现性 → 用 Tooltip + caret 缓解（D2）。
- 表格栏响应式（宽/中/窄 + 更多菜单）是最大新增量，需实测断点（任务书建议 900px/600px 容器宽起步）。
- 截图验收需运行应用（浏览器/桌面），依赖 Phase 1-6 完成。
- D3（样式/整理/公式/图表保留文字）为歧义取舍，若用户要求全图标化需返工 Phase 3。

## 7. 约束复核（任务书 §⑩）

不重写编辑器核心 ✓（仅改工具栏组件/图标/样式）；不改 Markdown 格式 ✓；不改 `TableAction` 语义 ✓（复用枚举，只换图标与布局）；不删现有快捷操作 ✓（图标化保留全部 action）；不破快捷键 ✓（title 保留快捷键提示）；不引新图标库 ✓（扩自有 iconGeometry）；不动 AI/MCP/文件存储 ✓；不以删文字代替图标设计 ✓（设计独立组合图标）；保留浮动栏定位与焦点保护 ✓（placeToolbar/onMouseDown 不动）。
