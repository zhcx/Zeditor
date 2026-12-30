import test from 'node:test';
import assert from 'node:assert/strict';
import { planBlockPatches } from '../src/utils/domPatch.ts';

test('planBlockPatches 仅标记中间发生变化的单块，保留前后未变动块', () => {
  const prev = ['<h1>标题</h1>', '<p>段落 1</p>', '<div class="mermaid">A</div>', '<p>尾部</p>'];
  const next = ['<h1>标题</h1>', '<p>段落 1 已修改</p>', '<div class="mermaid">A</div>', '<p>尾部</p>'];
  const plan = planBlockPatches(prev, next);
  assert.equal(plan.noChange, false);
  assert.equal(plan.prefix, 1);
  assert.equal(plan.suffix, 2);
  assert.equal(plan.removeStart, 1);
  assert.equal(plan.removeEnd, 2);
  assert.equal(plan.insertStart, 1);
  assert.equal(plan.insertEnd, 2);
});

test('planBlockPatches 处理末尾新增、删除与无变化场景', () => {
  assert.equal(planBlockPatches(['a', 'b'], ['a', 'b']).noChange, true);

  const appended = planBlockPatches(['a', 'b'], ['a', 'b', 'c']);
  assert.equal(appended.removeStart, 2);
  assert.equal(appended.removeEnd, 2);
  assert.equal(appended.insertStart, 2);
  assert.equal(appended.insertEnd, 3);

  const deleted = planBlockPatches(['a', 'b', 'c'], ['a', 'c']);
  assert.equal(deleted.removeStart, 1);
  assert.equal(deleted.removeEnd, 2);
  assert.equal(deleted.insertStart, 1);
  assert.equal(deleted.insertEnd, 1);
});
