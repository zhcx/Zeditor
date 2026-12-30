import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { buildAdjacency, circularLayout, filterGraph, neighborhoodIds, radialLayout } from '../../utils/graphLayout.ts';
import { assignNodeGroup, computeForceLayout, computeNodeDegrees } from '../../utils/forceGraph.ts';
import { downloadKnowledgeJson, useKnowledgeDocumentOpener, type KnowledgeViewProps } from './knowledgeModel.ts';
import { KnowledgeEmpty, KnowledgeError } from './KnowledgeStates.tsx';
import { useGraphViewport } from './useGraphViewport.ts';
import { useGraphDrag } from './useGraphDrag.ts';

const WIDTH = 720;
const HEIGHT = 520;
const MAX_DEPTH = 2;
const CENTER_X = WIDTH / 2;
const CENTER_Y = HEIGHT / 2;

type ViewMode = 'global' | 'local';
type LayoutMode = 'force' | 'circular';

export function GraphView({ onOpenDocument }: KnowledgeViewProps) {
  const revision = useKnowledgeStore(state => state.revision);
  const activeRoot = useKnowledgeStore(state => state.activeRoot);
  const { openDocument, error } = useKnowledgeDocumentOpener(onOpenDocument);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const { viewport, panning, zoomAt, resetView, handlers } = useGraphViewport(svgRef);
  const { pinned, startNodeDrag, moveNodeDrag, endNodeDrag, clearPins } = useGraphDrag(svgRef, viewport, WIDTH, HEIGHT);

  const [focused, setFocused] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('global');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('force');
  const [hovered, setHovered] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [search, setSearch] = useState('');

  const graph = useMemo(() => { void revision; void activeRoot; return knowledgeIndexService.graph(); }, [revision, activeRoot]);
  const allTags = useMemo(() => [...new Set(graph.nodes.flatMap(node => node.tags))].sort((a, b) => a.localeCompare(b)), [graph]);
  const visibleGraph = useMemo(() => filterGraph(graph.nodes, graph.edges, { tag: tagFilter || null, search }), [graph, tagFilter, search]);
  const adjacency = useMemo(() => buildAdjacency(visibleGraph.edges), [visibleGraph]);
  const degrees = useMemo(() => computeNodeDegrees(visibleGraph.nodes, visibleGraph.edges), [visibleGraph]);

  const { renderNodes, positions } = useMemo(() => {
    if (viewMode === 'local' && focused) {
      const neighborhood = neighborhoodIds(adjacency, focused, MAX_DEPTH);
      const nodes = visibleGraph.nodes.filter(node => neighborhood.has(node.id));
      return { renderNodes: nodes, positions: radialLayout(nodes, focused, adjacency, WIDTH, HEIGHT, MAX_DEPTH) };
    }
    const layout = layoutMode === 'force'
      ? computeForceLayout(visibleGraph.nodes, visibleGraph.edges, WIDTH, HEIGHT, { pinned })
      : circularLayout(visibleGraph.nodes, WIDTH, HEIGHT);
    return { renderNodes: visibleGraph.nodes, positions: layout };
  }, [viewMode, layoutMode, focused, adjacency, visibleGraph, pinned]);

  const highlightSet = useMemo(() => {
    if (!hovered) return null;
    const set = new Set<string>([hovered]);
    for (const neighbor of adjacency.get(hovered) ?? []) set.add(neighbor);
    return set;
  }, [hovered, adjacency]);

  const activate = (id: string) => { setFocused(id); void openDocument(id); };
  const keyActivate = (event: KeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(id); }
  };

  return (
    <div className="knowledge-graph">
      <div className="knowledge-toolbar">
        <div className="knowledge-segmented" role="group" aria-label="图谱视图">
          <button type="button" aria-pressed={viewMode === 'global'} onClick={() => setViewMode('global')}>全局</button>
          <button type="button" aria-pressed={viewMode === 'local'} onClick={() => setViewMode('local')}>局部</button>
        </div>
        {viewMode === 'global' && (
          <div className="knowledge-segmented" role="group" aria-label="图谱布局">
            <button type="button" aria-pressed={layoutMode === 'force'} onClick={() => setLayoutMode('force')}>力导向</button>
            <button type="button" aria-pressed={layoutMode === 'circular'} onClick={() => setLayoutMode('circular')}>环形</button>
          </div>
        )}
        <select value={tagFilter} onChange={event => setTagFilter(event.target.value)} aria-label="按标签过滤">
          <option value="">全部标签</option>
          {allTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
        </select>
        <input type="search" value={search} placeholder="搜索标题" aria-label="搜索标题" onChange={event => setSearch(event.target.value)} />
        <button type="button" className="knowledge-icon-button" aria-label="放大" onClick={() => zoomAt(CENTER_X, CENTER_Y, 1.2)}>+</button>
        <button type="button" className="knowledge-icon-button" aria-label="缩小" onClick={() => zoomAt(CENTER_X, CENTER_Y, 1 / 1.2)}>−</button>
        <button type="button" className="knowledge-icon-button" aria-label="重置视图" onClick={() => { resetView(); clearPins(); }}>1:1</button>
        <button type="button" onClick={() => downloadKnowledgeJson('knowledge-graph.json', graph)}><AppIcon name="download" size={14} />JSON</button>
      </div>
      <div className="knowledge-toolbar knowledge-graph-status">
        <span className="knowledge-hint">
          {renderNodes.length} 个节点 · {visibleGraph.edges.filter(edge => positions.has(edge.source) && positions.has(edge.target)).length} 条关系
          {layoutMode === 'force' && viewMode === 'global' ? ' · 可拖拽固定节点' : ''}
          {viewMode === 'local' && focused ? ` · 以「${graph.nodes.find(node => node.id === focused)?.title ?? focused}」为中心 ${MAX_DEPTH} 跳` : ''}
        </span>
      </div>
      {error && <KnowledgeError message={error} />}
      {!graph.nodes.length ? (
        <KnowledgeEmpty title="还没有可绘制的关系" icon="workflow">扫描包含 Wiki 链接的 Markdown 后生成关系图。</KnowledgeEmpty>
      ) : !renderNodes.length ? (
        <KnowledgeEmpty title="没有可显示的关系" icon="workflow">
          {viewMode === 'local' && focused ? '当前过滤条件下该节点没有可绘制关系，试试切换为全局视图或清除过滤。' : '当前过滤条件下没有节点，试试清除标签或搜索条件。'}
        </KnowledgeEmpty>
      ) : (
        <svg ref={svgRef} className={`knowledge-graph-svg${panning ? ' is-panning' : ''}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="文档关系图" {...handlers}>
          <g transform={`translate(${viewport.panX} ${viewport.panY}) scale(${viewport.zoom})`}>
            <g className="knowledge-graph-edges" stroke="currentColor">
              {visibleGraph.edges.map(edge => {
                const from = positions.get(edge.source);
                const to = positions.get(edge.target);
                if (!from || !to) return null;
                const incident = hovered !== null && (edge.source === hovered || edge.target === hovered);
                return (
                  <line key={`${edge.source}:${edge.target}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y}
                    className={highlightSet !== null && !incident ? 'is-dimmed' : incident ? 'is-highlighted' : undefined} />
                );
              })}
            </g>
            {renderNodes.map(node => {
              const point = positions.get(node.id);
              if (!point) return null;
              const isFocus = focused === node.id;
              const isRoot = viewMode === 'local' && focused === node.id;
              const degree = degrees.get(node.id) ?? 0;
              const radius = isRoot ? 13 : isFocus ? 11 : Math.min(13, 7 + Math.floor(Math.sqrt(degree) * 1.5));
              return (
                <g
                  className={`knowledge-graph-node is-group-${assignNodeGroup(node)}${isFocus ? ' is-focused' : ''}${isRoot ? ' is-root' : ''}${pinned.has(node.id) ? ' is-pinned' : ''}${highlightSet !== null && !highlightSet.has(node.id) ? ' is-dimmed' : ''}${hovered === node.id ? ' is-hovered' : ''}`}
                  role="button" tabIndex={0} aria-label={`打开文档：${node.title}`} key={node.id}
                  transform={`translate(${point.x} ${point.y})`}
                  onPointerDown={event => { if (layoutMode === 'force' && viewMode === 'global') startNodeDrag(event, node.id, point); else event.stopPropagation(); }}
                  onPointerMove={moveNodeDrag}
                  onPointerUp={endNodeDrag}
                  onPointerEnter={() => setHovered(node.id)}
                  onPointerLeave={() => setHovered(current => (current === node.id ? null : current))}
                  onFocus={() => setFocused(node.id)}
                  onClick={() => setFocused(node.id)}
                  onDoubleClick={() => activate(node.id)}
                  onKeyDown={event => keyActivate(event, node.id)}
                >
                  <title>{`${node.title}（${degree} 条链接）`}</title>
                  <circle r={radius} stroke="currentColor" fill="var(--bg-panel)" />
                  <circle className="knowledge-graph-dot" r="2.5" fill="currentColor" />
                  <text textAnchor="middle" y={radius + 14}>{node.title.length > 16 ? `${node.title.slice(0, 15)}…` : node.title}</text>
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {viewMode === 'local' && !focused && graph.nodes.length > 0 ? (
        <p className="knowledge-hint knowledge-graph-tip">点击任意节点选中后，局部视图将以它为中心展示 {MAX_DEPTH} 跳内关系；双击或按 Enter 打开文档。</p>
      ) : null}
    </div>
  );
}
