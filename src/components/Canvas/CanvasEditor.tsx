import { useCallback, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { AppIcon } from '../Icons/AppIcon';
import { useAppStore } from '../../stores/appStore';
import { useAIStore } from '../../stores/aiStore';
import { knowledgeIndexService } from '../../services/knowledgeIndex';
import {
  addCanvasNode,
  buildCanvasEdgePath,
  collectCanvasMarkdownForAI,
  connectCanvasNodes,
  createCanvasId,
  deleteCanvasNodes,
  parseJsonCanvas,
  serializeJsonCanvas,
  updateCanvasNode,
  type CanvasNode,
  type JsonCanvasDocument,
} from '../../utils/jsonCanvas';
import { renderMarkdownToHtml } from '../../utils/markdownPipeline';
import '../../styles/canvas-editor.css';

export interface CanvasEditorProps {
  source: string;
  onChange: (nextSource: string) => void;
  onToggleRawJson: () => void;
}

const COLOR_PRESETS = ['1', '2', '3', '4', '5', '6'] as const;

/** 兼容 JSON Canvas 1.0 开放规范（.canvas）的内置视觉白板编辑器。 */
export function CanvasEditor({ source, onChange, onToggleRawJson }: CanvasEditorProps) {
  const { doc, error } = useMemo(() => parseJsonCanvas(source), [source]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [notePickerOpen, setNotePickerOpen] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<
    | { kind: 'pan'; startX: number; startY: number; originX: number; originY: number }
    | { kind: 'move'; id: string; startX: number; startY: number; originX: number; originY: number }
    | { kind: 'resize'; id: string; startX: number; startY: number; originW: number; originH: number }
    | null
  >(null);

  const commit = useCallback((next: JsonCanvasDocument) => {
    onChange(serializeJsonCanvas(next));
  }, [onChange]);

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    setSelected(new Set());
    setEditingId(null);
    setConnectFrom(null);
    dragRef.current = { kind: 'pan', startX: event.clientX, startY: event.clientY, originX: pan.x, originY: pan.y };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (active.kind === 'pan') {
      setPan({ x: active.originX + dx, y: active.originY + dy });
    } else if (active.kind === 'move') {
      const nextX = Math.round(active.originX + dx / zoom);
      const nextY = Math.round(active.originY + dy / zoom);
      commit(updateCanvasNode(doc, active.id, (n) => ({ ...n, x: nextX, y: nextY })));
    } else if (active.kind === 'resize') {
      const nextW = Math.max(120, Math.round(active.originW + dx / zoom));
      const nextH = Math.max(70, Math.round(active.originH + dy / zoom));
      commit(updateCanvasNode(doc, active.id, (n) => ({ ...n, width: nextW, height: nextH })));
    }
  };

  const handleStagePointerUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      setZoom((z) => Math.max(0.3, Math.min(2.4, Number((z * factor).toFixed(2)))));
    } else {
      setPan((p) => ({ x: p.x - event.deltaX, y: p.y - event.deltaY }));
    }
  };

  const addText = () => {
    const id = createCanvasId('t');
    const offset = doc.nodes.length * 24;
    commit(addCanvasNode(doc, {
      id,
      type: 'text',
      x: Math.round((-pan.x + 120 + offset) / zoom),
      y: Math.round((-pan.y + 100 + offset) / zoom),
      width: 260,
      height: 140,
      text: '## 新卡片\n\n双击此处编辑内容…',
    }));
    setSelected(new Set([id]));
    setEditingId(id);
  };

  const addGroup = () => {
    const id = createCanvasId('g');
    commit(addCanvasNode(doc, {
      id,
      type: 'group',
      x: Math.round((-pan.x + 80) / zoom),
      y: Math.round((-pan.y + 80) / zoom),
      width: 420,
      height: 280,
      label: '新分组',
    }));
    setSelected(new Set([id]));
  };

  const addNoteCard = (filePath: string) => {
    const id = createCanvasId('f');
    commit(addCanvasNode(doc, {
      id,
      type: 'file',
      x: Math.round((-pan.x + 160) / zoom),
      y: Math.round((-pan.y + 120) / zoom),
      width: 260,
      height: 110,
      file: filePath,
      color: '4',
    }));
    setSelected(new Set([id]));
    setNotePickerOpen(false);
  };

  const synthesizeWithAI = () => {
    const material = collectCanvasMarkdownForAI(doc, selected);
    if (!material.trim()) return;
    const ai = useAIStore.getState();
    ai.setChatbotVisible(true);
    void ai.sendChatMessage(
      `请基于以下视觉白板卡片与关联关系，综合整理成一篇结构清晰、逻辑连贯的 Markdown 文章：\n\n${material}`,
    );
  };

  const nodeMap = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const knowledgeNotes = notePickerOpen ? knowledgeIndexService.all().slice(0, 40) : [];

  const handleCardClick = (node: CanvasNode, shiftKey: boolean) => {
    if (connectFrom) {
      if (connectFrom !== node.id) {
        commit(connectCanvasNodes(doc, connectFrom, node.id));
      }
      setConnectFrom(null);
      return;
    }
    setSelected((prev) => {
      if (!shiftKey) return new Set([node.id]);
      const next = new Set(prev);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      return next;
    });
  };

  return (
    <div className="canvas-editor-shell">
      <div className="canvas-toolbar">
        <button type="button" onClick={addText}><AppIcon name="plus" size={14} />文本卡</button>
        <button type="button" onClick={() => setNotePickerOpen((open) => !open)}><AppIcon name="fileText" size={14} />笔记卡</button>
        <button type="button" onClick={addGroup}><AppIcon name="grid" size={14} />分组框</button>
        <button
          type="button"
          className={connectFrom ? 'is-active' : undefined}
          disabled={selected.size !== 1 && !connectFrom}
          title="选中一张卡片后点击此按钮，再点击目标卡片建立连线"
          onClick={() => {
            if (connectFrom) setConnectFrom(null);
            else {
              const first = [...selected][0];
              if (first) setConnectFrom(first);
            }
          }}
        >
          <AppIcon name="link" size={14} />{connectFrom ? '点击目标卡片连线…' : '连线'}
        </button>
        {selected.size > 0 && (
          <>
            <div className="canvas-color-dots" role="group" aria-label="卡片配色">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`canvas-color-dot color-${c}`}
                  aria-label={`配色 ${c}`}
                  onClick={() => {
                    let next = doc;
                    for (const id of selected) next = updateCanvasNode(next, id, (n) => ({ ...n, color: c }));
                    commit(next);
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              className="is-danger"
              onClick={() => { commit(deleteCanvasNodes(doc, selected)); setSelected(new Set()); }}
            >
              <AppIcon name="trash" size={14} />删除
            </button>
          </>
        )}
        <span className="canvas-toolbar-spacer" />
        <button type="button" onClick={synthesizeWithAI} disabled={doc.nodes.length === 0}>
          <AppIcon name="sparkles" size={14} />AI 综合成文
        </button>
        <button type="button" onClick={() => setZoom((z) => Math.max(0.3, Number((z / 1.15).toFixed(2))))}>−</button>
        <span className="canvas-zoom-label">{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((z) => Math.min(2.4, Number((z * 1.15).toFixed(2))))}>+</button>
        <button type="button" onClick={() => { setPan({ x: 0, y: 0 }); setZoom(1); }}>1:1</button>
        <button type="button" onClick={onToggleRawJson}><AppIcon name="code" size={14} />JSON 源码</button>
      </div>

      {notePickerOpen && (
        <div className="canvas-note-picker" role="dialog" aria-label="选择知识库笔记">
          <div className="canvas-note-picker-title">从知识库添加笔记卡</div>
          {knowledgeNotes.length === 0 ? (
            <div className="canvas-note-picker-empty">暂无已索引笔记，请先在「设置 → 知识库」扫描文件夹。</div>
          ) : (
            <div className="canvas-note-picker-list">
              {knowledgeNotes.map((note) => (
                <button key={note.path} type="button" onClick={() => addNoteCard(note.path)}>
                  <AppIcon name="fileText" size={13} />
                  <span>{note.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {error && <div className="canvas-error-banner" role="alert">JSON Canvas 解析失败：{error}</div>}

      <div
        ref={stageRef}
        className="canvas-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onWheel={handleWheel}
      >
        <div className="canvas-viewport" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg className="canvas-edges-svg" width="4000" height="4000" viewBox="-1000 -1000 4000 4000">
            <defs>
              <marker id="zeditor-canvas-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
                <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" />
              </marker>
            </defs>
            {doc.edges.map((edge) => {
              const from = nodeMap.get(edge.fromNode);
              const to = nodeMap.get(edge.toNode);
              if (!from || !to) return null;
              const { d, midX, midY } = buildCanvasEdgePath(from, to, edge.fromSide, edge.toSide);
              return (
                <g key={edge.id} className="canvas-edge-group">
                  <path d={d} fill="none" stroke="currentColor" strokeWidth="2" markerEnd="url(#zeditor-canvas-arrow)" />
                  {edge.label && (
                    <text x={midX} y={midY - 6} textAnchor="middle" className="canvas-edge-label">{edge.label}</text>
                  )}
                </g>
              );
            })}
          </svg>

          {doc.nodes.map((node) => {
            const isSelected = selected.has(node.id);
            const isEditing = editingId === node.id;
            return (
              <div
                key={node.id}
                className={`canvas-card type-${node.type}${node.color ? ` color-${node.color}` : ''}${isSelected ? ' is-selected' : ''}${connectFrom === node.id ? ' is-connecting' : ''}`}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (isEditing) return;
                  handleCardClick(node, event.shiftKey);
                  dragRef.current = { kind: 'move', id: node.id, startX: event.clientX, startY: event.clientY, originX: node.x, originY: node.y };
                  stageRef.current?.setPointerCapture?.(event.pointerId);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (node.type === 'text' || node.type === 'group') setEditingId(node.id);
                  else if (node.type === 'file') void useAppStore.getState().openFile(node.file).catch(() => undefined);
                }}
              >
                {node.type === 'group' ? (
                  isEditing ? (
                    <input
                      className="canvas-group-input"
                      autoFocus
                      value={node.label ?? ''}
                      onChange={(e) => commit(updateCanvasNode(doc, node.id, (n) => (n.type === 'group' ? { ...n, label: e.target.value } : n)))}
                      onBlur={() => setEditingId(null)}
                    />
                  ) : (
                    <div className="canvas-group-label">{node.label || '分组'}</div>
                  )
                ) : node.type === 'text' ? (
                  isEditing ? (
                    <textarea
                      className="canvas-card-textarea"
                      autoFocus
                      value={node.text}
                      onChange={(e) => commit(updateCanvasNode(doc, node.id, (n) => (n.type === 'text' ? { ...n, text: e.target.value } : n)))}
                      onBlur={() => setEditingId(null)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setEditingId(null); }}
                    />
                  ) : (
                    <div
                      className="canvas-card-markdown"
                      dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(node.text) }}
                    />
                  )
                ) : node.type === 'file' ? (
                  <div className="canvas-card-file">
                    <AppIcon name="fileText" size={16} />
                    <div>
                      <strong>{node.file.split(/[\\/]/).pop()}</strong>
                      <small>双击打开笔记</small>
                    </div>
                  </div>
                ) : (
                  <div className="canvas-card-file">
                    <AppIcon name="link" size={16} />
                    <div><strong>{node.url}</strong></div>
                  </div>
                )}

                <div
                  className="canvas-resize-handle"
                  title="拖动调整大小"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    dragRef.current = { kind: 'resize', id: node.id, startX: event.clientX, startY: event.clientY, originW: node.width, originH: node.height };
                    stageRef.current?.setPointerCapture?.(event.pointerId);
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
