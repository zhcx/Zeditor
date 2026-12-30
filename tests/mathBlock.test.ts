import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDropMoveIndex,
  formatMathBlockSource,
  isMathBlockSource,
  parseMathBlockSource,
} from '../src/utils/wysiwyg/mathBlock.ts';

test('parseMathBlockSource 支持 $$...$$ 与 \\[...\\] 块级公式双向格式化', () => {
  const dollar = parseMathBlockSource('$$\nE = mc^2\n$$');
  assert.deepEqual(dollar, { tex: 'E = mc^2', style: 'dollar' });
  assert.equal(formatMathBlockSource('a^2 + b^2 = c^2', 'dollar'), '$$\na^2 + b^2 = c^2\n$$');

  const bracket = parseMathBlockSource('\\[\n\\int_0^1 x dx\n\\]');
  assert.deepEqual(bracket, { tex: '\\int_0^1 x dx', style: 'bracket' });
  assert.equal(formatMathBlockSource('x+1', 'bracket'), '\\[\nx+1\n\\]');

  assert.equal(isMathBlockSource('普通段落 $x$'), false);
});

test('computeDropMoveIndex 准确计算向上与向下拖拽目标位，原地释放返回 null', () => {
  // 从 0 拖到 2 之后 -> 目标索引 2
  assert.equal(computeDropMoveIndex(0, 2, 'after', 4), 2);
  // 从 3 拖到 1 之前 -> 目标索引 1
  assert.equal(computeDropMoveIndex(3, 1, 'before', 4), 1);
  // 从 1 拖到 2 之前（相邻原地）-> null
  assert.equal(computeDropMoveIndex(1, 2, 'before', 4), null);
  // 从 1 拖到 0 之后（相邻原地）-> null
  assert.equal(computeDropMoveIndex(1, 0, 'after', 4), null);
});
