import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVirtualOutlineWindow, FALLBACK_OUTLINE_ROW_HEIGHT } from '../src/utils/outlineWindow.ts';

test('虚拟大纲窗口：初始位置只渲染首屏加缓冲行', () => {
  assert.deepEqual(
    computeVirtualOutlineWindow({ count: 3000, scrollTop: 0, viewportHeight: 360, rowHeight: 28, overscan: 8 }),
    { startIndex: 0, endIndex: 21, topHeight: 0, bottomHeight: 83412 },
  );
});

test('虚拟大纲窗口：滚动到底部时渲染末尾行且底部占位为 0', () => {
  const total = 3000 * 28;
  const windowAtBottom = computeVirtualOutlineWindow({
    count: 3000,
    scrollTop: total - 360,
    viewportHeight: 360,
    rowHeight: 28,
    overscan: 8,
  });
  assert.equal(windowAtBottom.startIndex, 2979);
  assert.equal(windowAtBottom.endIndex, 3000);
  assert.equal(windowAtBottom.topHeight, 2979 * 28);
  assert.equal(windowAtBottom.bottomHeight, 0);
});

test('虚拟大纲窗口：滚动位置超过内容长度时被夹取到末尾', () => {
  const windowOutOfRange = computeVirtualOutlineWindow({
    count: 3000,
    scrollTop: 1e9,
    viewportHeight: 360,
    rowHeight: 28,
    overscan: 8,
  });
  assert.equal(windowOutOfRange.endIndex, 3000);
  assert.equal(windowOutOfRange.startIndex, 2991);
  assert.equal(windowOutOfRange.topHeight + windowOutOfRange.bottomHeight < 3000 * 28, true);
});

test('虚拟大纲窗口：空列表返回空窗口', () => {
  assert.deepEqual(
    computeVirtualOutlineWindow({ count: 0, scrollTop: 0, viewportHeight: 360, rowHeight: 28 }),
    { startIndex: 0, endIndex: 0, topHeight: 0, bottomHeight: 0 },
  );
});

test('虚拟大纲窗口：非法行高回退到默认值，视口高度为 0 仍至少保留可见行', () => {
  const windowFallback = computeVirtualOutlineWindow({
    count: 10,
    scrollTop: 0,
    viewportHeight: 0,
    rowHeight: 0,
    overscan: 0,
  });
  assert.deepEqual(windowFallback, {
    startIndex: 0,
    endIndex: 1,
    topHeight: 0,
    bottomHeight: 9 * FALLBACK_OUTLINE_ROW_HEIGHT,
  });
});
