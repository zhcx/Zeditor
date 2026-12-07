# 阶段 3 复核报告：表格公式引擎（P0-7）

> 日期：2026-12-06 ｜ 项目：Zeditor v0.7.2 ｜ 阶段：3（表格引擎 P0-6/P0-7）
> 工作流：阶段门禁（完成→报告→停止→等用户确认→下一阶段）
> 前置：阶段 0（安全）、阶段 1（主题引擎）、阶段 2（主题设置）已验收；用户 m01015「认可，并继续下一阶段」确认进入阶段 3。

---

## §0 范围与本阶段交付单元

阶段 3 = 表格引擎 P0-6（编辑补强）+ P0-7（公式计算）。本阶段交付 **P0-7 公式引擎核心**：一个独立、纯函数、零依赖的公式解析与求值模块，落实用户已确认的**方案 A**（源码保留公式注释 + 显示计算值，公式结果不破坏原始 Markdown）。

**本阶段已完成**：公式引擎 `src/utils/tableFormula.ts`（717 行）+ 测试 `tests/tableFormula.test.ts`（30 测试全绿）。

**本阶段未做（剩余增量，见 §5/§7）**：
- 公式引擎**尚未接入表格编辑/渲染管线**（独立模块，当前无任何 src 文件 import 它）——接入需在真机验证表格单元格渲染与编辑回写。
- P0-6 编辑补强：表格动作扩展（排序/移动/填充柄）、TSV/Excel 粘贴、宽表预览（横向滚动 + 列冻结）。
- 复制导出：Markdown/HTML/TSV/PNG（PNG 复用 export_image 链路）。

---

## §1 完成内容

### 1.1 公式引擎 `src/utils/tableFormula.ts`（新增，717 行，独立纯函数模块）

**设计原则**：独立解析器，**禁止 eval/Function**（任务书硬约束）；纯函数、无 DOM 依赖、node --test 可直接测试；公式结果以 HTML 注释形式保留在单元格源码中（方案 A），显示值为注释前的文本。

**模块分层**：

| 层 | 导出 API | 职责 |
|---|---|---|
| 地址 | `colIndexToLetters` / `lettersToColIndex` / `parseCellRef` / `parseRangeRef` / `rangeCells` / `refToCellKey` / `cellKeyToRef` | 电子表格式地址（A1 风格，0 基行列），范围方向自动规范化 |
| 数值 | `parseNumber` / `formatNumber` | 忽略千分位逗号；formatNumber 消除浮点尾差（0.1+0.2→'0.3'） |
| 词法 | `tokenize` | 剥离前导 `=`，切分 num/ident/op/lparen/rparen/comma/colon |
| 语法 | `Parser`（递归下降）/ `parseFormula` | 产出 `FormulaAst`（number/ref/range/neg/binary/call）；失败返回 PARSE 错误与中文说明 |
| 求值 | `evaluateFormulaInTable` / `resolveCell` / `evaluateNode` / `collectFunctionValues` | 四则优先级 + 括号 + 一元负号 + 左结合；公式单元格递归求值（memo + visiting 集循环检测） |
| 函数 | SUM / AVERAGE / MIN / MAX / COUNT | 多参数、范围、标量混用；范围跳过越界与非数值单元格 |
| 错误 | `FormulaErrorKind` | PARSE（语法）/ REF（越界直接引用）/ CIRCULAR（循环）/ DIV_ZERO（除零或 AVERAGE 空范围） |
| 存储 | `encodeFormulaCell` / `decodeFormulaCell` / `extractFormulaCells` | 方案 A：`值 <!--zeditor-formula:公式-->`，扫描表格网格提取公式单元格 |
| 依赖 | `buildDependencyGraph` / `buildReverseGraph` / `detectCycles`（DFS 三色）/ `findDependents`（BFS 传递闭包） | 增量重算的依赖分析 |
| 重算 | `recalculateGrid`（全量）/ `recalculateAfterChange`（增量：只重算变更 + 传递依赖）/ `recalculateTable`（端到端：扫注释→重算→回写值保留注释，出错单元格保持原样） | 计算值回写，公式注释始终保留 |

**求值语义（明确定义）**：
- 值单元格非数值：算术参与时视为 0，聚合（SUM/COUNT 等）时跳过。
- 越界**直接引用** → REF；越界**范围单元格** → 跳过（视为空）。
- AVERAGE 空范围 → DIV_ZERO；SUM/MIN/MAX/COUNT 空 → 0。
- 除零 → DIV_ZERO；循环引用 → CIRCULAR（直接 + 传递）。

### 1.2 测试 `tests/tableFormula.test.ts`（新增，30 测试）

覆盖：列字母往返、parseCellRef/parseRangeRef 规范化、parseNumber/formatNumber、tokenize/parseFormula 非法拒绝、四则优先级括号左结合、单元格引用算术、一元负号、SUM/AVERAGE/MIN/MAX/COUNT、多参数标量、COUNT/AVERAGE 跳非数值、空范围语义、REF/DIV_ZERO/PARSE/CIRCULAR（直接+传递）、buildDependencyGraph/detectCycles/findDependents、encode/decode 往返、extractFormulaCells、recalculateTable（重算+保留注释+源值传播+出错保持原样+浮点格式化）、recalculateAfterChange 增量、公式引用公式单元格（递归依赖）、collectRefs 范围展开。

fixture：`numGrid`（3×3 数字）、`salesGrid`（数量×单价=金额，合计用 SUM，复现任务书示例 `=SUM(A1:A10)`/`=AVERAGE(B2:B8)`/`=A1+B1`/`=C2*D2` 形态）。

---

## §2 文件清单

**新增（untracked）**：
- `src/utils/tableFormula.ts`（717 行，公式引擎）
- `tests/tableFormula.test.ts`（30 测试）

**修改（tracked）**：本阶段**未修改任何既有文件**（引擎为独立模块，尚未接入 UI/渲染管线）。

---

## §3 调用链（当前 + 未来接入点）

**当前**：引擎为独立模块，无调用方（零回归风险，也暂无用户可见价值）。`node --test tests/tableFormula.test.ts` 直接验证。

**未来接入点（剩余增量，需真机）**：
1. **渲染**：表格单元格含公式注释时，显示计算值（`recalculateTable` 产出值网格 → 渲染层显示值，源码保留注释）。接入点：`src/utils/markdownTable.ts`（表格解析/重建）+ 渲染管线（`markdownEnhancers.tsx` / WYSIWYG 表格单元格 `WysiwygEditor.tsx`）。
2. **编辑**：用户编辑公式单元格 → 触发 `recalculateAfterChange`（增量）→ 回写计算值。接入点：`markdownTable.ts` 的 `applyTableAction` / 编辑器粘贴链路。
3. **P0-6 动作**：`markdownTable.ts` 的 `TableAction` 枚举扩展 sort/move/fill（纯函数），UI 接线（`TableToolbar` / `EditorContextMenu` / `WysiwygChrome`）。

---

## §4 测试与验收

| 质量门 | 结果 |
|---|---|
| `node --test tests/tableFormula.test.ts` | **30 通过 / 0 失败** |
| `npm test`（全量） | **1079 通过 / 0 失败** |
| `npm run lint`（eslint） | **exit 0，无错误** |
| `npm run build`（tsc -b && vite build） | **exit 0，built in 2.08s** |
| Rust（cargo） | 不受影响（本阶段纯前端 TS 模块） |

**验收对照（任务书 P0-7）**：
- ✅ 独立公式解析器（禁 eval/Function）：递归下降 Parser，无任何 eval/Function/new Function。
- ✅ SUM/AVERAGE/MIN/MAX/COUNT + 四则运算：全部实现并测试。
- ✅ 单元格引用 + 基础表达式：A1 风格引用、范围、优先级、括号。
- ✅ 循环引用检测：detectCycles（DFS 三色）+ resolveCell visiting 集，直接/传递循环均报 CIRCULAR。
- ✅ 无效引用检测：越界直接引用报 REF。
- ✅ 增量重算：recalculateAfterChange（只重算变更 + 传递依赖）。
- ✅ 公式结果不破坏原始 Markdown（方案 A）：encodeFormulaCell 保留公式注释，recalculateTable 回写值时注释始终保留；出错单元格保持原样。
- ⏳ 接入表格编辑/渲染（用户可见）：未做（剩余增量，需真机）。

---

## §5 剩余风险与未验证项

1. **引擎未接入 UI（关键）**：当前无任何 src 文件 import `tableFormula.ts`。引擎仅通过单元测试验证，**无真机/端到端验证**。用户尚不能在表格中输入公式看到计算值——接入是剩余增量的核心。
2. **方案 A 注释保留待真机验证**：公式以 HTML 注释 `<!--zeditor-formula:...-->` 存于单元格源码。需验证：(a) markdown-it 解析表格单元格时注释是否保留在源码、(b) 渲染是否只显示值（html:true 时注释隐藏，html:false 时可能显示为文本）、(c) 编辑回写不丢注释。这是接入时的首要验证点。
3. **大表格性能**：`recalculateTable` 为全量重算 O(公式单元格 × 依赖深度)；大表格应走 `recalculateAfterChange` 增量。接入时需按文档大小选择路径（呼应 largeDocument 阈值）。
4. **P0-6 编辑补强未做**：排序/移动/填充柄、TSV/Excel 粘贴、宽表预览均为剩余增量。其中排序/移动/填充的**纯函数层**可低风险追加（扩展现有 markdownTable.ts TableAction 模式），但 **UI 接线需真机**。
5. **复制导出未做**：Markdown/HTML/TSV/PNG 导出为剩余增量（PNG 复用 export_image 链路）。
6. **平台验证**：本阶段纯前端逻辑，Windows 上 npm/cargo 质量门全绿；macOS/Linux 不受影响（无平台特定代码）。真机表格交互 **NOT RUN**。

---

## §6 Git 状态

- 分支 `fix/code-file-highlighting`（HEAD 10a04d9，v0.7.2），阶段 0/1/2/3 累积**均未提交**（用户未要求提交）。
- 本阶段新增（untracked）：`src/utils/tableFormula.ts`、`tests/tableFormula.test.ts`。
- 本阶段未修改既有 tracked 文件。
- 全仓累积（阶段 0-3）：14 个 tracked 文件 +382/−33，另有 themes/、docs/、5 个主题测试文件、schema/loader/themeSettings/tableFormula 等 untracked。

---

## §7 停止门禁（等待用户确认）

阶段 3 公式引擎核心（P0-7）已完成、全绿、零回归。按阶段门禁工作流在此停止。请确认：

1. **是否认可公式引擎（P0-7）作为阶段 3 的核心交付单元？**（独立、纯函数、30 测试、禁 eval/Function、方案 A 存储、循环/越界检测、增量重算均已实现并验证）

2. **剩余增量如何排期？** 阶段 3 尚余：
   - (a) 公式引擎接入表格编辑/渲染管线（用户可见，需真机）；
   - (b) P0-6 编辑补强（排序/移动/填充柄 + TSV/Excel 粘贴 + 宽表预览）；
   - (c) 复制导出（Markdown/HTML/TSV/PNG）。
   请选择：**现在继续做 (a)(b)(c)**，还是**将公式引擎视为阶段 3 交付、直接进入阶段 4（导出专业化）**？

3. **真机验证**：(a)(b) 涉及表格 UI 交互，需 Windows 真机运行 Zeditor 验证（公式输入→显示计算值、表格动作、粘贴）。本机仅能验证逻辑层（单元测试）。是否接受"逻辑层已验证 + UI 接线待真机"作为本阶段验收口径？

> 提示：排序/移动/填充的纯函数层可低风险追加（不需真机即可单测）；UI 接线与方案 A 注释保留验证需真机。

---

*报告结束。等待用户确认后进入下一阶段或继续阶段 3 剩余增量。*
