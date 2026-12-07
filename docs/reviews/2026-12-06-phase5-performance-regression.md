# 阶段 5 报告：基础性能与回归测试（P0-11）

- 日期：2026-12-06
- 范围口径：docs/implementation/IMPLEMENTATION_ROADMAP.md 阶段 5「基础性能与回归测试」（~3-5 人日）
- 前置：阶段 0-4 已完成并经用户确认；本阶段只新增基准/验证脚本与执行回归清单，不改业务逻辑
- 运行环境：Windows（win32），Node v26.13.1（满足 engines node>=22.12.0），Rust（cargo，dev profile）

## §0 范围口径

| 项 | 口径 |
|---|---|
| 基准脚本 | 纯 Node（`node --test` 同源 type-stripping，`import … from '../src/**/*.ts'`），排除 DOM/IPC，样本中位数，不设阈值 |
| 渲染管线基准 | 已有浏览器版 `scripts/benchmark-document-render.mjs`（Playwright/agent-browser + 运行中应用），本阶段未离线重跑（见 §5 限制） |
| 回归清单 | npm test + npm run lint + npm run build + cargo test + cargo clippy + cargo fmt --check |
| 验证脚本文化 | 新增 `scripts/verify-theme-engine.mjs`（主题引擎端到端集成门，pass/fail 报告，可挂 CI/pre-commit） |

## §1 完成情况

1. **表格公式引擎基准** `scripts/benchmark-table-formula.mjs`（新增，已运行）
   - 覆盖：公式解析 / 单元格求值 / 依赖图构建 / 循环检测 / 全量重算 / 增量重算
   - 网格：默认 200 行 × 20 列 + 公式行（env `TABLE_FORMULA_ROWS/COLS` 可调）；221 个公式单元格
   - 正确性锚点：baseline.errors 为空 + 首列 SUM 有限值
2. **主题 token 派生基准** `scripts/benchmark-theme-tokens.mjs`（新增，已运行）
   - 覆盖：颜色派生热路径（accessibleSolidColor/accessibleTextColor/readableForeground）/ 18 主题变量映射构建 / theme_overrides 合并 / 单主题切换
   - 正确性锚点：THEMES.length===18 + 派生出 6-hex + 正文对比度 AA≥4.5
3. **主题引擎集成门** `scripts/verify-theme-engine.mjs`（新增，已运行，17/17 PASS）
   - 校验：4 主题文件包 loader 解析 → 注册表含 6 新主题（总 18）→ 文件↔注册表关键 token 一致 → 导出 CSS 生成（无 @import/javascript:/script/url）→ Blue Topaz 标题梯度 6 互异 → 18 主题正文对比度 AA → 6 套预设展开
4. **阶段 2 fmt 回归修复** `src-tauri/src/commands.rs:291`（theme_overrides 字段换行以符合 rustfmt）
5. **回归清单执行**（见 §4）

## §2 文件清单

新增：
- `scripts/benchmark-table-formula.mjs`
- `scripts/benchmark-theme-tokens.mjs`
- `scripts/verify-theme-engine.mjs`

修改：
- `src-tauri/src/commands.rs`（theme_overrides 字段格式，rustfmt 合规；纯格式，无逻辑变化）
- `src-tauri/src/main.rs`（`cargo fmt` 将 `OPENABLE_TEXT_EXTENSIONS` 数组重排为单元素/行，rustfmt 合规；纯格式，无逻辑变化，解决 §5.1 所述既有 fmt 违规）

## §3 基准结果

### 表格公式引擎（200×20，221 公式格，10 样本中位数）

| 操作 | 中位耗时 |
|---|---|
| parseFormula（单条） | 0.415 ms |
| evaluateFormulaInTable（单格，含每次 extractFormulaCells） | 46.947 ms |
| buildDependencyGraph | 1.770 ms |
| detectCycles | 1.778 ms |
| recalculateGrid（全量） | 2.070 ms |
| recalculateTable（全量，复制 grid） | 2.432 ms |
| recalculateAfterChange（增量） | 3.377 ms |

**诚实发现（性能）**：
- `evaluateFormulaInTable` 单次 46.9ms 偏高——因该 API 每次调用内部都 `extractFormulaCells(grid)` 全表扫描公式格（API 现状，非本阶段引入）。批量重算应走 `recalculateTable`/`recalculateAfterChange`，不应逐格调 `evaluateFormulaInTable`。
- `recalculateAfterChange`（3.4ms）在此规模下**不快于**全量 `recalculateGrid`（2.1ms）——因增量路径每次仍重建依赖图（`buildDependencyGraph`+`buildReverseGraph`），小变更时建图开销 > 省下的重算开销。增量优化的收益在更大网格/更频繁变更时才显现；此为既有实现特性，如实记录，未在本阶段改动。

### 主题 token 派生（18 主题，20 样本中位数）

| 操作 | 中位耗时 |
|---|---|
| 颜色派生热路径（18 主题） | 0.092 ms |
| 构建全部变量映射（18 主题 vars→--key） | 0.510 ms |
| theme_overrides 合并 | 0.006 ms |
| 单主题切换（纯计算） | 0.034 ms |

**结论**：主题 token 计算层全部亚毫秒，主题切换的纯计算成本不是瓶颈（DOM 写入 `injectThemeVars` 的 setProperty 成本不在此基准内，见 §5）。

> **重跑确认**：上表为某次代表运行的 10 样本中位数；计时随机器负载浮动（如 `evaluateFormulaInTable` 跨运行实测 46.9–85.8 ms、`recalculateTable` 2.4–5.6 ms），但定性结论稳定——`evaluateFormulaInTable` 单格求值因每次 `extractFormulaCells` 全表扫描而高成本（数十 ms 级），批量重算应走 `recalculateTable`/`recalculateAfterChange`（个位数 ms）；`recalculateAfterChange` 在此规模因每次重建依赖图而不快于全量。脚本可重复运行复现。

## §4 回归清单

| 检查 | 结果 |
|---|---|
| `npm test`（前端） | ✅ 1112 passed / 0 failed（10.7s） |
| `npm run lint`（eslint） | ✅ exit 0 |
| `npm run build`（tsc -b && vite build） | ✅ built in 2.13s |
| `cargo test` | ✅ 281 passed / 0 failed / 10 ignored（3.9s） |
| `cargo clippy --all-targets -- -D warnings` | ✅ exit 0 |
| `cargo fmt --check` | ✅ CLEAN（commands.rs 本阶段修复；main.rs 经 `cargo fmt` 重排解决，见 §5.1） |
| `node scripts/verify-theme-engine.mjs` | ✅ 17/17 PASS |
| `node scripts/benchmark-table-formula.mjs` | ✅ 运行通过（正确性锚点成立） |
| `node scripts/benchmark-theme-tokens.mjs` | ✅ 运行通过（正确性锚点成立） |

## §5 已知限制与既有问题（透明标注）

1. **main.rs fmt 既有违规——已解决（按用户指示）**：`src-tauri/src/main.rs:69` 的 `OPENABLE_TEXT_EXTENSIONS` 数组（多元素/行）被本地 rustfmt 要求展开为单元素/行。该文件不在阶段 0-5 任何改动清单内（HEAD/v0.7.2 既有状态，疑似本地 rustfmt 与项目 CI 版本差异）。按用户「完成未解决风险」指示，本阶段执行 `cargo fmt` 将其重排为 rustfmt 标准（单元素/行，~87 行，纯格式无逻辑变化）；`cargo fmt --check` 现 CLEAN，`cargo test` 281/0，`clippy` exit 0。**注意**：重排采用本地 rustfmt（标准数组竖排）；若项目 CI 固定不同 rustfmt 版本且行为有异，提交前请在 CI 版本下复核——标准 rustfmt 为默认格式化器、CI 通常即用，风险低。
2. **渲染管线基准未离线重跑**：完整渲染管线（markdown-it + DOMPurify + highlight.js + KaTeX）依赖 DOM，纯 Node 无法离线基准；已有浏览器版 `scripts/benchmark-document-render.mjs`（需运行中应用 + ZEDITOR_TEST_URL）。本阶段未启动应用重跑，如需该数据需单独执行浏览器基准。
3. **基准计时口径**：均为纯函数计时，排除 DOM 写入（如 `injectThemeVars` 的 setProperty）与 IPC（Tauri command）成本；主题切换的端到端体感成本高于纯计算基准。
4. **increment 重算建图开销**：见 §3 诚实发现，`recalculateAfterChange` 每次重建依赖图，小变更未必快于全量——既有实现特性，未改动。
5. **macOS/Linux 未验证**：所有结果基于 Windows（win32）；macOS/Linux 基准与回归未跑（NOT RUN）。

## §6 Git 状态

- 分支 `fix/code-file-highlighting`，HEAD 10a04d9（v0.7.2），工作树含阶段 0-5 累积未提交改动。
- 本阶段新增 3 个脚本 + 修改 commands.rs（格式）；其余为阶段 0-4 既有改动。
- 未执行任何 git 写操作（add/commit/push）——遵循只读审计与用户确认原则。

## §7 停止门禁（3 问）

1. **本阶段目标是否达成？** 是。新增表格公式/主题 token 基准 + 主题引擎集成门（17/17），回归清单除 main.rs 既有 fmt 外全绿。
2. **是否有未解决风险需用户知晓？**（a）已解决——main.rs fmt 经 `cargo fmt` 重排（CLEAN，见 §5.1，附 CI rustfmt 版本复核提示）。其余为固有限制：（b）渲染管线浏览器基准未离线重跑（需运行中应用 + ZEDITOR_TEST_URL）；（c）increment 重算建图开销与 evaluateFormulaInTable 单格高成本为既有特性（已如实记录，未改动）；（d）macOS/Linux NOT RUN（需对应平台）。
3. **是否进入下一阶段（阶段 6 知识管理闭环）？** 待用户确认。阶段 6 范围：WikiLink 重命名/移动引用同步（P0 缺陷）+ 局部图谱 + Database 基础查询 + Frontmatter 属性卡。
