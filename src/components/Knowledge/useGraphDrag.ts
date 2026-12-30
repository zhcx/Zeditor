import { useCallback, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { Point } from '../../utils/graphLayout.ts';

interface GraphViewportLike {
  panX: number;
  panY: number;
  zoom: number;
}

/** 知识图谱节点拖拽固定 Hook：将指针位移按 SVG 视口缩放换算并记录固定点。 */
export function useGraphDrag(
  svgRef: RefObject<SVGSVGElement | null>,
  viewport: GraphViewportLike,
  viewWidth: number,
  viewHeight: number,
) {
  const [pinned, setPinned] = useState<Map<string, Point>>(() => new Map());
  const draggingRef = useRef<{ id: string; startX: number; startY: number; origin: Point } | null>(null);

  const clientToWorld = useCallback((clientX: number, clientY: number): Point | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const svgX = ((clientX - rect.left) / rect.width) * viewWidth;
    const svgY = ((clientY - rect.top) / rect.height) * viewHeight;
    return {
      x: (svgX - viewport.panX) / viewport.zoom,
      y: (svgY - viewport.panY) / viewport.zoom,
    };
  }, [svgRef, viewport.panX, viewport.panY, viewport.zoom, viewWidth, viewHeight]);

  const startNodeDrag = useCallback((event: PointerEvent<SVGGElement>, id: string, origin: Point) => {
    event.stopPropagation();
    const world = clientToWorld(event.clientX, event.clientY);
    if (!world) return;
    draggingRef.current = { id, startX: world.x, startY: world.y, origin };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, [clientToWorld]);

  const moveNodeDrag = useCallback((event: PointerEvent<SVGGElement>) => {
    const active = draggingRef.current;
    if (!active) return;
    event.stopPropagation();
    const world = clientToWorld(event.clientX, event.clientY);
    if (!world) return;
    const nextPoint = {
      x: active.origin.x + (world.x - active.startX),
      y: active.origin.y + (world.y - active.startY),
    };
    setPinned((prev) => {
      const next = new Map(prev);
      next.set(active.id, nextPoint);
      return next;
    });
  }, [clientToWorld]);

  const endNodeDrag = useCallback((event: PointerEvent<SVGGElement>) => {
    if (!draggingRef.current) return;
    event.stopPropagation();
    draggingRef.current = null;
  }, []);

  const clearPins = useCallback(() => setPinned(new Map()), []);

  return { pinned, startNodeDrag, moveNodeDrag, endNodeDrag, clearPins };
}
