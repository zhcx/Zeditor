# 阶段 3 补充批次复核报告（Blue Topaz 预设 + 表格编辑补强 + 复制导出序列化）

> 日期：2026-12-06 ｜ 分支：fix/code-file-highlighting（基线 HEAD 10a04d9 / v0.7.2）
> 触发：用户确认（m01161）「Blue Topaz 六套预设+abc继续完成，之后进入阶段4」
> 范围：阶段 3 公式引擎（tableFormula.ts，30 测试）已于前一报告交付；本批次补做其「abc」剩余项中可离线验证的纯逻辑层 + 工具栏接线。
> 工作流：phase-gate（完成→报告→门禁→进阶段 4，用户已预授权阶段 4）。

## §0 本批次范围与口径

| 项 | 内容 | 状态 |
| --- | --- | --- |
| Blue Topaz 六套配色预设 | 阶段 2 暂缓项，数据层 + 测试 | ✅ 已交付（离线验证） |
| (b) P0-6 编辑补强 | 排序/移动/填充柄 纯函数 + 工具栏按钮接线 | ✅ 已交付（离线验证 + 工具栏可达） |
| (c) 复制导出序列化 | 表格源码 → TSV/HTML 纯函数 | ✅ 已交付（离线验证） |
| (a) 公式引擎→编辑器接线 | recalculateTable 触发时机、公式单元格识别、Monaco 集成 | ⏳ 待真机（引擎已交付） |
| (c) 剪贴板/菜单接线 | navigator.clipboard、"复制为 TSV/HTML"菜单项、TSV/Excel 粘贴解析 | ⏳ 待真机 |
| 宽表预览 | 横向滚动 + 列冻结 | ⏳ 待真机 |
| 预设选择 UI | 外观面板下拉 → 写 theme_overrides | ⏳ 待真机 |

口径：纯逻辑层已用 node --test 离线验证全绿；UI/真机项（Monaco 集成、剪贴板、工具栏真机布局、粘贴）如实标注「待真机 / NOT RUN」，不以离线测试冒充真机验收。

## §1 完成内容

### 1.1 Blue Topaz 六套配色预设（阶段 2 暂缓项补做）
新增 `src/themes/blueTopazPresets.ts`：
- `interface BlueTopazPreset{id,label,labelEn,description,light:Record<string,string>,dark:Record<string,string>}`
- `PRESET_TOKEN_KEYS`（7 个强调色族 token）：accent-color / accent-hover / brand-color / accent-soft / bg-app / bg-shell / bg-document
- `BLUE_TOPAZ_PRESETS` 六套（参照 Morz BLUE-TOPAZ.md 命名，每套 light+dark）：
  | id | 名称 | 强调色（light） |
  | --- | --- | --- |
  | topaz | 默认·蓝宝 | #2f7fd1 |
  | simplicity | 极简 | #5b7a99（低饱和灰蓝） |
  | avocado | 牛油果 | #6a994e（绿） |
  | honey | 蜂蜜牛奶 | #c9a227（暖金） |
  | hazelnut | 榛子巧克力 | #8b5e3c（棕） |
  | autumn | 秋 | #c1440e（铁锈橙） |
- 设计取舍：只覆盖强调色族 + 背景色调，**保留排版/语法/状态色**，复用阶段 2 的 `theme_overrides` 机制叠加到 blue-topaz 基础主题（不新造覆盖通道）。
- 函数：`getBlueTopazPresetById(id)` / `blueTopazPresetOverrides(presetId,mode)`（返回对应模式覆盖副本）/ `blueTopazPresetThemeOverrides(presetId)`（展开为 `{'blue-topaz':{light},'blue-topaz-dark':{dark}}`）。

### 1.2 (b) P0-6 表格编辑补强：排序 / 移动 / 填充柄
`src/utils/markdownTable.ts` 新增纯函数（沿用既有 parseTableAt→cellPositionAt→dataRowsOf→rebuild 模式）：
- `compareTableCells(a,b)`：空值沉底、双方纯数值按数值比较（忽略千分位）、否则 `localeCompare('zh')`；归一返回 -1/0/1。
- `sortTableColumn(content,offset,direction)`：按当前列对正文行升/降序，表头不动，无正文行时退化为 formatTableSource。
- `moveRow(content,offset,direction)`：上下交换正文行，表头不参与，越界（首行上移/末行下移）返回 null。
- `moveColumn(content,offset,direction)`：左右交换列（单元格 + 对齐方式一起换），单列/越界返回 null。
- `autoIncrementValue(text,step)`：纯数值 +step；末尾含数字则递增该数字保留前后缀（Item3→Item4、v1.9→v2.9）；无数字重复原值。
- `fillCells(content,offset,direction)`：填充柄，沿列向下/沿行向右，从前一格 onward 自动递增。
- `tableDataRows(content,offset)`：取光标所在表格正文行（含表头），供复制/导出。
- `TableAction` 枚举 +8：sort-asc/sort-desc/row-move-up/row-move-down/column-move-left/column-move-right/fill-down/fill-right。
- `applyTableAction` switch +8 case 分发。

`src/components/Editor/TableToolbar.tsx` 工具栏接线（使新功能 UI 可达）：
- `actionIcons` Record +8 键（复用现有 IconName：chevronUp/Down、arrowUp/Down/Left/Right）。
- 新增 `SORT_ACTIONS`（升序/降序）、`MOVE_ACTIONS`（上移行/下移行/左移列/右移列）、`FILL_ACTIONS`（下填充/右填充）三组按钮，沿用 `renderEntry` 渲染。
- ★构建约束：`actionIcons: Record<TableAction,IconName>` 是穷尽映射，扩枚举必须同步补键，否则 tsc TS2740 失败（已修）。

### 1.3 (c) 复制导出序列化
新增 `src/utils/tableExport.ts`（纯函数、不依赖 DOM）：
- `escapeHtml(text)`：转义 `& < > "`，防表格内容注入标签/破坏结构。
- `tableToTSV(rows)`：制表符分列、换行分行；单元格内 `\t`/`\r`/`\n` 替换为空格并 trim（避免破坏 Excel 行列）。
- `tableToHTML(rows,options)`：首行 `<thead><th>`、其余 `<tbody><td>`，内容经 escapeHtml；`options.header`（默认 true）、`options.style`（默认 border-collapse:collapse，空串去 style）。
- 与既有链路分工明确：整篇文档导出走 exportTemplates.ts + export_image（Rust）；预览富文本复制走 richTextCopy.ts（DOM）；本模块只做「表格源码→TSV/HTML 片段」。

## §2 修改/新增文件清单

新增（本批次）：
- `src/themes/blueTopazPresets.ts`
- `src/utils/tableExport.ts`
- `tests/blueTopazPresets.test.ts`（8 测试）
- `tests/tableOperations.test.ts`（12 测试）
- `tests/tableExport.test.ts`（9 测试）

修改（本批次）：
- `src/utils/markdownTable.ts`（+149 行：排序/移动/填充/取行 helper + 枚举 + 分发）
- `src/components/Editor/TableToolbar.tsx`（+27 行：图标映射 + 三组按钮）

## §3 关键调用链

排序/移动/填充（编辑器→表格）：
```
TableToolbar 按钮 onClick → onAction(action)
  → 编辑器 runTableAction(action)（Editor.tsx / WysiwygChrome.tsx 共用）
  → applyTableAction(content, offset, action)   // markdownTable.ts switch
  → sortTableColumn / moveRow / moveColumn / fillCells
  → parseTableAt → cellPositionAt → dataRowsOf → 改 rows → rebuild
  → TableEdit{from,to,text,cursor,cursorEnd} → Monaco 替换区间 + 置光标
```
复制导出（待接线）：
```
（菜单/快捷键，待真机）→ tableDataRows(content, offset) → string[][]
  → tableToTSV(rows)  // 粘贴进 Excel
  → tableToHTML(rows) // 富文本/网页粘贴（经 navigator.clipboard，待真机）
```
Blue Topaz 预设（待接线）：
```
（外观面板预设下拉，待真机）→ blueTopazPresetThemeOverrides(presetId)
  → {'blue-topaz':{...},'blue-topaz-dark':{...}}
  → 写入 settings.appearance.theme_overrides → applyThemeToDocument(id, overrides)
```

## §4 测试与验收

| 门禁 | 结果 |
| --- | --- |
| node --test（全量 npm test） | **1108 通过 / 0 失败**（阶段 3 公式 30 + 本批次 29 = 新增；累计含主题/表格/知识等） |
| 本批次新增测试 | blueTopazPresets 8/8、tableOperations 12/12、tableExport 9/9 |
| 既有表格回归 | markdownTable.test.ts 全通过（枚举扩展 + 新增函数不破坏既有 13 测试） |
| npm run lint | exit 0，无错误 |
| npm run build（tsc -b && vite build） | exit 0，built in 1.94s |
| cargo（Rust） | 本批次纯前端 + 主题文件，未触及 Rust；阶段 2 时 280/0 仍有效 |

验收对照（阶段 3 P0-6/P0-7 逻辑层）：
- 排序（数值感知/表头不动/空值沉底）✅ 离线验证
- 移动（行/列交换、越界保护）✅ 离线验证
- 填充柄（数字递增/文本重复）✅ 离线验证
- 表格→TSV/HTML 序列化（含 HTML 转义防注入）✅ 离线验证
- Blue Topaz 六套预设数据 + 叠加机制 ✅ 离线验证
- 工具栏按钮可达（SORT/MOVE/FILL 三组）✅ 构建通过（真机布局 NOT RUN）

## §5 剩余风险与待真机项（如实标注）

1. **(a) 公式引擎→编辑器接线**：`recalculateTable`/`recalculateAfterChange` 已交付并离线验证，但「何时在 Monaco 编辑中触发重算、如何识别公式单元格（`<!--zeditor-formula:-->` 注释）、公式计算值如何回写显示」属编辑器集成，**待真机**。引擎本身不破坏原始 Markdown（方案 A：源码保留公式注释 + 显示计算值）。
2. **(c) 剪贴板/菜单接线**：`tableToTSV`/`tableToHTML` 已交付，但「复制为 TSV/HTML」菜单项、`navigator.clipboard.write`、TSV/Excel 粘贴解析回表格，**待真机**。
3. **宽表预览**（横向滚动 + 列冻结）：未实现，**待真机/后续**。
4. **预设选择 UI**：六套预设数据已就绪，外观面板的预设下拉 + 写 `theme_overrides`，**待真机**。
5. **工具栏新按钮真机布局**：SORT/MOVE/FILL 三组使工具栏按钮数翻倍，placeToolbar 已支持换行，但真机宽度/换行/贴边 **NOT RUN**。
6. **0600 权限仅 Unix**（继承阶段 0）：Windows（主平台）no-op，Unix 运行时未在本机验证 **NOT RUN on Unix**。
7. **累积未提交**：阶段 0–3 + 本批次全部改动在工作树，未提交（用户未要求提交/推送）。

## §6 Git 状态

- 分支 fix/code-file-highlighting，HEAD 10a04d9（v0.7.2），与 origin 一致。
- `git diff --stat`（累积，含阶段 0–3 + 本批次）：16 tracked 文件 +557/−34。
  - 本批次直接修改：markdownTable.ts(+149)、TableToolbar.tsx(+27)。
  - 其余为主题（阶段 1/2）与安全（阶段 0）累积：theme-boot.js、apply.ts、index.ts、SettingsPanel.tsx、settings-ui.css、main.css、App.tsx、appStore.ts、commands.rs、mcp/*、capabilities。
- untracked 新增：src/themes/{schema,loader,themeSettings,blueTopazPresets}.ts、src/utils/{tableFormula,tableExport}.ts、tests/{themeLoader,themeTokens,themeMarkdown,themeSettings,tableFormula,tableOperations,tableExport,blueTopazPresets}.test.ts、themes/、docs/{architecture,implementation}/、docs/reviews/ 五份报告。

## §7 停止门禁

abc 批次中可离线验证的纯逻辑层 + 工具栏接线已全部完成并通过质量门（1108/0、lint 0、build 0）。UI/真机项已如实标注，未以离线测试冒充。

用户已预授权阶段 4（m01161「之后进入阶段4」）。阶段 4 = 导出专业化（PDF 书签 spike/真实 TOC/页码、DOCX Word 原生样式、HTML、长图分页）。**现进入阶段 4。**