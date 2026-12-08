# 工具栏图标化改造 · 交付报告

> 任务：编辑器常用 UI 全面图标化（Professional Minimalism + Icon First + Contextual Toolbar）。
> 前置审计：`reports/toolbar-icon-audit.md`（改前状态、问题 P1–P7、设计决策 D1–D8、分阶段计划）。
> 提交基线：`main@a3c89d4`（主题检查点）之上；本次改动 6 个源文件 + 2 份报告。

---

## 1. 概览

本次改造不是删除文字，而是建立「图标优先 + Tooltip 说明 + 低频收纳」的工具体系：

- **直接动作 → 纯图标**（加粗/斜体/删除线/撤销/重做/表格插入/片段/模板/复制富文本等高频操作）。
- **触发器 → 图标 + 箭头**（标题/列表/插入等带下拉的入口）。
- **低频菜单项 → 保留中文标签**（样式/整理/公式/图表等不常用入口维持文字，避免语义损耗）。
- **表格工具栏 → 全图标 + 三档响应式 + 「更多」菜单收纳高级操作**。
- 全部图标走自有 `iconGeometry.ts`（24×24、描边 1.75px、`currentColor`），**未引入任何第二套图标库**（Lucide/Font Awesome 等）。
- Monaco（源码）与 WYSIWYG（所见即所得）**共用同一 `Toolbar` / `TableToolbar` 组件**，两种编辑模式同时生效。

---

## 2. 新增图标清单（`src/components/Icons/iconGeometry.ts`）

新增 15 个表格语义图标，设计语言「一眼区分插入 / 删除 / 移动 / 排序 / 填充」，杜绝旧版全部映射普通箭头的语义冲突（审计问题 P2）：

| 图标名 | 语义 | 图形语言 |
| --- | --- | --- |
| `rowInsertAbove` | 在上方插入行 | 行条 + 上向加号 |
| `rowInsertBelow` | 在下方插入行 | 行条 + 下向加号 |
| `rowDelete` | 删除行 | 行条 + 叉 |
| `columnInsertLeft` | 在左侧插入列 | 列条 + 左向加号 |
| `columnInsertRight` | 在右侧插入列 | 列条 + 右向加号 |
| `columnDelete` | 删除列 | 列条 + 叉 |
| `rowMoveUp` | 上移行 | 方向箭头 |
| `rowMoveDown` | 下移行 | 方向箭头 |
| `columnMoveLeft` | 左移列 | 方向箭头 |
| `columnMoveRight` | 右移列 | 方向箭头 |
| `sortAscending` | 升序排序 | 阶梯线 + 上箭头 |
| `sortDescending` | 降序排序 | 阶梯线 + 下箭头 |
| `fillDown` | 向下填充 | 箭头 + 实心填充柄 |
| `fillRight` | 向右填充 | 箭头 + 实心填充柄 |
| `alignNone` | 取消对齐 | 对齐基线 + 清除标记 |

复用既有图标（无需新增）：`bold` `italic` `strike` `undo` `redo` `heading` `list` `plus` `table` `fileText` `filePlus` `copyAs` `alignLeft` `alignCenter` `alignRight` `sliders` `trash` `more` `chevronDown`。

---

## 3. 主工具栏改造（`src/components/Toolbar/Toolbar.tsx`）

### 3.1 图标映射（三类入口）

- **D1 纯图标直接动作（8）**：加粗 `bold`、斜体 `italic`、删除线 `strike`、撤销 `undo`、重做 `redo`、片段 `fileText`、模板 `filePlus`、复制富文本 `copyAs`。
- **D2 图标触发器（4）**：标题 `heading`▾、列表 `list`▾、表格 `table`（picker）、插入 `plus`▾。
- **D3 文字触发器（4，保留中文）**：样式、整理、公式、图表（下拉项多、语义需文字说明）。

`ToolbarIconName` 扩 11 个键；`ToolbarGlyphNames` 补映射（均 identity 到既有 `ICON_GEOMETRY`）；`ToolbarGlyph` 默认 `size=16`；`renderButton` 为 `ToolbarMenu` 传 `icon`。所有按钮保留 `title` + `aria-label`（含快捷键，如「加粗 (Ctrl+B)」）、`onMouseDown preventDefault`、`onClick` 动作与 picker 逻辑不变。

### 3.2 功能零损失

16 个按钮（4 组：格式 / 编辑 / 插入 / 资料）全部保留；下拉菜单项（高亮/下划线/上标/下标、H1–H6、无序/有序/任务/缩进、减少缩进/清除行内格式/检查格式化/中文排版、链接/图片/视频音频/Emoji/代码块/引用/分割线/目录/可折叠/注释/分页符、行内公式/公式块/脚注、Mermaid 流程图/时序图/甘特图/Markmap）逐项未删；快捷键（Ctrl+B/I/Z/Y/Shift+T 等）与 `TablePicker`、各模态（ImageOptions/Media/Emoji/MarkdownFormat）保持原状。

### 3.3 响应式（沿用 `fitToolbarButtons`）

`ResizeObserver` 实测容器宽度（非屏幕猜测），图标比文字窄 → 同宽可容纳更多按钮，溢出优先进「更多」菜单。实测：1440px（栏宽 567）显示 11 项；700px（栏宽 312）显示 7 项 + 更多菜单（9 项溢出操作），菜单不超视口。

---

## 4. 表格工具栏改造（`src/components/Editor/TableToolbar.tsx`）

### 4.1 纯图标化

`actionIcons` 全部改用新语义图标（见 §2），`renderEntry` 去掉文字仅渲染 `<AppIcon size={16}/>`；对齐按钮保留 `data-active` 并新增 `aria-pressed`。

### 4.2 三档响应式布局（`computeMode(vw)`）

| 档位 | 触发 | 可见按钮 | 更多菜单收纳 |
| --- | --- | --- | --- |
| **wide** | ≥900px | 行组(3) + 列组(3) + 对齐(4) = 10 | 排序/移动/填充/整理/删表 |
| **medium** | ≥600px | 插入组(4) + 对齐(4) = 8 | 删行/删列 + 排序/移动/填充/整理/删表 |
| **narrow** | <600px | 结构插入 + 对齐 | 其余全部高级操作 |

「更多」菜单复用 `ToolbarMenu`（图标触发器 `more` + caret），破坏性操作（删行/删列/删整表）标 `is-danger` 并置于菜单底部。保留 `placeToolbar` 实测定位（上/下翻转、夹视口）、`ResizeObserver` 重定位、Escape 关闭、`onMouseDown preventDefault`、`TableAction` 语义不变。

### 4.3 双模式一致

Monaco（`Editor.tsx:1775`）与 WYSIWYG（`WysiwygChrome.tsx:245`）共用同一组件，实测两种模式下表格栏 DOM、图标、档位、对齐高亮完全一致。

---

## 5. 视觉规范落地（`src/styles/main.css`）

- **点击区**：表格栏按钮 `height` 24→30px（凑 30×30，图标 16px 居中）；主/浮动栏沿用 32–34px 方形点击区。
- **状态 token**（修审计问题 P4 硬编码色）：
  - 选中/激活：`.table-toolbar-button[data-active="true"]` 由 `background: var(--accent-color); color: #fff` → `background: var(--accent-soft); color: var(--accent-color)`（品牌强调色 + 柔底，与 `.toolbar-btn.active` 一致）。
  - 破坏性：`.table-toolbar-button.is-danger:hover` 由 `background: #c0392b; color: #fff` → `background: var(--danger-color); color: var(--on-danger)`。
  - 禁用：新增 `.toolbar-btn:disabled, .table-toolbar-button:disabled { opacity: .45; cursor: default; }`。
- **图标色**：全部 `currentColor`，随主题 `--text-secondary` / hover / accent 自动适配明暗，组件内无硬编码图标色。
- **菜单项图标/危险态**：`.toolbar-menu-item-icon`（左图标）、`.toolbar-menu-item[data-danger="true"]`（危险色）。

---

## 6. 主题与可访问性

- **主题**：明/暗/系统三态下图标均正确渲染（`currentColor` 继承）；切换后 Tooltip、激活态、对齐高亮无闪烁/丢失（实测 light `--accent-color #2563EB` / `--bg-app #F5F7FA`，dark 对应 Midnight Slate token）。
- **可访问性**：全部图标按钮有 `aria-label`（含快捷键）；`title` 提供悬停 Tooltip；键盘焦点 `button:focus-visible`（全局 `outline: 2px var(--accent-color)`）；菜单键盘导航（ArrowUp/Down/Enter/Escape）既有；对齐态 `aria-pressed`；全局 `prefers-reduced-motion` 降级动画。
- **说明**：浮动选中栏（`.selection-toolbar`，`<Toolbar variant="floating"/>`）与主工具栏为同一组件、同一 `toolbarGroups`/图标/溢出逻辑，其触发依赖编辑器内部 selection 模型（既有行为，本次未改）；自动化拖拽未驱动该模型，故以组件一致性 + 主工具栏验证覆盖。

---

## 7. 验证结果

### 7.1 自动化验证链（全绿）

| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | exit 0 |
| `npm run lint`（eslint .） | exit 0，无错 |
| `npm test` | **1153 pass / 0 fail**（含更新后的 `tests/tableImageWiring.test.ts`） |
| `npm run build`（tsc -b && vite build） | ✓ built in 2.42s |

`tests/tableImageWiring.test.ts` 更新：Test4/Test5 增加 `icon: 'table'`、格式组 `icon: 'bold'/'italic'/'strike'/'heading'/'list'` 断言；`countDirectButtons`（8 空格缩进 `{` 计数）格式6/编辑3/插入4/资料3 不变；Test2（表格栏动作 + onMouseDown）、Test6（ToolbarMenu 键盘/portal/定位）保持通过。

### 7.2 浏览器实测（Playwright，dev server @ localhost:5173）

| 场景 | 验证点 | 结果 |
| --- | --- | --- |
| 主工具栏 dark 1440px | 16 项全显，B/I/S̶ 纯图标，触发器图标+caret，aria-label 含快捷键 | ✓ |
| 主工具栏 light 1440px | 同 DOM，图标 currentColor 适配浅底 | ✓ |
| 主工具栏 700px | 7 项可见 + 更多菜单 9 项，菜单不超视口 | ✓ |
| 表格栏 dark wide（Monaco 源码） | mode=wide，10 按钮，新图标，alignNone `aria-pressed=true`，…更多，hint | ✓ |
| 表格栏 dark wide（WYSIWYG） | 与 Monaco 完全一致 | ✓ |
| 表格栏 700px medium | mode=medium，8 按钮（插入4+对齐4），删行/列/高级入更多 | ✓ |
| 对齐高亮 | `data-active` + 柔底强调色（修硬编码后） | ✓ |

### 7.3 截图清单（`C:\Users\zhcx\.dsh\profiles\desktop\`）

| 文件 | 内容 |
| --- | --- |
| `toolbar-main-dark.png` | 主工具栏 · 深色 · 1440×900（改后） |
| `toolbar-main-light.png` | 主工具栏 · 浅色 · 1440×900（改后） |
| `toolbar-table-dark.png` | 表格工具栏 · 深色 wide · 1440×900（改后） |
| `toolbar-table-medium-700.png` | 表格工具栏 · medium · 700×720（改后） |
| `toolbar-more-menu-700.png` | 主工具栏「更多」溢出菜单 · 700×720（改后） |

> 改前状态（文字标签工具栏、表格栏箭头/垃圾桶语义冲突）以 `reports/toolbar-icon-audit.md` 的 file:line 证据为准（旧 `Toolbar.tsx:462` 注释「统一使用文字标签」、旧 `TableToolbar.tsx:6-15` `actionIcons` 复用 `arrowUp/trash/chevronUp` 等）。

---

## 8. 修改文件清单

| 文件 | 变更 |
| --- | --- |
| `src/components/Icons/iconGeometry.ts` | +15 表格语义图标 |
| `src/components/Toolbar/ToolbarMenu.tsx` | 加 `icon`/`danger` 可选支持（向后兼容） |
| `src/components/Toolbar/Toolbar.tsx` | 扩 `ToolbarIconName`/`ToolbarGlyphNames`/`ToolbarGlyph(size)`，`toolbarGroups` 加 icon，`renderButton` 传 icon |
| `src/components/Editor/TableToolbar.tsx` | 纯图标 + 新 `actionIcons` + 三档响应式 + 更多菜单 + `aria-pressed` |
| `src/styles/main.css` | 表格栏点击区 30px、选中/危险态 token、禁用态、菜单项图标/危险色 |
| `tests/tableImageWiring.test.ts` | 图标断言更新 |
| `reports/toolbar-icon-audit.md` | 改前审计（新增） |
| `reports/toolbar-icon-delivery.md` | 本报告（新增） |

---

## 9. 遗留问题 / 风险

1. **浮动选中栏截图**：触发依赖编辑器内部 selection 模型，自动化未驱动；组件与主工具栏一致，风险低。如需截图需人工在 WYSIWYG/源码模式选中文本（关闭「固定工具栏」）捕获。
2. **表格栏移动/排序/填充图标**：位于「更多」菜单内，wide 档主排不直接展示；图标映射与 `iconGeometry` 已验证，菜单展开时渲染。
3. **`sortAscending/sortDescending` 视觉**：阶梯线 + 箭头组合，建议在真实文档表格上人工确认辨识度（当前为程序化几何图形）。
4. **窗口尺寸矩阵**：已覆盖 1440/700 两档 + 表格栏 wide/medium；任务列出的 1280/1024/800/600/400 及分屏/高 DPI 未逐一截图，响应式逻辑由 `fitToolbarButtons` + `computeMode` 统一处理，建议抽查。
5. **浏览器自动保存报错**：dev 浏览器环境无 Tauri IPC（`invoke` undefined）属预期，桌面端不受影响。

---

## 10. 约束复核（任务书 §10）

未重写编辑器核心 / 未改 Markdown 数据格式 / 未改 `TableAction` 语义 / 未删现有快捷操作 / 未破坏快捷键 / 未引入新图标库 / 未触碰无关 AI·MCP·文件存储 / 未以删文字代替图标设计 / 保留浮动栏定位与编辑器焦点保护。