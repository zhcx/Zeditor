import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../stores/appStore';
import {
  filterCollapsedHeadings,
  findCollapsibleHeadingLines,
  parseMarkdownHeadings,
  resolveActiveHeading,
} from '../../utils/markdownOutline';

interface ImmersiveOutlineProps {
  width?: number;
  mode: 'immersive' | 'zen';
  collapsed: boolean;
  previewScrollElement?: HTMLDivElement | null;
  onToggle: () => void;
}

export function ImmersiveOutline({
  width,
  mode,
  collapsed,
  previewScrollElement,
  onToggle,
}: ImmersiveOutlineProps) {
  const content = useAppStore((state) => state.content);
  const editorView = useAppStore((state) => state.editorView);
  const headings = useMemo(() => parseMarkdownHeadings(content), [content]);
  const collapsibleLines = useMemo(() => findCollapsibleHeadingLines(headings), [headings]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedLines, setCollapsedLines] = useState<Set<number>>(() => new Set());

  // Scrollspy（源码 / zen 模式）：跟随编辑器光标，高亮当前行所属章节。
  useEffect(() => {
    if (mode !== 'zen') return;
    const view = editorView;
    if (!view || !view.onSelectionChange) return;
    const sync = () => {
      const selection = view.state.selection.main;
      setActiveLine(resolveActiveHeading(headings, view.lineAt(selection.from).number));
    };
    sync();
    return view.onSelectionChange(sync);
  }, [mode, editorView, headings]);

  // Scrollspy（阅读 / immersive 模式）：取滚动到视口顶部的最后一个标题锚点。
  useEffect(() => {
    if (mode !== 'immersive' || !previewScrollElement) return;
    const container = previewScrollElement;
    let frame = 0;
    const sync = () => {
      frame = 0;
      const containerTop = container.getBoundingClientRect().top;
      const anchors = container.querySelectorAll<HTMLElement>('[data-source-line]');
      let currentLine = 1;
      for (const anchor of Array.from(anchors)) {
        if (anchor.getBoundingClientRect().top - containerTop > 24) break;
        currentLine = Number(anchor.dataset.sourceLine) || currentLine;
      }
      setActiveLine(resolveActiveHeading(headings, currentLine));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    sync();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [mode, previewScrollElement, headings]);

  const selectHeading = (line: number) => {
    setActiveLine(line);

    if (mode === 'zen' && editorView) {
      const safeLine = Math.max(1, Math.min(line, editorView.state.doc.lines));
      const offset = editorView.state.doc.line(safeLine).from;
      editorView.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
      editorView.revealOffset(offset);
      editorView.focus();
      return;
    }

    const target = previewScrollElement?.querySelector<HTMLElement>(`[data-source-line="${line}"]`);
    if (!previewScrollElement || !target) return;
    const containerRect = previewScrollElement.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = previewScrollElement.scrollTop + targetRect.top - containerRect.top - 18;
    previewScrollElement.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  const toggleCollapse = (line: number) => {
    setCollapsedLines((previous) => {
      const next = new Set(previous);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleHeadings = normalizedQuery
    ? headings.filter((heading) => heading.text.toLowerCase().includes(normalizedQuery))
    : filterCollapsedHeadings(headings, collapsedLines);

  return (
    <aside
      className={`immersive-outline ${collapsed ? 'is-collapsed' : ''}`}
      style={collapsed ? undefined : { width }}
      aria-label="文档大纲"
    >
      {collapsed ? (
        <button
          className="immersive-outline-rail-button"
          type="button"
          onClick={onToggle}
          title="展开大纲"
          aria-label="展开大纲"
          aria-expanded="false"
        >
          <span aria-hidden="true">纲</span>
        </button>
      ) : (
        <>
          <header className="immersive-outline-header">
            <div>
              <strong>文档大纲</strong>
              <span>{headings.length > 0 ? `${headings.length} 个标题` : '快速定位章节'}</span>
            </div>
            <button
              className="immersive-control-button icon-only"
              type="button"
              onClick={onToggle}
              title="收起大纲"
              aria-label="收起大纲"
              aria-expanded="true"
            >
              ‹
            </button>
          </header>
          {headings.length > 0 && (
            <div className="immersive-outline-search">
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="搜索标题…"
                aria-label="搜索标题"
              />
            </div>
          )}
          <div className="immersive-outline-content">
            {headings.length === 0 ? (
              <div className="immersive-outline-empty">
                <span aria-hidden="true">#</span>
                <p>添加 Markdown 标题后，大纲会自动显示在这里。</p>
              </div>
            ) : visibleHeadings.length === 0 ? (
              <div className="immersive-outline-empty">
                <span aria-hidden="true">#</span>
                <p>{normalizedQuery ? '未找到匹配的标题。' : '所有下级标题已折叠。'}</p>
              </div>
            ) : (
              <nav className="immersive-outline-list" aria-label="标题列表">
                {visibleHeadings.map((heading, index) => {
                  const canCollapse = collapsibleLines.has(heading.line);
                  const isCollapsed = collapsedLines.has(heading.line);
                  return (
                    <div
                      className="immersive-outline-row"
                      key={`${heading.line}-${index}`}
                      style={{ paddingLeft: `${12 + (heading.level - 1) * 12}px` }}
                    >
                      {canCollapse ? (
                        <button
                          className="immersive-outline-fold"
                          type="button"
                          onClick={() => toggleCollapse(heading.line)}
                          title={isCollapsed ? '展开下级标题' : '折叠下级标题'}
                          aria-label={isCollapsed ? '展开下级标题' : '折叠下级标题'}
                          aria-expanded={!isCollapsed}
                        >
                          <span aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                        </button>
                      ) : (
                        <span className="immersive-outline-fold is-placeholder" aria-hidden="true" />
                      )}
                      <button
                        className={`immersive-outline-item ${activeLine === heading.line ? 'is-active' : ''}`}
                        data-level={heading.level}
                        type="button"
                        onClick={() => selectHeading(heading.line)}
                        title={`${heading.text}（第 ${heading.line} 行）`}
                      >
                        <span className="immersive-outline-marker" aria-hidden="true" />
                        <span>{heading.text}</span>
                      </button>
                    </div>
                  );
                })}
              </nav>
            )}
          </div>
        </>
      )}
    </aside>
  );
}