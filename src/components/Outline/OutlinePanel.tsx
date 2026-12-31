import { AppIcon } from '../Icons/AppIcon';
import { useShallow } from 'zustand/react/shallow';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../stores/appStore';
import {
  filterCollapsedHeadings,
  findCollapsibleHeadingLines,
  parseMarkdownHeadings,
  resolveActiveHeading,
  type MarkdownHeading,
} from '../../utils/markdownOutline';

interface OutlinePanelProps {
  style?: React.CSSProperties;
}

const EMPTY_HEADINGS: MarkdownHeading[] = [];

export function OutlinePanel({ style }: OutlinePanelProps) {
  const { content, outlineVisible, setOutlineVisible, editorView } = useAppStore(useShallow(state => ({ content: state.content, outlineVisible: state.outlineVisible, setOutlineVisible: state.setOutlineVisible, editorView: state.editorView })));

  // 大纲收起时不解析全文；展开时用 deferred 内容解析，避免长文档输入/粘贴时与编辑器争抢主线程
  const deferredContent = useDeferredValue(content);
  const headings = useMemo(
    () => (outlineVisible ? parseMarkdownHeadings(deferredContent) : EMPTY_HEADINGS),
    [deferredContent, outlineVisible],
  );
  const collapsibleLines = useMemo(() => findCollapsibleHeadingLines(headings), [headings]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedLines, setCollapsedLines] = useState<Set<number>>(() => new Set());

  // Scrollspy：跟随编辑器光标，高亮当前行所属章节。
  useEffect(() => {
    const view = editorView;
    if (!view || !view.onSelectionChange) return;
    const sync = () => {
      const selection = view.state.selection.main;
      setActiveLine(resolveActiveHeading(headings, view.lineAt(selection.from).number));
    };
    sync();
    return view.onSelectionChange(sync);
  }, [editorView, headings]);

  const scrollToLine = (line: number) => {
    setActiveLine(line);
    const view = useAppStore.getState().editorView;
    if (view) {
      const pos = view.state.doc.line(line).from;
      view.dispatch({
        selection: { anchor: pos },
        scrollIntoView: true,
      });
      view.focus();
    }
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
  const searched = normalizedQuery
    ? headings.filter((heading) => heading.text.toLowerCase().includes(normalizedQuery))
    : headings;
  const visibleHeadings = filterCollapsedHeadings(searched, collapsedLines);

  if (!outlineVisible) return null;

  return (
    <div className="outline-panel" style={style}>
      <div className="outline-panel-header">
        <h3>大纲</h3>
        <button className="outline-close-btn" onClick={() => setOutlineVisible(false)} title="关闭大纲">
          <AppIcon name="close" size={16} /></button>
      </div>
      {headings.length > 0 && (
        <div className="outline-search">
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="搜索标题…"
            aria-label="搜索标题"
          />
        </div>
      )}
      <div className="outline-panel-content">
        {headings.length === 0 ? (
          <div className="outline-empty">
            <span>文档中未检测到标题</span>
          </div>
        ) : visibleHeadings.length === 0 ? (
          <div className="outline-empty">
            <span>{normalizedQuery ? '未找到匹配的标题' : '所有下级标题已折叠'}</span>
          </div>
        ) : (
          <nav className="outline-list">
            {visibleHeadings.map((h, i) => {
              const canCollapse = collapsibleLines.has(h.line);
              const isCollapsed = collapsedLines.has(h.line);
              return (
                <div className="outline-row" key={i} style={{ paddingLeft: `${12 + (h.level - 1) * 16}px` }}>
                  {canCollapse ? (
                    <button
                      className="outline-fold"
                      onClick={() => toggleCollapse(h.line)}
                      title={isCollapsed ? '展开下级标题' : '折叠下级标题'}
                      aria-label={isCollapsed ? '展开下级标题' : '折叠下级标题'}
                      aria-expanded={!isCollapsed}
                    >
                      <span aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                    </button>
                  ) : (
                    <span className="outline-fold is-placeholder" aria-hidden="true" />
                  )}
                  <button
                    className={`outline-item ${activeLine === h.line ? 'is-active' : ''}`}
                    data-level={h.level}
                    onClick={() => scrollToLine(h.line)}
                    title={h.text}
                  >
                    <span className="outline-item-text">{h.text}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}
