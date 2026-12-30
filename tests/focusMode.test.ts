import test from 'node:test';
import assert from 'node:assert/strict';
import { findFocusRange, focusModeLabel, nextFocusMode } from '../src/utils/focusMode.ts';

test('段落聚焦准确界定空行分隔的当前段落', () => {
  const doc = '第一段第一行\n第一段第二行\n\n第二段正文。\n\n第三段。';
  const offset = doc.indexOf('第二段');
  const range = findFocusRange(doc, offset + 2, 'paragraph');
  assert.ok(range);
  assert.equal(doc.slice(range.startOffset, range.endOffset), '第二段正文。');
  assert.equal(range.startLine, 4);
  assert.equal(range.endLine, 4);
});

test('句子聚焦支持中英文句末标点且不误切版本号与域名', () => {
  const doc = 'Zeditor v0.7.6 is fast. It supports focus mode! 还有中文句子。第二句！';
  const offsetEng = doc.indexOf('v0.7.6') + 3;
  const engRange = findFocusRange(doc, offsetEng, 'sentence');
  assert.ok(engRange);
  assert.equal(doc.slice(engRange.startOffset, engRange.endOffset), 'Zeditor v0.7.6 is fast.');

  const offsetZh = doc.indexOf('中文句子');
  const zhRange = findFocusRange(doc, offsetZh, 'sentence');
  assert.ok(zhRange);
  assert.equal(doc.slice(zhRange.startOffset, zhRange.endOffset), '还有中文句子。');
});

test('关闭模式返回 null，模式循环与标签文案正确', () => {
  assert.equal(findFocusRange('hello', 2, 'off'), null);
  assert.equal(nextFocusMode('off'), 'paragraph');
  assert.equal(nextFocusMode('paragraph'), 'sentence');
  assert.equal(nextFocusMode('sentence'), 'off');
  assert.equal(focusModeLabel('paragraph'), '段落聚焦');
  assert.equal(focusModeLabel('sentence'), '句子聚焦');
});
