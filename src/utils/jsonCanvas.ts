/**
 * jsonCanvas — 兼容 JSON Canvas 1.0 开放规范（https://jsoncanvas.org/spec/1.0/）
 * 的纯函数解析、序列化、画布编辑与 AI 综合素材提取引擎。
 *
 * 与 Obsidian `.canvas` 文件 100% 互通。不依赖 DOM，可直接由 node:test 测试。
 */

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
export type CanvasColor = '1' | '2' | '3' | '4' | '5' | '6' | string;

interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor;
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: 'text';
  text: string;
}

export interface CanvasFileNode extends CanvasNodeBase {
  type: 'file';
  file: string;
  subpath?: string;
}

export interface CanvasLinkNode extends CanvasNodeBase {
  type: 'link';
  url: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
  type: 'group';
  label?: string;
}

export type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  toNode: string;
  toSide?: CanvasSide;
  color?: CanvasColor;
  label?: string;
}

export interface JsonCanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export function isCanvasFilePath(pathOrTitle: string | null | undefined): boolean {
  return Boolean(pathOrTitle && /\.canvas$/i.test(pathOrTitle.trim()));
}

export function createCanvasId(prefix = 'n'): string {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createStarterCanvas(): JsonCanvasDocument {
  const n1 = 'card_welcome';
  const n2 = 'card_ideas';
  return {
    nodes: [
      {
        id: n1,
        type: 'text',
        x: 80,
        y: 80,
        width: 280,
        height: 150,
        color: '5',
        text: '## 视觉白板（JSON Canvas 1.0）\n\n双击任意卡片编辑内容，拖动卡片排布思路；完全兼容 Obsidian `.canvas` 文件。',
      },
      {
        id: n2,
        type: 'text',
        x: 440,
        y: 110,
        width: 260,
        height: 130,
        color: '4',
        text: '## 关联与 AI 综合\n\n使用工具栏连接卡片、拖入知识库笔记，并可一键让 AI 综合选中卡片成文。',
      },
    ],
    edges: [
      { id: 'edge_starter', fromNode: n1, fromSide: 'right', toNode: n2, toSide: 'left', label: '延伸' },
    ],
  };
}

export function parseJsonCanvas(raw: string): { doc: JsonCanvasDocument; error: string | null } {
  if (!raw.trim()) return { doc: { nodes: [], edges: [] }, error: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { doc: { nodes: [], edges: [] }, error: '白板文件根节点必须是 JSON 对象' };
    }
    const record = parsed as { nodes?: unknown; edges?: unknown };
    const nodes: CanvasNode[] = [];
    if (Array.isArray(record.nodes)) {
      for (const item of record.nodes) {
        if (!item || typeof item !== 'object') continue;
        const n = item as Record<string, unknown>;
        if (typeof n.id !== 'string' || typeof n.x !== 'number' || typeof n.y !== 'number'
          || typeof n.width !== 'number' || typeof n.height !== 'number') continue;
        const base: CanvasNodeBase = {
          id: n.id,
          x: n.x,
          y: n.y,
          width: Math.max(80, n.width),
          height: Math.max(48, n.height),
          ...(typeof n.color === 'string' ? { color: n.color } : {}),
        };
        if (n.type === 'text' && typeof n.text === 'string') {
          nodes.push({ ...base, type: 'text', text: n.text });
        } else if (n.type === 'file' && typeof n.file === 'string') {
          nodes.push({ ...base, type: 'file', file: n.file, ...(typeof n.subpath === 'string' ? { subpath: n.subpath } : {}) });
        } else if (n.type === 'link' && typeof n.url === 'string') {
          nodes.push({ ...base, type: 'link', url: n.url });
        } else if (n.type === 'group') {
          nodes.push({ ...base, type: 'group', ...(typeof n.label === 'string' ? { label: n.label } : {}) });
        }
      }
    }
    const validIds = new Set(nodes.map((node) => node.id));
    const edges: CanvasEdge[] = [];
    if (Array.isArray(record.edges)) {
      for (const item of record.edges) {
        if (!item || typeof item !== 'object') continue;
        const e = item as Record<string, unknown>;
        if (typeof e.id !== 'string' || typeof e.fromNode !== 'string' || typeof e.toNode !== 'string') continue;
        if (!validIds.has(e.fromNode) || !validIds.has(e.toNode)) continue;
        edges.push({
          id: e.id,
          fromNode: e.fromNode,
          toNode: e.toNode,
          ...(typeof e.fromSide === 'string' ? { fromSide: e.fromSide as CanvasSide } : {}),
          ...(typeof e.toSide === 'string' ? { toSide: e.toSide as CanvasSide } : {}),
          ...(typeof e.label === 'string' ? { label: e.label } : {}),
          ...(typeof e.color === 'string' ? { color: e.color } : {}),
        });
      }
    }
    return { doc: { nodes, edges }, error: null };
  } catch (reason) {
    return {
      doc: { nodes: [], edges: [] },
      error: reason instanceof Error ? reason.message : 'JSON Canvas 格式无效',
    };
  }
}

export function serializeJsonCanvas(doc: JsonCanvasDocument): string {
  return `${JSON.stringify({ nodes: doc.nodes, edges: doc.edges }, null, 2)}\n`;
}

export function addCanvasNode(doc: JsonCanvasDocument, node: CanvasNode): JsonCanvasDocument {
  return { ...doc, nodes: [...doc.nodes, node] };
}

export function updateCanvasNode(
  doc: JsonCanvasDocument,
  id: string,
  updater: (node: CanvasNode) => CanvasNode,
): JsonCanvasDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => (node.id === id ? updater(node) : node)),
  };
}

export function connectCanvasNodes(
  doc: JsonCanvasDocument,
  fromNode: string,
  toNode: string,
  label?: string,
): JsonCanvasDocument {
  if (fromNode === toNode) return doc;
  if (doc.edges.some((edge) => edge.fromNode === fromNode && edge.toNode === toNode)) return doc;
  const from = doc.nodes.find((n) => n.id === fromNode);
  const to = doc.nodes.find((n) => n.id === toNode);
  if (!from || !to) return doc;
  const dx = (to.x + to.width / 2) - (from.x + from.width / 2);
  const dy = (to.y + to.height / 2) - (from.y + from.height / 2);
  const [fromSide, toSide]: [CanvasSide, CanvasSide] = Math.abs(dx) >= Math.abs(dy)
    ? (dx >= 0 ? ['right', 'left'] : ['left', 'right'])
    : (dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']);
  return {
    ...doc,
    edges: [...doc.edges, { id: createCanvasId('e'), fromNode, fromSide, toNode, toSide, ...(label ? { label } : {}) }],
  };
}

export function deleteCanvasNodes(doc: JsonCanvasDocument, ids: ReadonlySet<string>): JsonCanvasDocument {
  if (ids.size === 0) return doc;
  return {
    nodes: doc.nodes.filter((node) => !ids.has(node.id)),
    edges: doc.edges.filter((edge) => !ids.has(edge.fromNode) && !ids.has(edge.toNode)),
  };
}

export function computeNodeAnchor(node: CanvasNode, side: CanvasSide = 'right'): { x: number; y: number } {
  switch (side) {
    case 'top': return { x: node.x + node.width / 2, y: node.y };
    case 'bottom': return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left': return { x: node.x, y: node.y + node.height / 2 };
    case 'right': return { x: node.x + node.width, y: node.y + node.height / 2 };
  }
}

export function buildCanvasEdgePath(
  from: CanvasNode,
  to: CanvasNode,
  fromSide: CanvasSide = 'right',
  toSide: CanvasSide = 'left',
): { d: string; midX: number; midY: number } {
  const p1 = computeNodeAnchor(from, fromSide);
  const p2 = computeNodeAnchor(to, toSide);
  const dist = Math.max(40, Math.min(160, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.4));
  const offset = (p: { x: number; y: number }, side: CanvasSide) => {
    if (side === 'left') return { x: p.x - dist, y: p.y };
    if (side === 'right') return { x: p.x + dist, y: p.y };
    if (side === 'top') return { x: p.x, y: p.y - dist };
    return { x: p.x, y: p.y + dist };
  };
  const c1 = offset(p1, fromSide);
  const c2 = offset(p2, toSide);
  return {
    d: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
    midX: (p1.x + p2.x) / 2,
    midY: (p1.y + p2.y) / 2,
  };
}

/** 将选中卡片（或整张白板）导出为结构化 Markdown，供 AI 综合成文。 */
export function collectCanvasMarkdownForAI(
  doc: JsonCanvasDocument,
  selectedIds?: ReadonlySet<string>,
): string {
  const targetNodes = selectedIds && selectedIds.size > 0
    ? doc.nodes.filter((n) => selectedIds.has(n.id))
    : doc.nodes;
  const targetIdSet = new Set(targetNodes.map((n) => n.id));
  const sections = targetNodes.map((node, index) => {
    if (node.type === 'text') return `### 卡片 ${index + 1}\n${node.text.trim()}`;
    if (node.type === 'file') return `### 关联笔记 ${index + 1}\n[[${node.file}${node.subpath ?? ''}]]`;
    if (node.type === 'link') return `### 链接卡片 ${index + 1}\n${node.url}`;
    return `### 分组：${node.label || `组 ${index + 1}`}`;
  });
  const relations = doc.edges
    .filter((edge) => targetIdSet.has(edge.fromNode) && targetIdSet.has(edge.toNode))
    .map((edge) => `- ${edge.fromNode} → ${edge.toNode}${edge.label ? `（${edge.label}）` : ''}`);
  if (relations.length > 0) {
    sections.push(`### 卡片关联关系\n${relations.join('\n')}`);
  }
  return sections.join('\n\n');
}
