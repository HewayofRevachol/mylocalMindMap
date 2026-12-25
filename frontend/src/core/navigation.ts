import { getAncestorIds, getSortedChildren } from './commands';
import type { LayoutResult, NodeBox } from './layout';
import type { DocState, NodeEntity, SummaryEntity } from './schema';
import type { DerivedIndices } from './store';

export type NavDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

function boxCenterY(b: NodeBox): number {
  return b.y + b.height / 2;
}

function getVisibleSiblings(
  doc: DocState,
  layout: LayoutResult,
  parentId: string,
  sideFilter?: 'left' | 'right',
): NodeEntity[] {
  let siblings = getSortedChildren(doc, parentId);
  if (
    sideFilter &&
    doc.map.layout_type === 'mindmap_balanced' &&
    parentId === doc.map.root_id
  ) {
    siblings = siblings.filter((c) => (c.side ?? 'right') === sideFilter);
  }
  return siblings.filter((c) => layout.nodeBoxes.has(c.id));
}

function pickClosestByY(ids: string[], layout: LayoutResult, targetY: number): string | null {
  let bestId: string | null = null;
  let bestDist = Infinity;
  for (const id of ids) {
    const b = layout.nodeBoxes.get(id);
    if (!b) continue;
    const dist = Math.abs(boxCenterY(b) - targetY);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = id;
    }
  }
  return bestId;
}

function getSummaryIndexRange(
  siblings: NodeEntity[],
  summary: SummaryEntity,
): [number, number] | null {
  const s = siblings.findIndex((c) => c.id === summary.start_node_id);
  const e = siblings.findIndex((c) => c.id === summary.end_node_id);
  if (s === -1 || e === -1) return null;
  return [Math.min(s, e), Math.max(s, e)];
}

function findOutwardSummary(
  doc: DocState,
  indices: DerivedIndices,
  layout: LayoutResult,
  curId: string,
): string | null {
  let node: NodeEntity | undefined = doc.nodes[curId];
  const visited = new Set<string>();

  while (node && !visited.has(node.id)) {
    visited.add(node.id);
    if (node.parent_id) {
      const pid: string = node.parent_id;
      const siblings = getSortedChildren(doc, pid);
      const myIdx = siblings.findIndex((c) => c.id === node!.id);
      if (myIdx !== -1) {
        const covering = (indices.summariesByParent.get(pid) ?? [])
          .map((s) => ({ s, range: getSummaryIndexRange(siblings, s) }))
          .filter(
            (x): x is { s: SummaryEntity; range: [number, number] } =>
              x.range !== null && myIdx >= x.range[0] && myIdx <= x.range[1],
          )
          .sort((a, b) => a.range[1] - a.range[0] - (b.range[1] - b.range[0]));
        for (const item of covering) {
          if (item.s.summary_root_id !== curId && layout.nodeBoxes.has(item.s.summary_root_id)) {
            return item.s.summary_root_id;
          }
        }
      }
      node = doc.nodes[pid];
      continue;
    }
    if (node.node_role === 'summary_root') {
      const mySum = indices.summaryByRootId.get(node.id);
      if (!mySum) break;
      const pid = mySum.parent_id;
      const siblings = getSortedChildren(doc, pid);
      const myRange = getSummaryIndexRange(siblings, mySum);
      if (myRange) {
        const wider = (indices.summariesByParent.get(pid) ?? [])
          .filter((s) => s.id !== mySum.id)
          .map((s) => ({ s, range: getSummaryIndexRange(siblings, s) }))
          .filter(
            (x): x is { s: SummaryEntity; range: [number, number] } =>
              x.range !== null &&
              x.range[0] <= myRange[0] &&
              x.range[1] >= myRange[1] &&
              (x.range[0] < myRange[0] || x.range[1] > myRange[1]),
          )
          .sort((a, b) => a.range[1] - a.range[0] - (b.range[1] - b.range[0]));
        for (const item of wider) {
          if (layout.nodeBoxes.has(item.s.summary_root_id)) {
            return item.s.summary_root_id;
          }
        }
      }
      node = doc.nodes[pid];
      continue;
    }
    break;
  }
  return null;
}

function findInwardFromSummary(
  doc: DocState,
  indices: DerivedIndices,
  layout: LayoutResult,
  summaryRootId: string,
): string | null {
  const mySum = indices.summaryByRootId.get(summaryRootId);
  const curBox = layout.nodeBoxes.get(summaryRootId);
  if (!mySum || !curBox) return null;

  const siblings = getSortedChildren(doc, mySum.parent_id);
  const range = getSummaryIndexRange(siblings, mySum);
  if (!range) {
    return layout.nodeBoxes.has(mySum.parent_id) ? mySum.parent_id : null;
  }

  const visited = new Set<string>();
  const collectSubtree = (nid: string) => {
    if (visited.has(nid) || !layout.nodeBoxes.has(nid)) return;
    visited.add(nid);
    for (const ch of indices.childrenByParent.get(nid) ?? []) {
      collectSubtree(ch.id);
    }
    for (const sum of indices.summariesByParent.get(nid) ?? []) {
      if (sum.summary_root_id !== summaryRootId) collectSubtree(sum.summary_root_id);
    }
  };

  for (let i = range[0]; i <= range[1]; i++) {
    collectSubtree(siblings[i].id);
  }
  for (const s of indices.summariesByParent.get(mySum.parent_id) ?? []) {
    if (s.id === mySum.id) continue;
    const r = getSummaryIndexRange(siblings, s);
    if (r && r[0] >= range[0] && r[1] <= range[1]) {
      collectSubtree(s.summary_root_id);
    }
  }
  visited.delete(summaryRootId);

  const curInwardX = curBox.direction === 1 ? curBox.x : curBox.x + curBox.width;
  const curCy = boxCenterY(curBox);
  let bestId: string | null = null;
  let bestScore = Infinity;
  for (const id of visited) {
    const b = layout.nodeBoxes.get(id);
    if (!b) continue;
    const candOutwardX = curBox.direction === 1 ? b.x + b.width : b.x;
    const dx = curBox.direction === 1 ? curInwardX - candOutwardX : candOutwardX - curInwardX;
    if (dx < -4) continue;
    const dy = Math.abs(boxCenterY(b) - curCy);
    const score = Math.max(0, dx) + dy * 1.5;
    if (score < bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  if (bestId) return bestId;
  return layout.nodeBoxes.has(mySum.parent_id) ? mySum.parent_id : null;
}
function collectExcludedForVertical(
  doc: DocState,
  indices: DerivedIndices,
  curId: string,
): Set<string> {
  const excluded = new Set<string>([curId, doc.map.root_id, ...getAncestorIds(doc, curId)]);
  const addSubtree = (nid: string) => {
    if (excluded.has(nid)) return;
    excluded.add(nid);
    for (const ch of indices.childrenByParent.get(nid) ?? []) addSubtree(ch.id);
    for (const sum of indices.summariesByParent.get(nid) ?? []) addSubtree(sum.summary_root_id);
  };
  for (const ch of indices.childrenByParent.get(curId) ?? []) addSubtree(ch.id);
  for (const sum of indices.summariesByParent.get(curId) ?? []) addSubtree(sum.summary_root_id);

  // If on a summary_root (or its descendant), exclude its covered range so Up/Down moves past it
  for (const aid of [curId, ...getAncestorIds(doc, curId)]) {
    const sum = indices.summaryByRootId.get(aid);
    if (!sum) continue;
    const siblings = getSortedChildren(doc, sum.parent_id);
    const range = getSummaryIndexRange(siblings, sum);
    if (range) {
      for (let i = range[0]; i <= range[1]; i++) addSubtree(siblings[i].id);
    }
  }
  return excluded;
}

function findCrossBranchVertical(
  doc: DocState,
  layout: LayoutResult,
  curId: string,
  delta: -1 | 1,
): string | null {
  const curBox = layout.nodeBoxes.get(curId);
  let node: NodeEntity | undefined = doc.nodes[curId];
  if (!curBox || !node) return null;

  const targetDepth = curBox.depth;
  const isBalanced = doc.map.layout_type === 'mindmap_balanced';
  let guard = 0;

  while (node && node.parent_id && guard < 1000) {
    guard++;
    const pid: string = node.parent_id;
    const sideFilter =
      isBalanced && pid === doc.map.root_id ? ((node.side ?? 'right') as 'left' | 'right') : undefined;
    const siblings = getVisibleSiblings(doc, layout, pid, sideFilter);
    const idx = siblings.findIndex((c) => c.id === node!.id);
    const adj = idx !== -1 ? siblings[idx + delta] : undefined;
    if (adj) {
      let desc = adj;
      let descBox = layout.nodeBoxes.get(desc.id);
      while (descBox && descBox.depth < targetDepth) {
        const kids = getVisibleSiblings(doc, layout, desc.id);
        if (kids.length === 0) break;
        desc = delta === 1 ? kids[0] : kids[kids.length - 1];
        descBox = layout.nodeBoxes.get(desc.id);
      }
      return desc.id;
    }
    node = doc.nodes[pid];
  }
  return null;
}

function findSpatialVerticalFallback(
  doc: DocState,
  indices: DerivedIndices,
  layout: LayoutResult,
  curId: string,
  delta: -1 | 1,
): string | null {
  const curBox = layout.nodeBoxes.get(curId);
  if (!curBox) return null;
  const excluded = collectExcludedForVertical(doc, indices, curId);
  const curCy = boxCenterY(curBox);

  let bestId: string | null = null;
  let bestScore = Infinity;
  for (const [id, b] of layout.nodeBoxes.entries()) {
    if (excluded.has(id) || b.direction !== curBox.direction) continue;
    const candCy = boxCenterY(b);
    const dy = (candCy - curCy) * delta;
    if (dy <= 1) continue;
    const hGap = Math.max(0, b.x - (curBox.x + curBox.width), curBox.x - (b.x + b.width));
    const score = dy + hGap * 2.0;
    if (score < bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

export function findNextNavigationNode(
  doc: DocState,
  indices: DerivedIndices,
  layout: LayoutResult,
  curId: string,
  key: NavDirection,
  extendSelection = false,
): string | null {
  const curBox = layout.nodeBoxes.get(curId);
  const curNode = doc.nodes[curId];
  if (!curBox || !curNode) return null;

  const isBalanced = doc.map.layout_type === 'mindmap_balanced';

  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const delta: -1 | 1 = key === 'ArrowUp' ? -1 : 1;
    // Priority 1: Direct visible sibling under the same parent
    if (curNode.parent_id) {
      const sideFilter =
        isBalanced && curNode.parent_id === doc.map.root_id
          ? ((curNode.side ?? 'right') as 'left' | 'right')
          : undefined;
      const siblings = getVisibleSiblings(doc, layout, curNode.parent_id, sideFilter);
      const idx = siblings.findIndex((c) => c.id === curId);
      const target = idx !== -1 ? siblings[idx + delta] : undefined;
      if (target) return target.id;
    }
    if (extendSelection) return null;

    // Priority 2: Cross-branch navigation to adjacent branch's children / cousins
    const cousin = findCrossBranchVertical(doc, layout, curId, delta);
    if (cousin) return cousin;

    // Priority 3: Spatial vertical fallback (e.g. moving between summaries or across summary subtrees)
    if (curId !== doc.map.root_id) {
      return findSpatialVerticalFallback(doc, indices, layout, curId, delta);
    }
    return null;
  }

  const goRight = key === 'ArrowRight';
  const curCy = boxCenterY(curBox);

  if (curId === doc.map.root_id) {
    const sideFilter = isBalanced ? (goRight ? 'right' : 'left') : goRight ? undefined : 'left';
    if (!isBalanced && !goRight) return null;
    const kids = getVisibleSiblings(doc, layout, curId, sideFilter);
    return pickClosestByY(kids.map((k) => k.id), layout, curCy);
  }

  const movingOutward = (curBox.direction === 1 && goRight) || (curBox.direction === -1 && !goRight);
  if (movingOutward) {
    const kids = getVisibleSiblings(doc, layout, curId);
    if (kids.length > 0) {
      return pickClosestByY(kids.map((k) => k.id), layout, curCy);
    }
    return findOutwardSummary(doc, indices, layout, curId);
  }

  if (curNode.parent_id && layout.nodeBoxes.has(curNode.parent_id)) {
    return curNode.parent_id;
  }
  if (curNode.node_role === 'summary_root') {
    return findInwardFromSummary(doc, indices, layout, curId);
  }
  return null;
}
