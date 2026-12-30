import test from 'node:test';
import assert from 'node:assert/strict';
import { createVimState, formatVimStatus, stepVimState } from '../src/utils/vimEngine.ts';

const sampleLines = [
  'alpha beta gamma',
  '  indented 中文句子',
  '',
  'last line here',
];

test('Vim Normal 模式支持计数前缀移动、行首行尾与 gg / G', () => {
  let state = createVimState();
  let res = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: '2' });
  state = res.state;
  res = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: 'j' });
  assert.deepEqual(res.effects, [{ type: 'move', line: 3, column: 1 }]);

  res = stepVimState(res.state, sampleLines, { line: 2, column: 1 }, { key: '^' });
  assert.deepEqual(res.effects, [{ type: 'move', line: 2, column: 3 }]);

  res = stepVimState(res.state, sampleLines, { line: 2, column: 3 }, { key: '$' });
  assert.deepEqual(res.effects, [{ type: 'move', line: 2, column: sampleLines[1].length }]);

  res = stepVimState(res.state, sampleLines, { line: 4, column: 1 }, { key: 'g' });
  res = stepVimState(res.state, sampleLines, { line: 4, column: 1 }, { key: 'g' });
  assert.deepEqual(res.effects, [{ type: 'move', line: 1, column: 1 }]);

  res = stepVimState(res.state, sampleLines, { line: 1, column: 1 }, { key: 'G' });
  assert.deepEqual(res.effects, [{ type: 'move', line: 4, column: 1 }]);
});

test('Vim 支持 i / Escape 模式切换、dd 删除行与 p 行级粘贴', () => {
  const state = createVimState();
  let res = stepVimState(state, sampleLines, { line: 1, column: 3 }, { key: 'i' });
  assert.equal(res.state.mode, 'insert');
  assert.equal(formatVimStatus(res.state), 'INSERT');

  res = stepVimState(res.state, sampleLines, { line: 1, column: 3 }, { key: 'Escape' });
  assert.equal(res.state.mode, 'normal');
  assert.deepEqual(res.effects, [{ type: 'move', line: 1, column: 2 }]);

  res = stepVimState(res.state, sampleLines, { line: 1, column: 1 }, { key: 'd' });
  res = stepVimState(res.state, sampleLines, { line: 1, column: 1 }, { key: 'd' });
  assert.equal(res.state.register.linewise, true);
  assert.equal(res.state.register.text, 'alpha beta gamma');
  assert.equal(res.effects[0].type, 'edit');

  const pasted = stepVimState(res.state, ['first', 'second'], { line: 1, column: 1 }, { key: 'p' });
  assert.deepEqual(pasted.effects, [{
    type: 'edit',
    startLine: 1,
    startCol: 6,
    endLine: 1,
    endCol: 6,
    text: '\nalpha beta gamma',
    nextCursor: { line: 2, column: 1 },
  }]);
});

test('Vim Visual 模式支持选区移动与复制/删除，Ex 命令支持 :w / :q / :<line>', () => {
  let state = createVimState();
  let res = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: 'v' });
  assert.equal(res.state.mode, 'visual');
  res = stepVimState(res.state, sampleLines, { line: 1, column: 1 }, { key: 'e' });
  assert.equal(res.effects[0].type, 'select');
  res = stepVimState(res.state, sampleLines, { line: 1, column: 5 }, { key: 'y' });
  assert.equal(res.state.mode, 'normal');
  assert.equal(res.state.register.text, 'alpha');

  // Ex 命令 `:wq`
  state = stepVimState(res.state, sampleLines, { line: 1, column: 1 }, { key: ':' }).state;
  state = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: 'w' }).state;
  state = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: 'q' }).state;
  assert.equal(formatVimStatus(state), ':wq');
  const exec = stepVimState(state, sampleLines, { line: 1, column: 1 }, { key: 'Enter' });
  assert.deepEqual(exec.effects, [{ type: 'ex-command', command: 'save-close' }]);

  // 系统快捷键（如 Ctrl+S）不被吞掉
  const passthrough = stepVimState(createVimState(), sampleLines, { line: 1, column: 1 }, { key: 's', ctrlKey: true });
  assert.equal(passthrough.consumed, false);
});
