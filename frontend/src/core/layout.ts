import type { BoundaryEntity, DocState, NodeEntity, SummaryEntity } from './schema';
import type { DerivedIndices, SessionState } from './store';
import type { NodeTextMetrics, TextLayoutCache } from './textLayout';

export interface NodeBox {
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  direction: 1 | -1;
  metrics: NodeTextMetrics;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
}

export interface TreeEdge {
  id: string;
  parentId: string;
  childId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  direction: 1 | -1;
  depth: number;
}

export interface BoundaryBox {
  boundaryId: string;
  parentId: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface SummaryBracketBox {
  summaryId: string;
  parentId: string;
  summaryRootId: string;
  direction: 1 | -1;
  bracketX: number;
  topY: number;
  bottomY: number;
  midY: number;
  tipX: number;
}

export interface LayoutResult {
  nodeBoxes: Map<string, NodeBox>;
  edges: TreeEdge[];
  boundaries: BoundaryBox[];
  summaryBrackets: SummaryBracketBox[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

interface SubtreeMeasure {
  nodeId: string;
  nodeWidth: number;
  nodeHeight: number;
  subtreeWidth: number;
  subtreeHeight: number;
  depth: number;
  metrics: NodeTextMetrics;
  isCollapsed: boolean;
  hiddenCount: number;
  children: SubtreeMeasure[];
  childSlots: ChildSlotLayout[];
  childrenTotalHeight: number;
}

interface ChildSlotLayout {
  childIndex: number;
  offsetY: number;
  height: number;
  extraTop: number;
  extraBottom: number;
}

const H_GAP = 54;
const V_GAP = 14;
const BOUNDARY_PAD_X = 14;
const BOUNDARY_PAD_TOP = 26;
const BOUNDARY_PAD_BOTTOM = 12;
const SUMMARY_BRACKET_GAP = 20;
const SUMMARY_BRACKET_WIDTH = 18;
const SUMMARY_ROOT_GAP = 12;

interface RangeMeta<T> {
  item: T;
  lo: number;
  hi: number;
  span: number;
  summaryMeasure?: SubtreeMeasure;
}

export function computeLayout(
  doc: DocState,
  indices: DerivedIndices,
  session: SessionState,
  textCache: TextLayoutCache,
): LayoutResult {
  const nodeBoxes = new Map<string, NodeBox>();
  const edges: TreeEdge[] = [];
  const boundaries: BoundaryBox[] = [];
  const summaryBrackets: SummaryBracketBox[] = [];

  const root = doc.nodes[doc.map.root_id];
  if (!root || root.deleted_at !== null) {
    return { nodeBoxes, edges, boundaries, summaryBrackets, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  }

  const hiddenCountMemo = new Map<string, number>();
  const countDescendants = (nodeId: string): number => {
    const cached = hiddenCountMemo.get(nodeId);
    if (cached !== undefined) return cached;
    const children = indices.childrenByParent.get(nodeId) ?? [];
    let total = 0;
    for (const ch of children) {
      total += 1 + countDescendants(ch.id);
    }
    hiddenCountMemo.set(nodeId, total);
    return total;
  };

  const isEffectivelyCollapsed = (n: NodeEntity): boolean =>
    n.id !== doc.map.root_id && n.collapsed === 1 && !session.tempExpandedIds.has(n.id);

  // Measure a list of children under parentId, accounting for boundaries & summaries
  const measureChildGroup = (
    parentId: string,
    childEntities: NodeEntity[],
    depth: number,
  ): {
    measures: SubtreeMeasure[];
    slots: ChildSlotLayout[];
    totalHeight: number;
    maxChildSubtreeW: number;
    boundaryMetas: RangeMeta<BoundaryEntity>[];
    summaryMetas: RangeMeta<SummaryEntity>[];
  } => {
    const idxMap = new Map<string, number>();
    childEntities.forEach((c, i) => idxMap.set(c.id, i));
    const measures = childEntities.map((c) => measureSubtree(c, depth));

    const extraTop = new Array<number>(childEntities.length).fill(0);
    const extraBottom = new Array<number>(childEntities.length).fill(0);

    // 1. Collect valid boundaries for this group
    const boundaryMetas: RangeMeta<BoundaryEntity>[] = [];
    for (const b of indices.boundariesByParent.get(parentId) ?? []) {
      const s = idxMap.get(b.start_node_id);
      const e = idxMap.get(b.end_node_id);
      if (s === undefined || e === undefined) continue;
      const lo = Math.min(s, e);
      const hi = Math.max(s, e);
      boundaryMetas.push({ item: b, lo, hi, span: hi - lo });
      extraTop[lo] += BOUNDARY_PAD_TOP;
      extraBottom[hi] += BOUNDARY_PAD_BOTTOM;
    }
    boundaryMetas.sort((a, b) => b.span - a.span);

    // 2. Collect valid summaries for this group and measure their summary_root subtrees
    const summaryMetas: RangeMeta<SummaryEntity>[] = [];
    for (const s of indices.summariesByParent.get(parentId) ?? []) {
      const si = idxMap.get(s.start_node_id);
      const ei = idxMap.get(s.end_node_id);
      const sr = doc.nodes[s.summary_root_id];
      if (si === undefined || ei === undefined || !sr || sr.deleted_at !== null) continue;
      const lo = Math.min(si, ei);
      const hi = Math.max(si, ei);
      const sumMeasure = measureSubtree(sr, depth);
      summaryMetas.push({ item: s, lo, hi, span: hi - lo, summaryMeasure: sumMeasure });
    }
    summaryMetas.sort((a, b) => a.span - b.span);

    // Expand slots if any summary_root subtree is taller than its covered range
    for (const sm of summaryMetas) {
      let rangeH = 0;
      for (let i = sm.lo; i <= sm.hi; i++) {
        rangeH += extraTop[i] + measures[i].subtreeHeight + extraBottom[i];
        if (i > sm.lo) rangeH += V_GAP;
      }
      const needH = sm.summaryMeasure!.subtreeHeight;
      if (needH > rangeH) {
        const diff = (needH - rangeH) / 2;
        extraTop[sm.lo] += diff;
        extraBottom[sm.hi] += diff;
      }
    }

    const slots: ChildSlotLayout[] = [];
    let cursorY = 0;
    let maxChildSubtreeW = 0;
    for (let i = 0; i < measures.length; i++) {
      if (i > 0) cursorY += V_GAP;
      const topPad = extraTop[i];
      const botPad = extraBottom[i];
      slots.push({
        childIndex: i,
        offsetY: cursorY + topPad,
        height: measures[i].subtreeHeight,
        extraTop: topPad,
        extraBottom: botPad,
      });
      cursorY += topPad + measures[i].subtreeHeight + botPad;
      if (measures[i].subtreeWidth > maxChildSubtreeW) {
        maxChildSubtreeW = measures[i].subtreeWidth;
      }
    }

    // Account for horizontal extension of boundaries & summaries
    let extraW = boundaryMetas.length > 0 ? BOUNDARY_PAD_X * 2 : 0;
    for (const sm of summaryMetas) {
      const sumTotalW =
        SUMMARY_BRACKET_GAP + SUMMARY_BRACKET_WIDTH + SUMMARY_ROOT_GAP + sm.summaryMeasure!.subtreeWidth;
      if (sumTotalW > extraW) extraW = sumTotalW;
    }

    return {
      measures,
      slots,
      totalHeight: cursorY,
      maxChildSubtreeW: maxChildSubtreeW + extraW,
      boundaryMetas,
      summaryMetas,
    };
  };

  const groupCache = new Map<
    string,
    ReturnType<typeof measureChildGroup>
  >();

  const measureSubtree = (node: NodeEntity, depth: number): SubtreeMeasure => {
    const metrics = textCache.getMetrics(node, depth);
    const collapsed = isEffectivelyCollapsed(node);
    const hiddenCount = collapsed ? countDescendants(node.id) : 0;
    const rawChildren = collapsed ? [] : indices.childrenByParent.get(node.id) ?? [];

    if (rawChildren.length === 0) {
      return {
        nodeId: node.id,
        nodeWidth: metrics.boxWidth,
        nodeHeight: metrics.boxHeight,
        subtreeWidth: metrics.boxWidth,
        subtreeHeight: metrics.boxHeight,
        depth,
        metrics,
        isCollapsed: collapsed,
        hiddenCount,
        children: [],
        childSlots: [],
        childrenTotalHeight: 0,
      };
    }

    const grp = measureChildGroup(node.id, rawChildren, depth + 1);
    groupCache.set(node.id, grp);
    return {
      nodeId: node.id,
      nodeWidth: metrics.boxWidth,
      nodeHeight: metrics.boxHeight,
      subtreeWidth: metrics.boxWidth + H_GAP + grp.maxChildSubtreeW,
      subtreeHeight: Math.max(metrics.boxHeight, grp.totalHeight),
      depth,
      metrics,
      isCollapsed: collapsed,
      hiddenCount,
      children: grp.measures,
      childSlots: grp.slots,
      childrenTotalHeight: grp.totalHeight,
    };
  };

  interface PlacedBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  const mergeBounds = (a: PlacedBounds, b: PlacedBounds): PlacedBounds => ({
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  });

  const placeGroup = (
    parentBox: NodeBox,
    grp: ReturnType<typeof measureChildGroup>,
    direction: 1 | -1,
    centerY: number,
  ): PlacedBounds => {
    const startY = centerY - grp.totalHeight / 2;
    const childAnchorX = direction === 1 ? parentBox.x + parentBox.width + H_GAP : parentBox.x - H_GAP;
    const childSubtreeBounds: PlacedBounds[] = [];

    for (let i = 0; i < grp.measures.length; i++) {
      const m = grp.measures[i];
      const slot = grp.slots[i];
      const subCenterY = startY + slot.offsetY + slot.height / 2;
      const b = placeSubtree(m, childAnchorX, subCenterY, direction, parentBox);
      childSubtreeBounds.push(b);
    }

    let groupBounds: PlacedBounds = {
      minX: parentBox.x,
      minY: parentBox.y,
      maxX: parentBox.x + parentBox.width,
      maxY: parentBox.y + parentBox.height,
    };
    for (const cb of childSubtreeBounds) groupBounds = mergeBounds(groupBounds, cb);

    // Emit boundaries (outermost first for clean z-order)
    const boundaryDepthCount = new Map<number, number>();
    for (const bm of grp.boundaryMetas) {
      let rb = childSubtreeBounds[bm.lo];
      for (let i = bm.lo + 1; i <= bm.hi; i++) {
        rb = mergeBounds(rb, childSubtreeBounds[i]);
      }
      // Nesting depth inset
      let nest = 0;
      for (let i = bm.lo; i <= bm.hi; i++) {
        nest = Math.max(nest, boundaryDepthCount.get(i) ?? 0);
      }
      for (let i = bm.lo; i <= bm.hi; i++) boundaryDepthCount.set(i, nest + 1);
      const padX = BOUNDARY_PAD_X + nest * 6;
      const padTop = BOUNDARY_PAD_TOP + nest * 6;
      const padBot = BOUNDARY_PAD_BOTTOM + nest * 6;
      const bx: BoundaryBox = {
        boundaryId: bm.item.id,
        parentId: parentBox.nodeId,
        label: bm.item.label,
        x: rb.minX - padX,
        y: rb.minY - padTop,
        width: rb.maxX - rb.minX + padX * 2,
        height: rb.maxY - rb.minY + padTop + padBot,
        depth: nest,
      };
      boundaries.push(bx);
      groupBounds = mergeBounds(groupBounds, {
        minX: bx.x,
        minY: bx.y,
        maxX: bx.x + bx.width,
        maxY: bx.y + bx.height,
      });
    }

    // Emit summaries and place their summary_root subtrees outward
    for (const sm of grp.summaryMetas) {
      let rb = childSubtreeBounds[sm.lo];
      for (let i = sm.lo + 1; i <= sm.hi; i++) {
        rb = mergeBounds(rb, childSubtreeBounds[i]);
      }
      const outerX = direction === 1 ? rb.maxX + SUMMARY_BRACKET_GAP : rb.minX - SUMMARY_BRACKET_GAP;
      const tipX = outerX + direction * SUMMARY_BRACKET_WIDTH;
      const midY = (rb.minY + rb.maxY) / 2;
      summaryBrackets.push({
        summaryId: sm.item.id,
        parentId: parentBox.nodeId,
        summaryRootId: sm.item.summary_root_id,
        direction,
        bracketX: outerX,
        topY: rb.minY,
        bottomY: rb.maxY,
        midY,
        tipX,
      });
      const sumAnchorX = tipX + direction * SUMMARY_ROOT_GAP;
      const sumBounds = placeSubtree(sm.summaryMeasure!, sumAnchorX, midY, direction, null);
      groupBounds = mergeBounds(groupBounds, sumBounds);
    }

    return groupBounds;
  };

  const placeSubtree = (
    m: SubtreeMeasure,
    anchorX: number,
    centerY: number,
    direction: 1 | -1,
    parentBox: NodeBox | null,
  ): PlacedBounds => {
    const x = direction === 1 ? anchorX : anchorX - m.nodeWidth;
    const y = centerY - m.nodeHeight / 2;
    const box: NodeBox = {
      nodeId: m.nodeId,
      x,
      y,
      width: m.nodeWidth,
      height: m.nodeHeight,
      depth: m.depth,
      direction,
      metrics: m.metrics,
      isCollapsed: m.isCollapsed,
      hiddenDescendantCount: m.hiddenCount,
    };
    nodeBoxes.set(m.nodeId, box);

    if (parentBox) {
      edges.push({
        id: `${parentBox.nodeId}->${box.nodeId}`,
        parentId: parentBox.nodeId,
        childId: box.nodeId,
        fromX: direction === 1 ? parentBox.x + parentBox.width : parentBox.x,
        fromY: parentBox.y + parentBox.height / 2,
        toX: direction === 1 ? box.x : box.x + box.width,
        toY: box.y + box.height / 2,
        direction,
        depth: m.depth,
      });
    }

    const grp = groupCache.get(m.nodeId);
    if (!grp || m.children.length === 0) {
      return { minX: x, minY: y, maxX: x + m.nodeWidth, maxY: y + m.nodeHeight };
    }
    return placeGroup(box, grp, direction, centerY);
  };

  // Root placement (supports logic_right and mindmap_balanced)
  const rootMetrics = textCache.getMetrics(root, 0);
  const rootBox: NodeBox = {
    nodeId: root.id,
    x: -rootMetrics.boxWidth / 2,
    y: -rootMetrics.boxHeight / 2,
    width: rootMetrics.boxWidth,
    height: rootMetrics.boxHeight,
    depth: 0,
    direction: 1,
    metrics: rootMetrics,
    isCollapsed: false,
    hiddenDescendantCount: 0,
  };
  nodeBoxes.set(root.id, rootBox);

  let totalBounds: PlacedBounds = {
    minX: rootBox.x,
    minY: rootBox.y,
    maxX: rootBox.x + rootBox.width,
    maxY: rootBox.y + rootBox.height,
  };

  const rootChildren = indices.childrenByParent.get(root.id) ?? [];
  if (doc.map.layout_type === 'mindmap_balanced') {
    const rightKids = rootChildren.filter((c) => c.side !== 'left');
    const leftKids = rootChildren.filter((c) => c.side === 'left');
    if (rightKids.length > 0) {
      const rg = measureChildGroup(root.id, rightKids, 1);
      totalBounds = mergeBounds(totalBounds, placeGroup(rootBox, rg, 1, 0));
    }
    if (leftKids.length > 0) {
      const lg = measureChildGroup(root.id, leftKids, 1);
      totalBounds = mergeBounds(totalBounds, placeGroup(rootBox, lg, -1, 0));
    }
  } else if (rootChildren.length > 0) {
    const grp = measureChildGroup(root.id, rootChildren, 1);
    totalBounds = mergeBounds(totalBounds, placeGroup(rootBox, grp, 1, 0));
  }

  return { nodeBoxes, edges, boundaries, summaryBrackets, bounds: totalBounds };
}
