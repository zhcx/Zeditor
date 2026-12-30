/**
 * forceGraph — 零外部依赖的力导向图谱布局引擎（确定性迭代，支持拖拽固定节点）。
 *
 * 不依赖 DOM，可直接由 node:test 测试。
 */
import type { GraphEdge, GraphNode, Point } from './graphLayout.ts';

export interface ForceLayoutOptions {
  iterations?: number;
  pinned?: ReadonlyMap<string, Point>;
}

/** 依据首标签或父目录为节点分配稳定的视觉分组编号（0–5）。 */
export function assignNodeGroup(node: GraphNode): number {
  const key = node.tags[0]?.split('/')[0]
    || node.id.replace(/\\/g, '/').split('/').slice(-2, -1)[0]
    || 'default';
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 6;
}

/** 计算节点度数（用于按重要度自适应缩放节点半径）。 */
export function computeNodeDegrees(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): Map<string, number> {
  const degrees = new Map<string, number>();
  for (const node of nodes) degrees.set(node.id, 0);
  for (const edge of edges) {
    degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1);
  }
  return degrees;
}

/**
 * 确定性力导向布局（Fruchterman-Reingold 变体）：
 * - 节点初始按黄金角螺旋排布（无随机抖动）；
 * - 斥力推开重叠节点、边弹簧拉近关联节点、弱中心引力防止孤立点飘出画布；
 * - 用户拖拽固定的 `pinned` 节点保持坐标不动，周围节点自动弹性重排。
 */
export function computeForceLayout(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  width: number,
  height: number,
  options: ForceLayoutOptions = {},
): Map<string, Point> {
  const count = nodes.length;
  const result = new Map<string, Point>();
  if (count === 0) return result;

  const cx = width / 2;
  const cy = height / 2;
  const pinned = options.pinned;

  if (count === 1) {
    const fixed = pinned?.get(nodes[0].id);
    result.set(nodes[0].id, fixed ?? { x: cx, y: cy });
    return result;
  }

  const area = Math.max(1, width * height);
  const idealLength = Math.max(46, Math.min(130, Math.sqrt(area / count) * 0.72));
  const iterations = options.iterations ?? (count > 200 ? 45 : 85);

  const idToIndex = new Map<string, number>();
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const vx = new Float64Array(count);
  const vy = new Float64Array(count);
  const isPinned = new Uint8Array(count);

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const baseRadius = Math.min(width, height) * 0.34;

  nodes.forEach((node, i) => {
    idToIndex.set(node.id, i);
    const fixed = pinned?.get(node.id);
    if (fixed) {
      xs[i] = fixed.x;
      ys[i] = fixed.y;
      isPinned[i] = 1;
    } else {
      const r = baseRadius * Math.sqrt((i + 0.5) / count);
      const theta = i * goldenAngle;
      xs[i] = cx + Math.cos(theta) * r;
      ys[i] = cy + Math.sin(theta) * r;
    }
  });

  const indexedEdges: Array<[number, number]> = [];
  for (const edge of edges) {
    const s = idToIndex.get(edge.source);
    const t = idToIndex.get(edge.target);
    if (s !== undefined && t !== undefined && s !== t) {
      indexedEdges.push([s, t]);
    }
  }

  const repulsionStrength = idealLength * idealLength * 0.9;
  const springStrength = 0.06;
  const gravityStrength = 0.035;
  const damping = 0.82;
  const maxStep = Math.min(width, height) * 0.08;
  const pad = 34;

  for (let iter = 0; iter < iterations; iter += 1) {
    const cooling = 1 - iter / (iterations + 12);

    // 1. 节点间斥力
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const dx = xs[i] - xs[j];
        const dy = ys[i] - ys[j];
        const distSq = dx * dx + dy * dy + 0.01;
        const dist = Math.sqrt(distSq);
        const force = Math.min(maxStep, repulsionStrength / distSq);
        const fx = (dx / dist) * force * 0.35;
        const fy = (dy / dist) * force * 0.35;
        if (!isPinned[i]) { vx[i] += fx; vy[i] += fy; }
        if (!isPinned[j]) { vx[j] -= fx; vy[j] -= fy; }
      }
    }

    // 2. 边弹簧引力
    for (const [s, t] of indexedEdges) {
      const dx = xs[t] - xs[s];
      const dy = ys[t] - ys[s];
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const displacement = dist - idealLength;
      const force = displacement * springStrength;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!isPinned[s]) { vx[s] += fx; vy[s] += fy; }
      if (!isPinned[t]) { vx[t] -= fx; vy[t] -= fy; }
    }

    // 3. 弱向心引力 + 速度积分 + 软边界约束
    for (let i = 0; i < count; i += 1) {
      if (isPinned[i]) continue;
      vx[i] = (vx[i] + (cx - xs[i]) * gravityStrength) * damping * cooling;
      vy[i] = (vy[i] + (cy - ys[i]) * gravityStrength) * damping * cooling;
      const speed = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]);
      if (speed > maxStep) {
        vx[i] = (vx[i] / speed) * maxStep;
        vy[i] = (vy[i] / speed) * maxStep;
      }
      xs[i] = Math.max(pad, Math.min(width - pad, xs[i] + vx[i]));
      ys[i] = Math.max(pad, Math.min(height - pad, ys[i] + vy[i]));
    }
  }

  nodes.forEach((node, i) => {
    result.set(node.id, { x: xs[i], y: ys[i] });
  });
  return result;
}
