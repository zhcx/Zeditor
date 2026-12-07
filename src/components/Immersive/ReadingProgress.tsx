import { useEffect, useRef } from 'react';
import './reading-progress.css';

interface ReadingProgressProps {
  scrollElement: HTMLElement | null;
}

// 阅读进度：跟踪沉浸阅读预览容器的滚动百分比，以顶部细条直观呈现阅读位置。
// 用 ref 直接更新条宽与 aria-valuenow（而非 setState），既满足 react-hooks/set-state-in-effect
// 约束，也避免滚动时每帧触发组件重渲染；rAF 节流合并高频 scroll 事件。
export function ReadingProgress({ scrollElement }: ReadingProgressProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollElement) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const { scrollTop, scrollHeight, clientHeight } = scrollElement;
      const max = scrollHeight - clientHeight;
      const percent = max > 0 ? Math.min(100, Math.max(0, (scrollTop / max) * 100)) : 0;
      if (barRef.current) barRef.current.style.width = `${percent}%`;
      trackRef.current?.setAttribute('aria-valuenow', String(Math.round(percent)));
    };
    const scheduleUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scrollElement.addEventListener('scroll', scheduleUpdate, { passive: true });
    return () => {
      scrollElement.removeEventListener('scroll', scheduleUpdate);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollElement]);

  return (
    <div
      className="reading-progress"
      ref={trackRef}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      aria-label="阅读进度"
    >
      <div className="reading-progress-bar" ref={barRef} />
    </div>
  );
}