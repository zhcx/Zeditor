import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDependencyGraph,
  buildReverseGraph,
  collectRefs,
  colIndexToLetters,
  decodeFormulaCell,
  detectCycles,
  encodeFormulaCell,
  evaluateFormulaInTable,
  extractFormulaCells,
  findDependents,
  formatNumber,
  lettersToColIndex,
  parseCellRef,
  parseFormula,
  parseNumber,
  parseRangeRef,
  rangeCells,
  recalculateAfterChange,
  recalculateGrid,
  recalculateTable,
  tokenize,
} from '../src/utils/tableFormula.ts';

/** 3×3 数字网格，供函数与算术求值测试。 */
const numGrid = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

/** 业务示例网格：数量 × 单价 = 金额，合计用 SUM。 */
const salesGrid = () => [
  ['名称', '数量', '单价', '金额'],
  ['苹果', '3', '2.5', ''],
  ['橙子', '2', '3.0', ''],
  ['合计', '', '', ''],
];

// ===== 单元格地址 =====

test('colIndexToLetters / lettersToColIndex 往返一致', () => {
  assert.equal(colIndexToLetters(0), 'A');
  assert.equal(colIndexToLetters(25), 'Z');
  assert.equal(colIndexToLetters(26), 'AA');
  assert.equal(colIndexToLetters(27), 'AB');
  assert.equal(lettersToColIndex('A'), 0);
  assert.equal(lettersToColIndex('Z'), 25);
  assert.equal(lettersToColIndex('AA'), 26);
  assert.equal(lettersToColIndex('AB'), 27);
  assert.equal(lettersToColIndex('12'), null);
});

test('parseCellRef 解析电子表格式地址', () => {
  assert.deepEqual(parseCellRef('A1'), { col: 0, row: 0 });
  assert.deepEqual(parseCellRef('B2'), { col: 1, row: 1 });
  assert.deepEqual(parseCellRef('AA10'), { col: 26, row: 9 });
  assert.equal(parseCellRef('1A'), null);
  assert.equal(parseCellRef('A0'), null);
  assert.equal(parseCellRef(''), null);
});

test('parseRangeRef 规范化方向并展开范围', () => {
  assert.deepEqual(parseRangeRef('A1:B3'), { from: { col: 0, row: 0 }, to: { col: 1, row: 2 } });
  // 反向范围自动规范化
  assert.deepEqual(parseRangeRef('B3:A1'), { from: { col: 0, row: 0 }, to: { col: 1, row: 2 } });
  assert.equal(parseRangeRef('A1'), null);
  assert.equal(rangeCells(parseRangeRef('A1:B2')!).length, 4);
});

// ===== 数值工具 =====

test('parseNumber 解析数值并忽略千分位', () => {
  assert.equal(parseNumber('100'), 100);
  assert.equal(parseNumber('2.5'), 2.5);
  assert.equal(parseNumber('-3'), -3);
  assert.equal(parseNumber('1,000'), 1000);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber('苹果'), null);
  assert.equal(parseNumber('12px'), null);
});

test('formatNumber 消除浮点尾差', () => {
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(7.5), '7.5');
  assert.equal(formatNumber(45), '45');
  assert.equal(formatNumber(-3), '-3');
});

// ===== Tokenizer / Parser =====

test('tokenize 剥离前导等号并切分 token', () => {
  const tokens = tokenize('=SUM(A1:A10)');
  assert.ok(Array.isArray(tokens));
  assert.equal(tokens.length, 6); // SUM ( A1 : A10 )
});

test('parseFormula 拒绝非法语法', () => {
  assert.equal(parseFormula('').ok, false);
  assert.equal(parseFormula('=SUM(').ok, false);
  assert.equal(parseFormula('=1+').ok, false);
  assert.equal(parseFormula('=FOO(1)').ok, false);
  assert.equal(parseFormula('=A1 B1').ok, false); // 多余内容
  assert.equal(parseFormula('=SUM(,)').ok, false);
});

test('parseFormula 接受合法公式', () => {
  const parsed = parseFormula('=SUM(A1:B3)+C2*2');
  assert.equal(parsed.ok, true);
});

// ===== 算术求值 =====

test('四则运算遵循优先级与括号', () => {
  const g = [['', '']];
  assert.equal(evaluateFormulaInTable('=1+2*3', g).value, 7);
  assert.equal(evaluateFormulaInTable('=(1+2)*3', g).value, 9);
  assert.equal(evaluateFormulaInTable('=10/4', g).value, 2.5);
  assert.equal(evaluateFormulaInTable('=-3+5', g).value, 2);
  assert.equal(evaluateFormulaInTable('=1-2-3', g).value, -4); // 左结合
});

test('单元格引用参与算术', () => {
  assert.equal(evaluateFormulaInTable('=A1+B1', numGrid).value, 3); // 1+2
  assert.equal(evaluateFormulaInTable('=A1*C3', numGrid).value, 9); // 1*9
  assert.equal(evaluateFormulaInTable('=-A1', numGrid).value, -1);
});

// ===== 聚合函数 =====

test('SUM / AVERAGE / MIN / MAX / COUNT', () => {
  assert.equal(evaluateFormulaInTable('=SUM(A1:C3)', numGrid).value, 45);
  assert.equal(evaluateFormulaInTable('=SUM(A1:A3)', numGrid).value, 12); // 1+4+7
  assert.equal(evaluateFormulaInTable('=AVERAGE(A1:A3)', numGrid).value, 4);
  assert.equal(evaluateFormulaInTable('=MIN(A1:C3)', numGrid).value, 1);
  assert.equal(evaluateFormulaInTable('=MAX(A1:C3)', numGrid).value, 9);
  assert.equal(evaluateFormulaInTable('=COUNT(A1:C3)', numGrid).value, 9);
});

test('函数支持多参数与标量', () => {
  assert.equal(evaluateFormulaInTable('=SUM(A1:A3, B1)', numGrid).value, 14); // 12+2
  assert.equal(evaluateFormulaInTable('=MAX(A1, 100)', numGrid).value, 100);
});

test('COUNT/AVERAGE 跳过非数值单元格', () => {
  const mixed = [
    ['1', 'x', '2'],
    ['3', '', '4'],
  ];
  assert.equal(evaluateFormulaInTable('=COUNT(A1:C2)', mixed).value, 4);
  assert.equal(evaluateFormulaInTable('=SUM(A1:C2)', mixed).value, 10);
  assert.equal(evaluateFormulaInTable('=AVERAGE(A1:C2)', mixed).value, 2.5);
});

test('空范围：SUM/MIN/MAX→0，AVERAGE→DIV_ZERO，COUNT→0', () => {
  const text = [['x'], ['y']];
  assert.equal(evaluateFormulaInTable('=SUM(A1:A2)', text).value, 0);
  assert.equal(evaluateFormulaInTable('=MIN(A1:A2)', text).value, 0);
  assert.equal(evaluateFormulaInTable('=MAX(A1:A2)', text).value, 0);
  assert.equal(evaluateFormulaInTable('=COUNT(A1:A2)', text).value, 0);
  assert.equal(evaluateFormulaInTable('=AVERAGE(A1:A2)', text).error, 'DIV_ZERO');
});

// ===== 错误处理 =====

test('越界引用报 REF', () => {
  assert.equal(evaluateFormulaInTable('=Z99', numGrid).error, 'REF');
  assert.equal(evaluateFormulaInTable('=A1+Z99', numGrid).error, 'REF');
});

test('除零报 DIV_ZERO', () => {
  assert.equal(evaluateFormulaInTable('=1/0', numGrid).error, 'DIV_ZERO');
  const zeroGrid = [['5'], ['0']];
  assert.equal(evaluateFormulaInTable('=A1/A2', zeroGrid).error, 'DIV_ZERO'); // 5 / 0
});

test('语法错误报 PARSE', () => {
  assert.equal(evaluateFormulaInTable('=SUM(', numGrid).error, 'PARSE');
  assert.equal(evaluateFormulaInTable('=1+', numGrid).error, 'PARSE');
});

test('循环引用报 CIRCULAR（直接 + 传递）', () => {
  // 直接自引用：A1 = A1 + 1
  const direct = [['']];
  const directFormulas = new Map([['0,0', '=A1+1']]);
  const directResult = recalculateGrid(direct, directFormulas);
  assert.equal(directResult.errors.get('0,0'), 'CIRCULAR');

  // 传递循环：A1 = A2+1，A2 = A1+1
  const transitive = [[''], ['']];
  const transitiveFormulas = new Map([
    ['0,0', '=A2+1'],
    ['1,0', '=A1+1'],
  ]);
  const transitiveResult = recalculateGrid(transitive, transitiveFormulas);
  assert.equal(transitiveResult.errors.get('0,0'), 'CIRCULAR');
  assert.equal(transitiveResult.errors.get('1,0'), 'CIRCULAR');
});

// ===== 依赖图 / 循环检测 =====

test('buildDependencyGraph 收集公式依赖', () => {
  const formulas = new Map([
    ['1,3', '=B2*C2'],
    ['3,3', '=SUM(D2:D3)'],
  ]);
  const graph = buildDependencyGraph(formulas);
  assert.ok(graph.get('1,3')!.has('1,1')); // B2
  assert.ok(graph.get('1,3')!.has('1,2')); // C2
  assert.ok(graph.get('3,3')!.has('1,3')); // D2
  assert.ok(graph.get('3,3')!.has('2,3')); // D3
});

test('detectCycles 检出环、无环返回 null', () => {
  const cyclic = new Map([
    ['0,0', new Set(['1,0'])],
    ['1,0', new Set(['0,0'])],
  ]);
  assert.ok(detectCycles(cyclic) !== null);

  const acyclic = new Map([
    ['3,3', new Set(['1,3'])],
    ['1,3', new Set(['1,1', '1,2'])],
  ]);
  assert.equal(detectCycles(acyclic), null);
});

test('findDependents 传播受影响单元格', () => {
  const formulas = new Map([
    ['1,3', '=B2*C2'],
    ['3,3', '=SUM(D2:D3)'],
  ]);
  const reverse = buildReverseGraph(buildDependencyGraph(formulas));
  const affected = findDependents(reverse, ['1,1']); // B2 变更
  assert.ok(affected.has('1,3')); // 直接依赖
  assert.ok(affected.has('3,3')); // 传递依赖
});

// ===== 方案 A 存储 =====

test('encodeFormulaCell / decodeFormulaCell 往返', () => {
  const cell = encodeFormulaCell('13.5', '=SUM(D2:D3)');
  assert.equal(cell, '13.5 <!--zeditor-formula:=SUM(D2:D3)-->');
  assert.deepEqual(decodeFormulaCell(cell), { value: '13.5', formula: '=SUM(D2:D3)' });
  assert.deepEqual(decodeFormulaCell('普通文本'), { value: '普通文本', formula: null });
});

test('extractFormulaCells 扫描公式注释', () => {
  const grid = salesGrid();
  grid[1][3] = encodeFormulaCell('7.5', '=B2*C2');
  grid[3][3] = encodeFormulaCell('13.5', '=SUM(D2:D3)');
  const formulas = extractFormulaCells(grid);
  assert.equal(formulas.get('1,3'), '=B2*C2');
  assert.equal(formulas.get('3,3'), '=SUM(D2:D3)');
  assert.equal(formulas.size, 2);
});

// ===== 端到端重算 =====

test('recalculateTable 重算公式单元格并保留注释', () => {
  const grid = salesGrid();
  grid[1][3] = encodeFormulaCell('7.5', '=B2*C2');
  grid[2][3] = encodeFormulaCell('6', '=B3*C3');
  grid[3][3] = encodeFormulaCell('13.5', '=SUM(D2:D3)');

  const result = recalculateTable(grid);
  assert.equal(result.errors.size, 0);
  assert.deepEqual(decodeFormulaCell(result.grid[1][3]), { value: '7.5', formula: '=B2*C2' });
  assert.deepEqual(decodeFormulaCell(result.grid[3][3]), { value: '13.5', formula: '=SUM(D2:D3)' });
});

test('recalculateTable 源值变化后传播重算', () => {
  const grid = salesGrid();
  grid[1][3] = encodeFormulaCell('7.5', '=B2*C2');
  grid[2][3] = encodeFormulaCell('6', '=B3*C3');
  grid[3][3] = encodeFormulaCell('13.5', '=SUM(D2:D3)');

  grid[1][1] = '4'; // 数量 3 → 4
  const result = recalculateTable(grid);
  assert.equal(decodeFormulaCell(result.grid[1][3]).value, '10'); // 4 × 2.5
  assert.equal(decodeFormulaCell(result.grid[3][3]).value, '16'); // 10 + 6
});

test('recalculateTable 出错单元格保持原样并记录错误', () => {
  const grid = salesGrid();
  grid[1][3] = encodeFormulaCell('err', '=Z99'); // 越界引用
  const result = recalculateTable(grid);
  assert.equal(result.errors.get('1,3'), 'REF');
  assert.equal(result.grid[1][3], 'err <!--zeditor-formula:=Z99-->'); // 保持原样
});

test('recalculateTable 浮点结果格式化', () => {
  const grid = [['', ''], ['0.1', ''], ['0.2', '']];
  // 公式单元格放在 B1（row0,col1）= 0.1+0.2，引用值单元格 A2/A3，避免自引用
  grid[0][1] = encodeFormulaCell('x', '=A2+A3');
  const result = recalculateTable(grid);
  assert.equal(decodeFormulaCell(result.grid[0][1]).value, '0.3');
});

test('recalculateAfterChange 只重算受影响公式', () => {
  const grid = salesGrid();
  const formulas = new Map([
    ['1,3', '=B2*C2'],
    ['2,3', '=B3*C3'],
    ['3,3', '=SUM(D2:D3)'],
  ]);
  grid[1][1] = '4'; // B2 变更
  const result = recalculateAfterChange(grid, formulas, ['1,1']);
  assert.equal(result.values.get('1,3'), 10); // 4 × 2.5
  assert.equal(result.values.get('3,3'), 16); // 10 + 6（传递）
  assert.equal(result.values.has('2,3'), false); // 未受 B2 影响
});

// ===== 递归公式求值 =====

test('公式引用公式单元格（递归依赖）', () => {
  const grid = salesGrid();
  const formulas = new Map([
    ['1,3', '=B2*C2'],
    ['2,3', '=B3*C3'],
    ['3,3', '=SUM(D2:D3)'],
  ]);
  const result = recalculateGrid(grid, formulas);
  assert.equal(result.values.get('1,3'), 7.5);
  assert.equal(result.values.get('2,3'), 6);
  assert.equal(result.values.get('3,3'), 13.5); // SUM 递归解析 D2/D3
});

test('collectRefs 展开范围引用', () => {
  const parsed = parseFormula('=SUM(A1:B2)');
  assert.ok(parsed.ok);
  const refs = collectRefs(parsed.ast);
  assert.equal(refs.length, 4); // A1,B1,A2,B2
});
