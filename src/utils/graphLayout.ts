/**
 * Pure graph algorithms for the knowledge graph view: adjacency, neighborhood
 * exploration (local graph), radial/circular layout and filtering.
 *
 * Kept DOM-free and framework-free so they can be unit-tested with node:test
 * and reused by any future graph surface (the roadmap reserves the graph Token
 * layer for a possible GPUI port).
 */

export interface GraphNode {
  id: string;
  title: string;
  tags: string[];
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Point {
  x: number;
  y: number;
}

/** Build an undirected adjacency list from directed (source→target) edges. */
export function buildAdjacency(edges: readonly GraphEdge[]): Map<string, Set<string>> {
  const adjacency = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    let set = adjacency.get(from);
    if (!set) {
      set = new Set();
      adjacency.set(from, set);
    }
    set.add(to);
  };
  for (const edge of edges) {
    link(edge.source, edge.target);
    link(edge.target, edge.source);
  }
  return adjacency;
}

/** Breadth-first exploration: every node id within `maxDepth` hops of `rootId` (inclusive). */
export function neighborhoodIds(
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
  rootId: string,
  maxDepth: number,
): Set<string> {
  const visited = new Set<string>([rootId]);
  let frontier = [rootId];
  for (let depth = 0; depth < maxDepth; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighbor of adjacency.get(id) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
  }
  return visited;
}

/** Evenly space nodes on a circle centered in the viewport (global view). */
export function circularLayout(
  nodes: readonly GraphNode[],
  width: number,
  height: number,
): Map<string, Point> {
  const positions = new Map<string, Point>();
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.34;
  nodes.forEach((node, index) => {
    const angle = nodes.length === 1 ? 0 : (index / nodes.length) * Math.PI * 2 - Math.PI / 2;
    positions.set(node.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  });
  return positions;
}

/**
 * Radial layout centered on `rootId` (local view): ring `d` holds the nodes
 * `d` hops away. Alternate rings are rotated by half a step to reduce radial
 * overlap. Only nodes present in `nodes` are placed.
 */
export function radialLayout(
  nodes: readonly GraphNode[],
  rootId: string,
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
  width: number,
  height: number,
  maxDepth: number,
): Map<string, Point> {
  const positions = new Map<string, Point>();
  const present = new Set(nodes.map(node => node.id));
  if (!present.has(rootId)) return positions;
  const cx = width / 2;
  const cy = height / 2;
  const ringGap = Math.min(width, height) / (2 * (maxDepth + 0.5));
  const levels = new Map<string, number>([[rootId, 0]]);
  let frontier = [rootId];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighbor of adjacency.get(id) ?? []) {
        if (!levels.has(neighbor)) {
          levels.set(neighbor, depth);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
  }
  const byLevel = new Map<number, string[]>();
  for (const [id, level] of levels) {
    if (!present.has(id)) continue;
    const bucket = byLevel.get(level) ?? [];
    bucket.push(id);
    byLevel.set(level, bucket);
  }
  positions.set(rootId, { x: cx, y: cy });
  for (let depth = 1; depth <= maxDepth; depth++) {
    const ring = byLevel.get(depth) ?? [];
    if (!ring.length) continue;
    const radius = depth * ringGap;
    const phase = depth % 2 === 0 ? 0 : Math.PI / ring.length;
    ring.forEach((id, index) => {
      const angle = (index / ring.length) * Math.PI * 2 - Math.PI / 2 + phase;
      positions.set(id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
    });
  }
  return positions;
}

export interface GraphFilter {
  tag?: string | null;
  search?: string | null;
}

/** Filter nodes by tag and/or title search; keep only edges whose endpoints both survive. */
export function filterGraph(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  filter: GraphFilter,
): GraphData {
  let filtered: GraphNode[] = nodes.slice();
  if (filter.tag) filtered = filtered.filter(node => node.tags.includes(filter.tag as string));
  const search = filter.search?.trim().toLowerCase();
  if (search) filtered = filtered.filter(node => node.title.toLowerCase().includes(search));
  const visible = new Set(filtered.map(node => node.id));
  const keptEdges = edges.filter(edge => visible.has(edge.source) && visible.has(edge.target));
  return { nodes: filtered, edges: keptEdges };
}