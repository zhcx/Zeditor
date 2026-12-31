import { useLayoutEffect, useRef, useState } from 'react';
import type { MarkdownHeading } from '../../utils/markdownOutline';
import { computeVirtualOutlineWindow, FALLBACK_OUTLINE_ROW_HEIGHT } from '../../utils/outlineWindow';

/** 超过该数量后启用虚拟滚动，避免超长文档在侧栏撑出成千上万个 DOM 节点。 */
const VIRTUALIZE_THRESHOLD = 120;
const OVERSCAN_ROWS = 8;

interface OutlineExplorerListProps {
  headings: MarkdownHeading[];
  onSelect: (line: number) => void;
}

interface OutlineRowProps {
  heading: MarkdownHeading;
  onSelect: (line: number) => void;
  fixedHeight?: number;
}

function OutlineRow({ heading, onSelect, fixedHeight }: OutlineRowProps) {
  return (
    <button
      type="button"
      className="outline-explorer-row"
      style={{
        paddingLeft: `${24 + (heading.level - 1) * 12}px`,
        ...(fixedHeight == null ? {} : { height: fixedHeight, minHeight: fixedHeight, marginBlock: 0 }),
      }}
      onClick={() => onSelect(heading.line)}
      title={heading.text}
    >
      <span className="outline-level">H{heading.level}</span>
      <span>{heading.text}</span>
    </button>
  );
}

/**
 * 侧栏大纲列表。
 *
 * 普通文档直接平铺；标题很多时只渲染滚动视口附近的若干行，并用等高的占位块
 * 维持滚动条总高度，从而把 Paste 长文档后的样式重算 / 布局开销从 O(标题数)
 * 降到常数级。
 */
export function OutlineExplorerList({ headings, onSelect }: OutlineExplorerListProps) {
  const virtualized = headings.length > VIRTUALIZE_THRESHOLD;
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [rowHeight, setRowHeight] = useState(FALLBACK_OUTLINE_ROW_HEIGHT);

  useLayoutEffect(() => {
    if (!virtualized) return;
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      setViewportHeight(list.clientHeight);
      const firstRow = list.querySelector<HTMLElement>('.outline-explorer-row');
      if (firstRow) {
        const height = firstRow.getBoundingClientRect().height;
        if (height > 0) {
          setRowHeight((previous) => (Math.abs(previous - height) > 0.5 ? height : previous));
        }
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    const firstRow = list.querySelector<HTMLElement>('.outline-explorer-row');
    if (firstRow) observer.observe(firstRow);
    return () => observer.disconnect();
  }, [virtualized]);

  if (!virtualized) {
    return (
      <div role="group" className="outline-explorer-list">
        {headings.map((heading, index) => (
          <OutlineRow key={`${heading.line}-${index}`} heading={heading} onSelect={onSelect} />
        ))}
      </div>
    );
  }

  const safeRowHeight = rowHeight > 0 ? rowHeight : FALLBACK_OUTLINE_ROW_HEIGHT;
  const { startIndex, endIndex, topHeight, bottomHeight } = computeVirtualOutlineWindow({
    count: headings.length,
    scrollTop,
    viewportHeight,
    rowHeight: safeRowHeight,
    overscan: OVERSCAN_ROWS,
  });

  return (
    <div
      ref={listRef}
      role="group"
      className="outline-explorer-list is-virtualized"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      {topHeight > 0 && <div aria-hidden="true" style={{ height: topHeight }} />}
      {headings.slice(startIndex, endIndex).map((heading, offset) => (
        <OutlineRow
          key={`${heading.line}-${startIndex + offset}`}
          heading={heading}
          onSelect={onSelect}
          fixedHeight={safeRowHeight}
        />
      ))}
      {bottomHeight > 0 && <div aria-hidden="true" style={{ height: bottomHeight }} />}
    </div>
  );
}
