import RBush from 'rbush';
import type { DocState, RelCtrlOffset, RelationshipEntity } from './schema';
import type { BoundaryBox, LayoutResult, NodeBox, SummaryBracketBox, TreeEdge } from './layout';
import type { ViewportWorldBounds } from './camera';

export type SpatialKind = 'node' | 'boundary' | 'edge' | 'summary' | 'relationship';

export interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  kind: SpatialKind;
  id: string;
}

export interface ComputedRelationshipCurve {
  rel: RelationshipEntity;
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x3: number;
  y3: number;
  snapped: boolean;
}

export function resolveVisibleEndpoint(
  doc: DocState,
  layout: LayoutResult,
  nodeId: string,
): { box: NodeBox; snapped: boolean } | null {
  const direct = layout.nodeBoxes.get(nodeId);
  if (direct) return { box: direct, snapped: false };
  let cur = doc.nodes[nodeId]?.parent_id ?? null;
  let guard = 0;
  while (cur && guard < 1000) {
    const box = layout.nodeBoxes.get(cur);
    if (box) return { box, snapped: true };
    cur = doc.nodes[cur]?.parent_id ?? null;
    guard++;
  }
  return null;
}

export function computeRelationshipCurve(
  doc: DocState,
  layout: LayoutResult,
  rel: RelationshipEntity,
): ComputedRelationshipCurve | null {
  const src = resolveVisibleEndpoint(doc, layout, rel.source_node_id);
  const dst = resolveVisibleEndpoint(doc, layout, rel.target_node_id);
  if (!src || !dst || src.box.nodeId === dst.box.nodeId) return null;

  const sCx = src.box.x + src.box.width / 2;
  const sCy = src.box.y + src.box.height / 2;
  const dCx = dst.box.x + dst.box.width / 2;
  const dCy = dst.box.y + dst.box.height / 2;

  const dx = dCx - sCx;
  const x0 = dx >= 0 ? src.box.x + src.box.width : src.box.x;
  const y0 = sCy;
  const x3 = dx >= 0 ? dst.box.x : dst.box.x + dst.box.width;
  const y3 = dCy;

  let ctrl: RelCtrlOffset = {};
  try {
    ctrl = JSON.parse(rel.ctrl_json || '{}');
  } catch {
    ctrl = {};
  }

  const bend = Math.max(60, Math.hypot(x3 - x0, y3 - y0) * 0.3);
  const perpX = -(y3 - y0) / Math.max(1, Math.hypot(x3 - x0, y3 - y0));
  const perpY = (x3 - x0) / Math.max(1, Math.hypot(x3 - x0, y3 - y0));

  const cx1 = x0 + (x3 - x0) * 0.3 + perpX * bend * 0.45 + (ctrl.c1x ?? 0);
  const cy1 = y0 + (y3 - y0) * 0.3 + perpY * bend * 0.45 + (ctrl.c1y ?? 0);
  const cx2 = x0 + (x3 - x0) * 0.7 + perpX * bend * 0.45 + (ctrl.c2x ?? 0);
  const cy2 = y0 + (y3 - y0) * 0.7 + perpY * bend * 0.45 + (ctrl.c2y ?? 0);

  return { rel, x0, y0, cx1, cy1, cx2, cy2, x3, y3, snapped: src.snapped || dst.snapped };
}

export type HitResult =
  | { kind: 'collapse_btn'; nodeId: string }
  | { kind: 'link_badge'; nodeId: string }
  | { kind: 'rel_ctrl'; relId: string; handle: 1 | 2 }
  | { kind: 'node'; nodeId: string; box: NodeBox }
  | { kind: 'relationship'; relId: string }
  | { kind: 'boundary'; boundaryId: string }
  | { kind: 'canvas' };

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToCubicBezier(px: number, py: number, c: ComputedRelationshipCurve, steps = 20): number {
  let minD = Infinity;
  let prevX = c.x0;
  let prevY = c.y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * mt * c.x0 + 3 * mt * mt * t * c.cx1 + 3 * mt * t * t * c.cx2 + t * t * t * c.x3;
    const y = mt * mt * mt * c.y0 + 3 * mt * mt * t * c.cy1 + 3 * mt * t * t * c.cy2 + t * t * t * c.y3;
    const d = distToSegment(px, py, prevX, prevY, x, y);
    if (d < minD) minD = d;
    prevX = x;
    prevY = y;
  }
  return minD;
}

export class SpatialIndex {
  private tree = new RBush<SpatialItem>();
  public curves = new Map<string, ComputedRelationshipCurve>();
  public edgeMap = new Map<string, TreeEdge>();
  public boundaryMap = new Map<string, BoundaryBox>();
  public summaryMap = new Map<string, SummaryBracketBox>();

  public rebuild(layout: LayoutResult, doc: DocState): void {
    const items: SpatialItem[] = [];
    this.curves.clear();
    this.edgeMap.clear();
    this.boundaryMap.clear();
    this.summaryMap.clear();

    for (const box of layout.nodeBoxes.values()) {
      items.push({
        minX: box.x - 16,
        minY: box.y - 10,
        maxX: box.x + box.width + 24,
        maxY: box.y + box.height + 10,
        kind: 'node',
        id: box.nodeId,
      });
    }
    for (const b of layout.boundaries) {
      this.boundaryMap.set(b.boundaryId, b);
      items.push({
        minX: b.x,
        minY: b.y,
        maxX: b.x + b.width,
        maxY: b.y + b.height,
        kind: 'boundary',
        id: b.boundaryId,
      });
    }
    for (const e of layout.edges) {
      this.edgeMap.set(e.id, e);
      items.push({
        minX: Math.min(e.fromX, e.toX) - 6,
        minY: Math.min(e.fromY, e.toY) - 6,
        maxX: Math.max(e.fromX, e.toX) + 6,
        maxY: Math.max(e.fromY, e.toY) + 6,
        kind: 'edge',
        id: e.id,
      });
    }
    for (const s of layout.summaryBrackets) {
      this.summaryMap.set(s.summaryId, s);
      items.push({
        minX: Math.min(s.bracketX, s.tipX) - 6,
        minY: s.topY - 6,
        maxX: Math.max(s.bracketX, s.tipX) + 6,
        maxY: s.bottomY + 6,
        kind: 'summary',
        id: s.summaryId,
      });
    }
    for (const rel of Object.values(doc.relationships)) {
      if (rel.deleted_at !== null) continue;
      const c = computeRelationshipCurve(doc, layout, rel);
      if (!c) continue;
      this.curves.set(rel.id, c);
      items.push({
        minX: Math.min(c.x0, c.cx1, c.cx2, c.x3) - 14,
        minY: Math.min(c.y0, c.cy1, c.cy2, c.y3) - 14,
        maxX: Math.max(c.x0, c.cx1, c.cx2, c.x3) + 14,
        maxY: Math.max(c.y0, c.cy1, c.cy2, c.y3) + 14,
        kind: 'relationship',
        id: rel.id,
      });
    }

    this.tree.clear();
    this.tree.load(items);
  }

  public queryViewport(bounds: ViewportWorldBounds): SpatialItem[] {
    return this.tree.search(bounds);
  }

  public queryRectNodes(minX: number, minY: number, maxX: number, maxY: number, layout: LayoutResult): string[] {
    const candidates = this.tree.search({ minX, minY, maxX, maxY });
    const ids: string[] = [];
    for (const item of candidates) {
      if (item.kind !== 'node') continue;
      const box = layout.nodeBoxes.get(item.id);
      if (!box) continue;
      const overlap =
        box.x <= maxX && box.x + box.width >= minX && box.y <= maxY && box.y + box.height >= minY;
      if (overlap) ids.push(item.id);
    }
    return ids;
  }

  /** Two-phase hit test: R-Tree AABB coarse filter -> exact geometry fine filter. */
  public hitTest(
    worldX: number,
    worldY: number,
    scale: number,
    layout: LayoutResult,
    selectedRelId: string | null,
    linkCountFn: (nodeId: string) => number,
    hasChildrenFn: (nodeId: string) => boolean,
  ): HitResult {
    const tol = Math.max(8, 10 / Math.max(scale, 0.2));

    // 1. Check active relationship Bezier control handles first
    if (selectedRelId) {
      const curve = this.curves.get(selectedRelId);
      if (curve) {
        if (Math.hypot(worldX - curve.cx1, worldY - curve.cy1) <= tol) {
          return { kind: 'rel_ctrl', relId: selectedRelId, handle: 1 };
        }
        if (Math.hypot(worldX - curve.cx2, worldY - curve.cy2) <= tol) {
          return { kind: 'rel_ctrl', relId: selectedRelId, handle: 2 };
        }
      }
    }

    const candidates = this.tree.search({
      minX: worldX - tol,
      minY: worldY - tol,
      maxX: worldX + tol,
      maxY: worldY + tol,
    });

    // 2. Check node interactive badges & nodes
    for (const item of candidates) {
      if (item.kind !== 'node') continue;
      const box = layout.nodeBoxes.get(item.id);
      if (!box) continue;

      // Collapse button hit (outer vertical midpoint of node)
      if (box.depth > 0 && (box.isCollapsed || hasChildrenFn(box.nodeId))) {
        const cx = box.direction === 1 ? box.x + box.width + 10 : box.x - 10;
        const cy = box.y + box.height / 2;
        if (Math.hypot(worldX - cx, worldY - cy) <= Math.max(10, 11 / Math.max(scale, 0.3))) {
          return { kind: 'collapse_btn', nodeId: box.nodeId };
        }
      }

      // Bi-link badge hit (top-right corner of node)
      if (linkCountFn(box.nodeId) > 0) {
        const bx = box.x + box.width - 6;
        const by = box.y - 2;
        if (worldX >= bx - 22 && worldX <= bx + 14 && worldY >= by - 10 && worldY <= by + 12) {
          return { kind: 'link_badge', nodeId: box.nodeId };
        }
      }

      if (worldX >= box.x && worldX <= box.x + box.width && worldY >= box.y && worldY <= box.y + box.height) {
        return { kind: 'node', nodeId: box.nodeId, box };
      }
    }

    // 3. Relationship Bezier precise polyline distance check
    let bestRelId: string | null = null;
    let bestDist = tol;
    for (const item of candidates) {
      if (item.kind !== 'relationship') continue;
      const curve = this.curves.get(item.id);
      if (!curve) continue;
      const d = distToCubicBezier(worldX, worldY, curve);
      if (d < bestDist) {
        bestDist = d;
        bestRelId = item.id;
      }
    }
    if (bestRelId) return { kind: 'relationship', relId: bestRelId };

    // 4. Boundary hit (prefer innermost boundary)
    let hitBoundary: BoundaryBox | null = null;
    for (const item of candidates) {
      if (item.kind !== 'boundary') continue;
      const b = this.boundaryMap.get(item.id);
      if (!b) continue;
      if (worldX >= b.x && worldX <= b.x + b.width && worldY >= b.y && worldY <= b.y + b.height) {
        if (!hitBoundary || b.width * b.height < hitBoundary.width * hitBoundary.height) {
          hitBoundary = b;
        }
      }
    }
    if (hitBoundary) return { kind: 'boundary', boundaryId: hitBoundary.boundaryId };

    return { kind: 'canvas' };
  }
}
