import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findKeybindingConflicts,
  getEffectiveShortcut,
  keyboardEventToShortcut,
  normalizeShortcut,
  parseKeybindingsJson,
  resolveKeybindings,
} from '../src/utils/keybindings.ts';

test('normalizeShortcut 统一修饰键顺序并支持解绑空串', () => {
  assert.equal(normalizeShortcut('shift + ctrl + k'), 'Ctrl+Shift+K');
  assert.equal(normalizeShortcut('Cmd+Option+d'), 'Ctrl+Alt+D');
  assert.equal(normalizeShortcut('  '), '');
});

test('keyboardEventToShortcut 忽略孤立修饰键并归一化组合键', () => {
  assert.equal(
    keyboardEventToShortcut({ key: 'Control', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }),
    null,
  );
  assert.equal(
    keyboardEventToShortcut({ key: 'd', ctrlKey: false, metaKey: true, altKey: true, shiftKey: false }),
    'Ctrl+Alt+D',
  );
});

test('resolveKeybindings 合并覆盖并由 findKeybindingConflicts 准确发现冲突', () => {
  const bindings = resolveKeybindings({
    'file.dailyNote': 'Ctrl+N',
    'view.toggleFocusMode': '',
  });
  assert.equal(getEffectiveShortcut('file.dailyNote', { 'file.dailyNote': 'Ctrl+N' }), 'Ctrl+N');
  assert.equal(getEffectiveShortcut('view.toggleFocusMode', { 'view.toggleFocusMode': '' }), '');

  const conflicts = findKeybindingConflicts(bindings);
  assert.deepEqual(conflicts.get('Ctrl+N'), ['file.new', 'file.dailyNote']);
});

test('parseKeybindingsJson 过滤未知命令并拒绝非对象载荷', () => {
  const parsed = parseKeybindingsJson(JSON.stringify({
    'file.dailyNote': 'alt+ctrl+d',
    'unknown.command': 'Ctrl+Q',
  }));
  assert.deepEqual(parsed, { 'file.dailyNote': 'Ctrl+Alt+D' });
  assert.throws(() => parseKeybindingsJson('[]'), /JSON 对象/);
});
