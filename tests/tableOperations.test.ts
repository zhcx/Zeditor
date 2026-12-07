import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTableAction,
  autoIncrementValue,
  cellPositionAt,
  compareTableCells,
  fillCells,
  moveColumn,
  moveRow,
  parseTableAt,
  sortTableColumn,
  type TableEdit,
} from '../src/utils/markdownTable.ts';

// 三列表格：名称（文本列 0）、数量（数值列 1）、等级（文本列 2）。表体初始顺序刻意打乱，
// 便于断言排序/移动结果。表格即整个文档（from=0），编辑结果可直接对 edit.text 断言。
const doc = [
  '| 名称 | 数量 | 等级 |',
  '| --- | ---: | :---: |',
  '| 香蕉 | 30 | B |',
  '| 苹果 | 10 | A |',
  '| 樱桃 | 20 | C |',
].join('\n');

const offsetOf = (needle: string): number => {
  const index = doc.indexOf(needle);
  assert.notEqual(index, -1, `fixture 缺少 ${needle}`);
  return index;
};

/** 把编辑应用回文档，得到编辑后的完整文本。 */
const applyEdit = (base: string, edit: TableEdit): string =>
  base.slice(0, edit.from) + edit.text + base.slice(edit.to);

/** 解析文本并返回正文行（去对齐分隔行）的单元格文本矩阵。 */
const bodyOf = (text: string): string[][] => {
  const table = parseTableAt(text, 0);
  assert.ok(table, '期望解析出表格');
  return table.rows.filter((_row, index) => index !== 1).map((row) => row.cells.map((cell) => cell.text));
};

test('compareTableCells: 空值沉底、数值优先、否则按 locale', () => {
  assert.equal(compareTableCells('2', '10'), -1, '数值比较 2 < 10');
  assert.equal(compareTableCells('10', '2'), 1);
  assert.equal(compareTableCells('', '1'), 1, '空值排最后');
  assert.equal(compareTableCells('1', ''), -1);
  assert.equal(compareTableCells('', ''), 0);
  assert.equal(compareTableCells('1,000', '999'), 1, '千分位解析为 1000 > 999');
});

test('sortTableColumn 按数值列升序/降序，表头不动', () => {
  const offset = offsetOf('30');
  assert.equal(cellPositionAt(parseTableAt(doc, offset)!, offset)?.column, 1);

  const asc = sortTableColumn(doc, offset, 'asc');
  assert.ok(asc);
  assert.deepEqual(bodyOf(asc.text).slice(1), [
    ['苹果', '10', 'A'],
    ['樱桃', '20', 'C'],
    ['香蕉', '30', 'B'],
  ]);
  assert.deepEqual(bodyOf(asc.text)[0], ['名称', '数量', '等级'], '表头保持首位');

  const desc = sortTableColumn(doc, offset, 'desc');
  assert.ok(desc);
  assert.deepEqual(bodyOf(desc.text).slice(1), [
    ['香蕉', '30', 'B'],
    ['樱桃', '20', 'C'],
    ['苹果', '10', 'A'],
  ]);
});

test('sortTableColumn 对文本列产出合法排列且表头不变（不锁定 locale 具体次序）', () => {
  const offset = offsetOf('香蕉');
  const sorted = sortTableColumn(doc, offset, 'asc');
  assert.ok(sorted);
  const body = bodyOf(sorted.text);
  assert.deepEqual(body[0], ['名称', '数量', '等级']);
  const names = body.slice(1).map((row) => row[0]);
  assert.deepEqual([...names].sort(), ['香蕉', '苹果', '樱桃'].sort(), '排序后仍是原集合的排列');
});

test('moveRow 上下交换正文行，表头不参与', () => {
  const down = moveRow(doc, offsetOf('香蕉'), 'down');
  assert.ok(down);
  assert.deepEqual(bodyOf(down.text).slice(1), [
    ['苹果', '10', 'A'],
    ['香蕉', '30', 'B'],
    ['樱桃', '20', 'C'],
  ]);

  const up = moveRow(doc, offsetOf('樱桃'), 'up');
  assert.ok(up);
  assert.deepEqual(bodyOf(up.text).slice(1), [
    ['香蕉', '30', 'B'],
    ['樱桃', '20', 'C'],
    ['苹果', '10', 'A'],
  ]);
});

test('moveRow 越界返回 null（表头不上移、末行不下移）', () => {
  assert.equal(moveRow(doc, offsetOf('香蕉'), 'up'), null, '首个正文行不能上移越过表头');
  assert.equal(moveRow(doc, offsetOf('樱桃'), 'down'), null, '末行不能下移越界');
});

test('moveColumn 左右交换列与对齐方式', () => {
  const right = moveColumn(doc, offsetOf('香蕉'), 'right');
  assert.ok(right);
  const body = bodyOf(right.text);
  assert.deepEqual(body[0], ['数量', '名称', '等级'], '表头列随动');
  assert.deepEqual(body[1], ['30', '香蕉', 'B'], '数据列随动');

  const left = moveColumn(doc, offsetOf('30'), 'left');
  assert.ok(left);
  assert.deepEqual(bodyOf(left.text)[0], ['数量', '名称', '等级']);
});

test('moveColumn 越界或单列返回 null', () => {
  assert.equal(moveColumn(doc, offsetOf('香蕉'), 'left'), null, '第 0 列不能左移');
  assert.equal(moveColumn(doc, offsetOf('B'), 'right'), null, '末列不能右移');
});

test('autoIncrementValue 数值递增、末尾数字递增、文本重复', () => {
  assert.equal(autoIncrementValue('3'), '4');
  assert.equal(autoIncrementValue('30'), '31');
  assert.equal(autoIncrementValue('1.2'), '2.2');
  assert.equal(autoIncrementValue('Item3'), 'Item4');
  assert.equal(autoIncrementValue('v1.9'), 'v2.9');
  assert.equal(autoIncrementValue('苹果'), '苹果', '无数字则重复');
  assert.equal(autoIncrementValue(''), '');
});

test('fillCells 沿列向下填充数值序列', () => {
  const filled = fillCells(doc, offsetOf('30'), 'down');
  assert.ok(filled);
  assert.deepEqual(bodyOf(filled.text), [
    ['名称', '数量', '等级'],
    ['香蕉', '30', 'B'],
    ['苹果', '31', 'A'],
    ['樱桃', '32', 'C'],
  ]);
});

test('fillCells 沿行向右填充', () => {
  // 光标放在数量列（值 30），向右填充：等级列得到 31。
  const filled = fillCells(doc, offsetOf('30'), 'right');
  assert.ok(filled);
  const body = bodyOf(filled.text);
  assert.equal(body[1][1], '30');
  assert.equal(body[1][2], '31', '向右一格按自动递增填充');
});

test('applyTableAction 分发新增动作，与直接调用一致', () => {
  const offset = offsetOf('30');
  const viaAction = applyTableAction(doc, offset, 'sort-asc');
  const direct = sortTableColumn(doc, offset, 'asc');
  assert.ok(viaAction);
  assert.equal(viaAction?.text, direct?.text);

  assert.ok(applyTableAction(doc, offsetOf('香蕉'), 'row-move-down'));
  assert.ok(applyTableAction(doc, offsetOf('香蕉'), 'column-move-right'));
  assert.ok(applyTableAction(doc, offsetOf('30'), 'fill-down'));
  // 越界动作经 applyTableAction 也返回 null。
  assert.equal(applyTableAction(doc, offsetOf('香蕉'), 'row-move-up'), null);
});

test('编辑结果可被再次解析（round-trip 完整性）', () => {
  const edit = sortTableColumn(doc, offsetOf('30'), 'asc')!;
  const applied = applyEdit(doc, edit);
  const reparsed = parseTableAt(applied, 0);
  assert.ok(reparsed);
  assert.equal(reparsed?.columns, 3);
  assert.equal(reparsed?.rows.length, 5, '表头 + 分隔行 + 3 正文行');
});