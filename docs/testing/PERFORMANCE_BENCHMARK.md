# Zeditor 性能基准（Performance Benchmark）

> 阶段 5 建立基准脚本与数据，阶段 10 复核。本文汇总测量方法与结果。所有指标有测试数据，不主观判断。

## 1. 基准脚本与方法

| 脚本 | 类型 | 方法 |
| --- | --- | --- |
| `scripts/benchmark-table-formula.mjs` | 纯 Node | `measure(fn)` 跳过前 2 样本（WARMUPS），取 ITERATIONS(10) 中位数；`performance.now()`；env `TABLE_FORMULA_ROWS`(200)/`COLS`(20) |
| `scripts/benchmark-theme-tokens.mjs` | 纯 Node | 同上；env `THEME_TOKEN_ITERATIONS`(20)/`WARMUPS`(3) |
| `scripts/verify-theme-engine.mjs` | 纯 Node | 集成门（非计时），17 项断言 |
| `scripts/benchmark-document-*.mjs` | 浏览器 | Playwright/agent-browser + 运行中应用（`ZEDITOR_TEST_URL`） |

## 2. 表格公式引擎基准（200×20，221 公式格，中位数）

| 操作 | 耗时 | 说明 |
| --- | --- | --- |
| `parseFormula` | 0.4–0.7ms | 单公式解析 |
| `evaluateFormulaInTable` | 46.9–85.8ms | **高成本**：每调用内部 `extractFormulaCells` 全表扫描（既有特性，非缺陷） |
| `buildDependencyGraph` | 1.8–3.5ms | 依赖图构建 |
| `detectCycles` | 1.8–4.4ms | 循环检测 |
| `recalculateGrid` | 2.1–5.4ms | 全量重算 |
| `recalculateTable` | 2.4–5.6ms | 主入口（复制 grid 不变更输入） |
| `recalculateAfterChange` | 3.4–7.0ms | 增量重算（每次重建依赖图，**未必快于全量**——既有特性） |

**诚实标注**：计时随负载浮动（46.9–85.8ms），但定性结论稳定。`evaluateFormulaInTable` 单格高成本与 `recalculateAfterChange` 建图开销为既有 API 特性（非回归）；批量场景应使用 `recalculateTable`（2–6ms）。

## 3. 主题 token 派生基准（18 主题，中位数）

| 操作 | 耗时 |
| --- | --- |
| `derivationHotpath`（accessibleSolidColor/Text/readableForeground/contrastRatio） | 0.09–0.15ms |
| `buildAllVariableMaps`（逐主题变量映射） | 0.51–0.69ms |
| `mergeAllOverrides`（theme_overrides 合并） | 0.006–0.01ms |
| `singleThemeSwitch` | 0.034–0.058ms |

**结论**：token 计算全亚毫秒，非主题切换瓶颈；DOM `setProperty` 成本不在内（浏览器基准范畴）。

## 4. 渲染管线基准（浏览器，需运行应用）

`benchmark-document-render.mjs` 覆盖 1MB/5MB Markdown 文档、大量图片文档的渲染耗时。**未离线重跑**（需运行中应用 + `ZEDITOR_TEST_URL`）——NOT RUN。既有脚本覆盖该需求。

## 5. 性能测试覆盖矩阵（任务书要求）

| 场景 | 覆盖状态 |
| --- | --- |
| 1MB/5MB Markdown 文档 | 浏览器基准脚本既有（未离线重跑） |
| 大量图片文档 | 浏览器基准既有 |
| 1000+ 文件工作区 | 文件树虚拟化延后（懒加载已缓解，`renderNodes` 递归全量无虚拟化） |
| 大量 WikiLink 文档库 | 知识索引 `MAX_SCAN_FILES=3000` 截断，全量重扫有界 |
| 500+ 节点图谱 | 局部图谱（1–2 跳）缓解；全局基准未测 |
| 大型表格 | 表格公式基准（200×20）+ `largeDocument` 阈值 |
| 多主题连续切换 | token 派生基准（亚毫秒）；DOM 切换未测 |
| 大批量图片转换 | WebP 优化（`optimize_image_asset`）逐张处理 |
| 多文档同开 | 编辑器 model 切换（非重建） |

## 6. SSE 流式性能（阶段 10）

`ai/client.rs` SSE 事件循环从 O(n²)（`buffer[pos+2..].to_string()` 每事件复制整个余量）优化为 O(n)（偏移 `start` + `split_off` 一次性裁前缀）。语义保持（协议行为不变）。无专用流式基准脚本——定性修复。

## 7. 已知缺口

- 渲染管线/文档打开/状态基准未离线重跑（需运行应用）。
- 1000+ 文件工作区、500+ 节点图谱、多主题连续切换的 DOM 级基准未测。
- 首次启动时间、内存、CPU、IPC 开销未专项测量（既有 `verify-desktop-reliability.mjs`/`benchmark-recovery-traffic.mjs` 部分覆盖）。
- macOS/Linux 性能未测（NOT RUN）。