import { useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

export interface GraphViewport {
  zoom: number;
  panX: number;
  panY: number;
}

const IDENTITY: GraphViewport = { zoom: 1, panX: 0, panY: 0 };

/**
 * Pan/zoom viewport for the knowledge graph SVG. Encapsulates wheel-zoom (toward
 * the pointer), drag-to-pan with pointer capture, and a transform reset. Kept out
 * of GraphView.tsx so the component stays a thin render layer (the knowledge UI
 * 200-line guard) while the interaction logic stays testable and reusable.
 */
export function useGraphViewport(svgRef: { current: SVGSVGElement | null }) {
  const [viewport, setViewport] = useState<GraphViewport>(IDENTITY);
  const [panning, setPanning] = useState(false);
  const dragRef = useRef<{ pointerId: number; clientX: number; clientY: number; panX: number; panY: number } | null>(null);

  const clientToViewBox = (clientX: number, clientY: number) => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: point.x, y: point.y };
  };

  const zoomAt = (px: number, py: number, factor: number) => {
    setViewport(prev => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev.zoom * factor));
      const layoutX = (px - prev.panX) / prev.zoom;
      const layoutY = (py - prev.panY) / prev.zoom;
      return { zoom, panX: px - layoutX * zoom, panY: py - layoutY * zoom };
    });
  };

  const onWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    const point = clientToViewBox(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    zoomAt(point.x, point.y, event.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      panX: viewport.panX,
      panY: viewport.panY,
    };
    setPanning(true);
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const start = clientToViewBox(drag.clientX, drag.clientY);
    const current = clientToViewBox(event.clientX, event.clientY);
    if (!start || !current) return;
    setViewport(prev => ({ ...prev, panX: drag.panX + (current.x - start.x), panY: drag.panY + (current.y - start.y) }));
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    svgRef.current?.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    setPanning(false);
  };

  return {
    viewport,
    panning,
    zoomAt,
    resetView: () => setViewport(IDENTITY),
    handlers: { onWheel, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}