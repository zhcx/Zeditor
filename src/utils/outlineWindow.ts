export interface VirtualOutlineWindowInput {
  count: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  overscan?: number;
}

export interface VirtualOutlineWindow {
  startIndex: number;
  endIndex: number;
  topHeight: number;
  bottomHeight: number;
}

export const FALLBACK_OUTLINE_ROW_HEIGHT = 28;

/**
 * 计算虚拟滚动大纲当前应渲染的行区间与上下占位高度。
 * 纯函数，便于单测边界情况（空列表、滚到底、滚动位置超出内容等）。
 */
export function computeVirtualOutlineWindow({
  count,
  scrollTop,
  viewportHeight,
  rowHeight,
  overscan = 8,
}: VirtualOutlineWindowInput): VirtualOutlineWindow {
  if (count <= 0) {
    return { startIndex: 0, endIndex: 0, topHeight: 0, bottomHeight: 0 };
  }
  const safeRowHeight = rowHeight > 0 ? rowHeight : FALLBACK_OUTLINE_ROW_HEIGHT;
  const safeOverscan = Math.max(0, Math.floor(overscan));
  const safeScrollTop = Math.max(0, scrollTop);
  const maxFirstVisible = Math.max(0, count - 1);
  const firstVisible = Math.min(Math.floor(safeScrollTop / safeRowHeight), maxFirstVisible);
  const visibleCount = Math.max(1, Math.ceil(Math.max(0, viewportHeight) / safeRowHeight));
  const startIndex = Math.max(0, firstVisible - safeOverscan);
  const endIndex = Math.min(count, firstVisible + visibleCount + safeOverscan);
  return {
    startIndex,
    endIndex,
    topHeight: startIndex * safeRowHeight,
    bottomHeight: (count - endIndex) * safeRowHeight,
  };
}
