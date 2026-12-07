// 表格公式引擎基准（纯 Node，无浏览器）：测量 src/utils/tableFormula.ts 的
// 解析 / 求值 / 依赖图 / 循环检测 / 全量重算 / 增量重算 的纯函数性能。
// 网格：ROWS×COLS 数值 + 每行一个公式列（=A{r}+B{r}）+ 一行公式（每列 =SUM）。
// 时间只报告、不设阈值（避免机器负载导致抖动），沿用 scripts/ 基准脚本约定。
// 用法：node scripts/benchmark-table-formula.mjs
//   可选环境变量：TABLE_FORMULA_ROWS / TABLE_FORMULA_COLS / TABLE_FORMULA_ITERATIONS / TABLE_FORMULA_WARMUPS
import assert from 'node:assert/strict';
import {
  colIndexToLetters,
  parseFormula,
  evaluateFormulaInTable,
  encodeFormulaCell,
  extractFormulaCells,
  buildDependencyGraph,
  detectCycles,
  recalculateGrid,
  recalculateAfterChange,
  recalculateTable,
} from '../src/utils/tableFormula.ts';

const ROWS = Number(process.env.TABLE_FORMULA_ROWS || 200);
const COLS = Number(process.env.TABLE_FORMULA_COLS || 20);
const ITERATIONS = Number(process.env.TABLE_FORMULA_ITERATIONS || 10);
const WARMUPS = Number(process.env.TABLE_FORMULA_WARMUPS || 2);
assert.ok(ROWS >= 2 && COLS >= 2, 'ROWS/COLS must be >= 2');

// 构造测量网格：数值基座 + 公式列（引用当前行前两列）+ 公式行（每列 SUM）。
function buildGrid() {
  const grid = [];
  for (let r = 0; r < ROWS; r += 1) {
    const row = [];
    for (let c = 0; c < COLS; c += 1) row.push(String(r * COLS + c + 1));
    row.push(encodeFormulaCell('0', `=A${r + 1}+B${r + 1}`));
    grid.push(row);
  }
  const sumRow = [];
  for (let c = 0; c < COLS + 1; c += 1) {
    const col = colIndexToLetters(c);
    sumRow.push(encodeFormulaCell('0', `=SUM(${col}1:${col}${ROWS})`));
  }
  grid.push(sumRow);
  return grid;
}

const grid = buildGrid();
const formulaCells = extractFormulaCells(grid);
const formulas = [...formulaCells.values()];

// 正确性锚点：基线网格应无公式错误，且首列 SUM 产出有限数值。
const baseline = recalculateTable(grid);
assert.equal(baseline.errors.size, 0, 'baseline grid should have no formula errors');
const firstSum = Number(baseline.grid[ROWS][0].split(' ')[0]);
assert.ok(Number.isFinite(firstSum), 'column SUM should produce a finite value');

const measure = (fn) => {
  const samples = [];
  for (let i = 0; i < WARMUPS + ITERATIONS; i += 1) {
    const start = performance.now();
    fn();
    if (i >= WARMUPS) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return Number(samples[Math.floor(samples.length / 2)].toFixed(3));
};

const report = {
  node: process.version,
  platform: process.platform,
  grid: { rows: ROWS, cols: COLS, formulaCells: formulaCells.size },
  iterations: ITERATIONS,
  warmups: WARMUPS,
  timingScope: 'Node 纯函数计时，排除 DOM/IPC；样本中位数，不设阈值。evaluateFormulaInTable 含每次 extractFormulaCells 开销（API 现状）。',
  results: {},
};

report.results.parseFormulaMedianMs = measure(() => {
  for (const formula of formulas) parseFormula(formula);
});

report.results.evaluateFormulaInTableMedianMs = measure(() => {
  for (const formula of formulas) evaluateFormulaInTable(formula, grid);
});

report.results.buildDependencyGraphMedianMs = measure(() => {
  buildDependencyGraph(formulaCells);
});

report.results.detectCyclesMedianMs = measure(() => {
  detectCycles(buildDependencyGraph(formulaCells));
});

report.results.recalculateGridMedianMs = measure(() => {
  recalculateGrid(grid, formulaCells);
});

report.results.recalculateTableMedianMs = measure(() => {
  recalculateTable(grid);
});

// 增量重算：改动单个数值单元格（0,0），只重算受影响的公式单元格。
// 注意：当前 API 每次调用都重建依赖图，故小变更时未必快于全量——如实报告。
report.results.recalculateAfterChangeMedianMs = measure(() => {
  recalculateAfterChange(grid, formulaCells, ['0,0']);
});

console.log(JSON.stringify(report, null, 2));