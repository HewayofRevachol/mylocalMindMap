import {
  createPlainContent,
  generateId,
  parseRichContent,
  type DocState,
  type MasteryLevel,
  type NodeEntity,
  type NodeSide,
  type RelationshipEntity,
  type TextRun,
} from './schema';
import type { MindMapStore } from './store';

const ORDER_STEP = 1024;

export function getSortedChildren(doc: DocState, parentId: string): NodeEntity[] {
  const list: NodeEntity[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.deleted_at === null && n.parent_id === parentId) {
      list.push(n);
    }
  }
  list.sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
  return list;
}

export function isDescendant(doc: DocState, ancestorId: string, candidateId: string): boolean {
  let cur: string | null = candidateId;
  let guard = 0;
  while (cur && guard < 10000) {
    if (cur === ancestorId) return true;
    const node: NodeEntity | undefined = doc.nodes[cur];
    if (!node) break;
    cur = node.parent_id;
    guard++;
  }
  return false;
}

export function getAncestorIds(doc: DocState, nodeId: string): string[] {
  const out: string[] = [];
  let cur = doc.nodes[nodeId]?.parent_id ?? null;
  let guard = 0;
  while (cur && guard < 10000) {
    out.push(cur);
    const parentNode = doc.nodes[cur];
    if (!parentNode) break;
    if (parentNode.node_role === 'summary_root') {
      // Also climb through summary's parent so temp-expand reveals summary branch!
      for (const s of Object.values(doc.summaries)) {
        if (s.deleted_at === null && s.summary_root_id === parentNode.id) {
          cur = s.parent_id;
          break;
        }
      }
      if (cur === parentNode.id) break;
    } else {
      cur = parentNode.parent_id;
    }
    guard++;
  }
  return out;
}

export function reduceToTopAncestors(doc: DocState, nodeIds: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const id of nodeIds) {
    if (doc.nodes[id] && doc.nodes[id].deleted_at === null) set.add(id);
  }
  const result: string[] = [];
  for (const id of set) {
    let covered = false;
    let cur = doc.nodes[id]?.parent_id ?? null;
    while (cur) {
      if (set.has(cur)) {
        covered = true;
        break;
      }
      cur = doc.nodes[cur]?.parent_id ?? null;
    }
    if (!covered) result.push(id);
  }
  return result;
}

function chooseBalancedSide(doc: DocState): 'left' | 'right' {
  const rootChildren = getSortedChildren(doc, doc.map.root_id);
  let leftCount = 0;
  let rightCount = 0;
  for (const c of rootChildren) {
    if (c.side === 'left') leftCount++;
    else rightCount++;
  }
  return rightCount <= leftCount ? 'right' : 'left';
}

export function isStructuralRoot(doc: DocState, nodeId: string): boolean {
  const n = doc.nodes[nodeId];
  return !n || n.id === doc.map.root_id || n.node_role === 'summary_root';
}

/** Reconcile boundaries & summaries for a parent after node deletions or reparents. */
export function reconcileRangesForParent(draft: DocState, parentId: string, now: number): void {
  const children = getSortedChildren(draft, parentId);
  const indexMap = new Map<string, number>();
  children.forEach((c, i) => indexMap.set(c.id, i));

  // Maintain boundaries
  for (const b of Object.values(draft.boundaries)) {
    if (b.deleted_at !== null || b.parent_id !== parentId) continue;
    const sIdx = indexMap.get(b.start_node_id);
    const eIdx = indexMap.get(b.end_node_id);
    if (sIdx === undefined || eIdx === undefined) {
      b.deleted_at = now;
    } else if (sIdx > eIdx) {
      const tmp = b.start_node_id;
      b.start_node_id = b.end_node_id;
      b.end_node_id = tmp;
    }
  }

  // Maintain summaries (if endpoints gone, soft-delete summary AND its summary_root subtree)
  for (const s of Object.values(draft.summaries)) {
    if (s.deleted_at !== null || s.parent_id !== parentId) continue;
    const sIdx = indexMap.get(s.start_node_id);
    const eIdx = indexMap.get(s.end_node_id);
    if (sIdx === undefined || eIdx === undefined) {
      s.deleted_at = now;
      softDeleteSubtreeInDraft(draft, s.summary_root_id, now);
    } else if (sIdx > eIdx) {
      const tmp = s.start_node_id;
      s.start_node_id = s.end_node_id;
      s.end_node_id = tmp;
    }
  }
}

/** Shrink or delete ranges when a specific set of child IDs are removed from parentId. */
export function shrinkRangesRemovingNodes(
  draft: DocState,
  parentId: string,
  removingIds: Set<string>,
  now: number,
): void {
  const before = getSortedChildren(draft, parentId);
  const idxMap = new Map<string, number>();
  before.forEach((c, i) => idxMap.set(c.id, i));

  const shrinkRange = (startId: string, endId: string): [string, string] | null => {
    const s = idxMap.get(startId);
    const e = idxMap.get(endId);
    if (s === undefined || e === undefined) return null;
    const lo = Math.min(s, e);
    const hi = Math.max(s, e);
    const remaining = before.slice(lo, hi + 1).filter((c) => !removingIds.has(c.id));
    if (remaining.length === 0) return null;
    return [remaining[0].id, remaining[remaining.length - 1].id];
  };

  for (const b of Object.values(draft.boundaries)) {
    if (b.deleted_at !== null || b.parent_id !== parentId) continue;
    const res = shrinkRange(b.start_node_id, b.end_node_id);
    if (!res) b.deleted_at = now;
    else {
      b.start_node_id = res[0];
      b.end_node_id = res[1];
    }
  }
  for (const s of Object.values(draft.summaries)) {
    if (s.deleted_at !== null || s.parent_id !== parentId) continue;
    const res = shrinkRange(s.start_node_id, s.end_node_id);
    if (!res) {
      s.deleted_at = now;
      softDeleteSubtreeInDraft(draft, s.summary_root_id, now);
    } else {
      s.start_node_id = res[0];
      s.end_node_id = res[1];
    }
  }
}

export function softDeleteSubtreeInDraft(draft: DocState, rootId: string, now: number): Set<string> {
  const deleted = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const n = draft.nodes[id];
    if (!n || n.deleted_at !== null) continue;
    n.deleted_at = now;
    n.updated_at = now;
    deleted.add(id);

    // Collect normal children
    for (const child of Object.values(draft.nodes)) {
      if (child.deleted_at === null && child.parent_id === id) {
        queue.push(child.id);
      }
    }
    // Collect summaries owned by this parent node (and cascade summary_root)
    for (const s of Object.values(draft.summaries)) {
      if (s.deleted_at === null && s.parent_id === id) {
        s.deleted_at = now;
        queue.push(s.summary_root_id);
      }
    }
    // Collect boundaries owned by this parent node
    for (const b of Object.values(draft.boundaries)) {
      if (b.deleted_at === null && b.parent_id === id) {
        b.deleted_at = now;
      }
    }
  }
  // Soft-delete dangling relationships and node_links
  for (const rel of Object.values(draft.relationships)) {
    if (rel.deleted_at === null && (deleted.has(rel.source_node_id) || deleted.has(rel.target_node_id))) {
      rel.deleted_at = now;
    }
  }
  for (const lk of Object.values(draft.node_links)) {
    if (lk.deleted_at === null && (deleted.has(lk.source_node_id) || deleted.has(lk.target_node_id))) {
      lk.deleted_at = now;
    }
  }
  return deleted;
}

export function addChildNode(store: MindMapStore, parentId: string): string | null {
  const parent = store.doc.nodes[parentId];
  if (!parent || parent.deleted_at !== null) return null;
  const newId = generateId();
  const now = Date.now();

  store.commitDoc((draft) => {
    const children = getSortedChildren(draft, parentId);
    const lastOrder = children.length > 0 ? children[children.length - 1].sort_order : 0;
    let side: NodeSide = null;
    if (parentId === draft.map.root_id) {
      side = chooseBalancedSide(draft);
    }
    // Auto-expand parent if collapsed so user sees new child
    const p = draft.nodes[parentId];
    if (p && p.collapsed === 1) {
      p.collapsed = 0;
      p.updated_at = now;
    }
    draft.nodes[newId] = {
      id: newId,
      map_id: draft.map.id,
      parent_id: parentId,
      node_role: 'normal',
      side,
      sort_order: lastOrder + ORDER_STEP,
      content_json: createPlainContent('分支主题'),
      collapsed: 0,
      is_recall: 0,
      mastery: 0,
      style_json: '{}',
      updated_at: now,
      deleted_at: null,
    };
  });

  store.updateSession((s) => {
    s.selectedNodeIds = new Set([newId]);
    s.primaryNodeId = newId;
    s.selectedBoundaryId = null;
    s.selectedRelationshipId = null;
  });
  return newId;
}

export function normalizeSiblingOrders(draft: DocState, parentId: string, now: number): void {
  const children = getSortedChildren(draft, parentId);
  children.forEach((c, idx) => {
    const target = (idx + 1) * ORDER_STEP;
    if (c.sort_order !== target) {
      c.sort_order = target;
      c.updated_at = now;
    }
  });
}

export function addSiblingNode(
  store: MindMapStore,
  nodeId: string,
  direction: 'after' | 'before',
): string | null {
  if (isStructuralRoot(store.doc, nodeId)) return null;
  const target = store.doc.nodes[nodeId];
  if (!target || !target.parent_id) return null;
  const parentId = target.parent_id;
  const newId = generateId();
  const now = Date.now();

  store.commitDoc((draft) => {
    const siblings = getSortedChildren(draft, parentId);
    const idx = siblings.findIndex((c) => c.id === nodeId);
    if (idx === -1) return;

    let newOrder: number;
    if (direction === 'after') {
      const next = siblings[idx + 1];
      if (!next) newOrder = siblings[idx].sort_order + ORDER_STEP;
      else if (next.sort_order - siblings[idx].sort_order < 0.001) {
        normalizeSiblingOrders(draft, parentId, now);
        newOrder = (idx + 1) * ORDER_STEP + ORDER_STEP / 2;
      } else {
        newOrder = (siblings[idx].sort_order + next.sort_order) / 2;
      }
    } else {
      const prev = siblings[idx - 1];
      if (!prev) newOrder = siblings[idx].sort_order - ORDER_STEP;
      else if (siblings[idx].sort_order - prev.sort_order < 0.001) {
        normalizeSiblingOrders(draft, parentId, now);
        newOrder = idx * ORDER_STEP + ORDER_STEP / 2;
      } else {
        newOrder = (prev.sort_order + siblings[idx].sort_order) / 2;
      }
    }

    draft.nodes[newId] = {
      id: newId,
      map_id: draft.map.id,
      parent_id: parentId,
      node_role: 'normal',
      side: parentId === draft.map.root_id ? target.side ?? 'right' : null,
      sort_order: newOrder,
      content_json: createPlainContent('分支主题'),
      collapsed: 0,
      is_recall: 0,
      mastery: 0,
      style_json: '{}',
      updated_at: now,
      deleted_at: null,
    };
  });

  store.updateSession((s) => {
    s.selectedNodeIds = new Set([newId]);
    s.primaryNodeId = newId;
    s.selectedBoundaryId = null;
    s.selectedRelationshipId = null;
  });
  return newId;
}

export function insertParentNode(store: MindMapStore, nodeIds: Iterable<string>): string | null {
  const ids = reduceToTopAncestors(store.doc, nodeIds).filter((id) => !isStructuralRoot(store.doc, id));
  if (ids.length === 0) return null;

  const first = store.doc.nodes[ids[0]];
  if (!first || !first.parent_id) return null;
  const parentId = first.parent_id;
  // Require all selected nodes to share the same parent
  const sameParentIds = ids.filter((id) => store.doc.nodes[id]?.parent_id === parentId);
  if (sameParentIds.length === 0) return null;

  const newParentId = generateId();
  const now = Date.now();
  const movingSet = new Set(sameParentIds);

  store.commitDoc((draft) => {
    const siblings = getSortedChildren(draft, parentId);
    const movingNodes = siblings.filter((c) => movingSet.has(c.id));
    if (movingNodes.length === 0) return;

    const firstMoving = movingNodes[0];
    // Reconcile ranges on old parent: if a boundary/summary strictly covers these nodes, replace endpoints with newParentId; else shrink
    const idxMap = new Map<string, number>();
    siblings.forEach((c, i) => idxMap.set(c.id, i));

    draft.nodes[newParentId] = {
      id: newParentId,
      map_id: draft.map.id,
      parent_id: parentId,
      node_role: 'normal',
      side: parentId === draft.map.root_id ? firstMoving.side ?? 'right' : null,
      sort_order: firstMoving.sort_order,
      content_json: createPlainContent('父主题'),
      collapsed: 0,
      is_recall: 0,
      mastery: 0,
      style_json: '{}',
      updated_at: now,
      deleted_at: null,
    };

    const updateRange = (startId: string, endId: string): [string, string] | null => {
      const s = idxMap.get(startId);
      const e = idxMap.get(endId);
      if (s === undefined || e === undefined) return null;
      const lo = Math.min(s, e);
      const hi = Math.max(s, e);
      const rangeItems = siblings.slice(lo, hi + 1);
      const allMoved = rangeItems.every((c) => movingSet.has(c.id));
      if (allMoved) return [newParentId, newParentId];
      const remaining = rangeItems.filter((c) => !movingSet.has(c.id));
      if (remaining.length === 0) return [newParentId, newParentId];
      const newStart = movingSet.has(rangeItems[0].id) ? newParentId : remaining[0].id;
      const newEnd = movingSet.has(rangeItems[rangeItems.length - 1].id)
        ? newParentId
        : remaining[remaining.length - 1].id;
      return [newStart, newEnd];
    };

    for (const b of Object.values(draft.boundaries)) {
      if (b.deleted_at !== null || b.parent_id !== parentId) continue;
      const res = updateRange(b.start_node_id, b.end_node_id);
      if (!res) b.deleted_at = now;
      else {
        b.start_node_id = res[0];
        b.end_node_id = res[1];
      }
    }
    for (const s of Object.values(draft.summaries)) {
      if (s.deleted_at !== null || s.parent_id !== parentId) continue;
      const res = updateRange(s.start_node_id, s.end_node_id);
      if (!res) {
        s.deleted_at = now;
        softDeleteSubtreeInDraft(draft, s.summary_root_id, now);
      } else {
        s.start_node_id = res[0];
        s.end_node_id = res[1];
      }
    }

    movingNodes.forEach((n, i) => {
      n.parent_id = newParentId;
      n.side = null;
      n.sort_order = (i + 1) * ORDER_STEP;
      n.updated_at = now;
    });
  });

  store.updateSession((s) => {
    s.selectedNodeIds = new Set([newParentId]);
    s.primaryNodeId = newParentId;
  });
  return newParentId;
}

export function reorderSibling(store: MindMapStore, nodeId: string, delta: -1 | 1): void {
  if (isStructuralRoot(store.doc, nodeId)) return;
  const node = store.doc.nodes[nodeId];
  if (!node || !node.parent_id) return;
  const parentId = node.parent_id;
  const now = Date.now();

  store.commitDoc((draft) => {
    let siblings = getSortedChildren(draft, parentId);
    if (parentId === draft.map.root_id && draft.map.layout_type === 'mindmap_balanced') {
      const targetSide = node.side ?? 'right';
      siblings = siblings.filter((c) => (c.side ?? 'right') === targetSide);
    }
    const idx = siblings.findIndex((c) => c.id === nodeId);
    const swapIdx = idx + delta;
    if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) return;

    const a = siblings[idx];
    const b = siblings[swapIdx];
    const tmp = a.sort_order;
    a.sort_order = b.sort_order;
    b.sort_order = tmp;
    if (a.sort_order === b.sort_order) {
      a.sort_order += delta > 0 ? 1 : -1;
    }
    a.updated_at = now;
    b.updated_at = now;
    reconcileRangesForParent(draft, parentId, now);
  });
}

export function deleteNodes(store: MindMapStore, nodeIds: Iterable<string>): void {
  const roots = reduceToTopAncestors(store.doc, nodeIds).filter((id) => id !== store.doc.map.root_id);
  if (roots.length === 0) return;

  // Determine fallback focus node before deletion
  const firstNode = store.doc.nodes[roots[0]];
  let nextFocusId: string | null = store.doc.map.root_id;
  if (firstNode?.parent_id) {
    const siblings = getSortedChildren(store.doc, firstNode.parent_id);
    const deletingSet = new Set(roots);
    const idx = siblings.findIndex((c) => c.id === firstNode.id);
    const remaining = siblings.filter((c) => !deletingSet.has(c.id));
    if (remaining.length > 0) {
      nextFocusId = remaining[Math.min(idx, remaining.length - 1)].id;
    } else {
      nextFocusId = firstNode.parent_id;
    }
  }

  const now = Date.now();
  store.commitDoc((draft) => {
    const byParent = new Map<string, Set<string>>();
    for (const id of roots) {
      const n = draft.nodes[id];
      if (!n || n.deleted_at !== null) continue;
      if (n.node_role === 'summary_root') {
        for (const s of Object.values(draft.summaries)) {
          if (s.deleted_at === null && s.summary_root_id === id) {
            s.deleted_at = now;
          }
        }
      } else if (n.parent_id) {
        let set = byParent.get(n.parent_id);
        if (!set) {
          set = new Set();
          byParent.set(n.parent_id, set);
        }
        set.add(id);
      }
    }
    for (const [pid, remSet] of byParent.entries()) {
      shrinkRangesRemovingNodes(draft, pid, remSet, now);
    }
    for (const id of roots) {
      softDeleteSubtreeInDraft(draft, id, now);
    }
  });

  store.updateSession((s) => {
    const validFocus =
      nextFocusId && store.doc.nodes[nextFocusId]?.deleted_at === null
        ? nextFocusId
        : store.doc.map.root_id;
    s.selectedNodeIds = new Set([validFocus]);
    s.primaryNodeId = validFocus;
    s.cutNodeIds.clear();
  });
}

export const DEFAULT_HIGHLIGHT_COLOR = '#fef08a';

function sameRunMarks(a: TextRun, b: TextRun): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike) &&
    Boolean(a.code) === Boolean(b.code) &&
    (a.highlight || '') === (b.highlight || '')
  );
}

function mergeAdjacentRuns(runs: TextRun[]): TextRun[] {
  const merged: TextRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameRunMarks(prev, r)) {
      prev.text += r.text;
    } else {
      merged.push(r);
    }
  }
  return merged;
}

function applyFormatToRichContent(contentJson: string, updater: (run: TextRun) => TextRun): string {
  const paras = parseRichContent(contentJson);
  const nextParas = paras.map((p) => ({
    runs: mergeAdjacentRuns(
      p.runs.map((r) => {
        if (!r.text) return r;
        return updater({ ...r });
      }),
    ),
  }));
  return JSON.stringify(nextParas);
}

export function getNodesFormatState(
  doc: DocState,
  nodeIds: Iterable<string>,
): { hasText: boolean; allBold: boolean; allHighlighted: boolean } {
  let hasText = false;
  let allBold = true;
  let allHighlighted = true;
  for (const id of nodeIds) {
    const node = doc.nodes[id];
    if (!node || node.deleted_at !== null) continue;
    const paras = parseRichContent(node.content_json);
    for (const p of paras) {
      for (const r of p.runs) {
        if (!r.text) continue;
        hasText = true;
        if (!r.bold) allBold = false;
        if (!r.highlight) allHighlighted = false;
      }
    }
  }
  return {
    hasText,
    allBold: hasText && allBold,
    allHighlighted: hasText && allHighlighted,
  };
}

export function toggleNodesBold(store: MindMapStore, nodeIds: Iterable<string>): void {
  const ids = Array.from(nodeIds).filter(
    (id) => store.doc.nodes[id] && store.doc.nodes[id].deleted_at === null,
  );
  if (ids.length === 0) return;
  const { hasText, allBold } = getNodesFormatState(store.doc, ids);
  if (!hasText) return;
  const nextBold = !allBold;
  const now = Date.now();

  store.commitDoc((draft) => {
    for (const id of ids) {
      const n = draft.nodes[id];
      if (!n || n.deleted_at !== null) continue;
      const nextJson = applyFormatToRichContent(n.content_json, (run) => {
        if (nextBold) run.bold = true;
        else delete run.bold;
        return run;
      });
      if (nextJson !== n.content_json) {
        n.content_json = nextJson;
        n.updated_at = now;
      }
    }
  });
}

export function toggleNodesHighlight(
  store: MindMapStore,
  nodeIds: Iterable<string>,
  color = DEFAULT_HIGHLIGHT_COLOR,
): void {
  const ids = Array.from(nodeIds).filter(
    (id) => store.doc.nodes[id] && store.doc.nodes[id].deleted_at === null,
  );
  if (ids.length === 0) return;
  const { hasText, allHighlighted } = getNodesFormatState(store.doc, ids);
  if (!hasText) return;
  const nextHighlight = !allHighlighted;
  const now = Date.now();

  store.commitDoc((draft) => {
    for (const id of ids) {
      const n = draft.nodes[id];
      if (!n || n.deleted_at !== null) continue;
      const nextJson = applyFormatToRichContent(n.content_json, (run) => {
        if (nextHighlight) run.highlight = color;
        else delete run.highlight;
        return run;
      });
      if (nextJson !== n.content_json) {
        n.content_json = nextJson;
        n.updated_at = now;
      }
    }
  });
}

export function updateNodeContent(store: MindMapStore, nodeId: string, contentJson: string): void {
  const existing = store.doc.nodes[nodeId];
  if (!existing || existing.deleted_at !== null) return;
  if (existing.content_json === contentJson) return;
  const now = Date.now();
  store.commitDoc((draft) => {
    const n = draft.nodes[nodeId];
    if (!n) return;
    n.content_json = contentJson;
    n.updated_at = now;
  });
}

/** Persistent collapse toggle (does NOT enter Undo/Redo stack). */
export function toggleCollapse(store: MindMapStore, nodeId: string): void {
  const node = store.doc.nodes[nodeId];
  if (!node || node.deleted_at !== null || node.id === store.doc.map.root_id) return;
  const children = store.indices.childrenByParent.get(nodeId) ?? [];
  if (children.length === 0) return;

  const isEffectivelyCollapsed = node.collapsed === 1 && !store.session.tempExpandedIds.has(nodeId);
  const nextCollapsed = isEffectivelyCollapsed ? 0 : 1;
  const now = Date.now();

  store.updateSession((s) => {
    s.tempExpandedIds.delete(nodeId);
  });
  store.commitNonUndo((draft) => {
    const n = draft.nodes[nodeId];
    if (!n) return;
    n.collapsed = nextCollapsed;
    n.updated_at = now;
  });
}

export function collapseToDepth(store: MindMapStore, maxExpandedDepth: number): void {
  const now = Date.now();
  const depthMap = new Map<string, number>();
  const queue: Array<[string, number]> = [[store.doc.map.root_id, 0]];
  while (queue.length > 0) {
    const [id, d] = queue.shift()!;
    depthMap.set(id, d);
    for (const ch of store.indices.childrenByParent.get(id) ?? []) {
      queue.push([ch.id, d + 1]);
    }
  }

  store.updateSession((s) => {
    s.tempExpandedIds.clear();
  });
  store.commitNonUndo((draft) => {
    for (const [id, d] of depthMap.entries()) {
      if (id === draft.map.root_id) continue;
      const n = draft.nodes[id];
      if (!n || n.deleted_at !== null) continue;
      const hasChildren = (store.indices.childrenByParent.get(id)?.length ?? 0) > 0;
      if (!hasChildren) continue;
      const want = d >= maxExpandedDepth ? 1 : 0;
      if (n.collapsed !== want) {
        n.collapsed = want;
        n.updated_at = now;
      }
    }
  });
}

export function toggleRecall(store: MindMapStore, nodeIds: Iterable<string>): void {
  const ids = Array.from(nodeIds).filter(
    (id) => store.doc.nodes[id] && store.doc.nodes[id].deleted_at === null,
  );
  if (ids.length === 0) return;
  const allOn = ids.every((id) => store.doc.nodes[id].is_recall === 1);
  const nextVal = allOn ? 0 : 1;
  const now = Date.now();

  store.commitDoc((draft) => {
    for (const id of ids) {
      const n = draft.nodes[id];
      if (!n) continue;
      n.is_recall = nextVal;
      n.updated_at = now;
    }
  });
}

export function setMastery(store: MindMapStore, nodeIds: Iterable<string>, level: MasteryLevel): void {
  const ids = Array.from(nodeIds).filter(
    (id) => store.doc.nodes[id] && store.doc.nodes[id].deleted_at === null,
  );
  if (ids.length === 0) return;
  const now = Date.now();
  store.commitDoc((draft) => {
    for (const id of ids) {
      const n = draft.nodes[id];
      if (!n) continue;
      n.mastery = level;
      n.updated_at = now;
    }
  });
}

function validateRangeOnParent(
  doc: DocState,
  nodeIds: Iterable<string>,
  existingRanges: Array<{ start_node_id: string; end_node_id: string }>,
): { parentId: string; startId: string; endId: string } | { error: string } {
  const ids = reduceToTopAncestors(doc, nodeIds).filter((id) => !isStructuralRoot(doc, id));
  if (ids.length === 0) return { error: '请选择至少一个非根节点' };

  const parentId = doc.nodes[ids[0]]?.parent_id;
  if (!parentId || !ids.every((id) => doc.nodes[id]?.parent_id === parentId)) {
    return { error: '所选节点必须属于同一父节点' };
  }

  const siblings = getSortedChildren(doc, parentId);
  const idxMap = new Map<string, number>();
  siblings.forEach((c, i) => idxMap.set(c.id, i));

  const indices = ids.map((id) => idxMap.get(id)!).sort((a, b) => a - b);
  const lo = indices[0];
  const hi = indices[indices.length - 1];

  // In balanced mode on root, forbid spanning across left and right sides
  if (parentId === doc.map.root_id && doc.map.layout_type === 'mindmap_balanced') {
    const firstSide = siblings[lo].side ?? 'right';
    for (let i = lo; i <= hi; i++) {
      if ((siblings[i].side ?? 'right') !== firstSide) {
        return { error: '左右均衡模式下外框/概要不可横跨左右两侧' };
      }
    }
  }

  // Disallow partial overlap (only disjoint or fully nested)
  for (const r of existingRanges) {
    const rs = idxMap.get(r.start_node_id);
    const re = idxMap.get(r.end_node_id);
    if (rs === undefined || re === undefined) continue;
    const rlo = Math.min(rs, re);
    const rhi = Math.max(rs, re);
    const disjoint = hi < rlo || lo > rhi;
    const nestedInside = lo >= rlo && hi <= rhi;
    const wrapsExisting = lo <= rlo && hi >= rhi;
    if (!disjoint && !nestedInside && !wrapsExisting) {
      return { error: '同一父节点下不允许外框/概要区间部分重叠' };
    }
    if (lo === rlo && hi === rhi) {
      return { error: '该节点区间已存在相同范围的标注' };
    }
  }

  return { parentId, startId: siblings[lo].id, endId: siblings[hi].id };
}

export function addBoundary(store: MindMapStore, nodeIds: Iterable<string>, label = '外框'): string | null {
  const ids = reduceToTopAncestors(store.doc, nodeIds);
  const parentId = ids[0] ? store.doc.nodes[ids[0]]?.parent_id : null;
  const existing = parentId ? store.indices.boundariesByParent.get(parentId) ?? [] : [];
  const res = validateRangeOnParent(store.doc, ids, existing);
  if ('error' in res) return null;

  const id = generateId();
  store.commitDoc((draft) => {
    draft.boundaries[id] = {
      id,
      map_id: draft.map.id,
      parent_id: res.parentId,
      start_node_id: res.startId,
      end_node_id: res.endId,
      label,
      style_json: '{}',
      deleted_at: null,
    };
  });
  store.updateSession((s) => {
    s.selectedBoundaryId = id;
  });
  return id;
}

export function updateBoundaryLabel(store: MindMapStore, boundaryId: string, label: string): void {
  store.commitDoc((draft) => {
    const b = draft.boundaries[boundaryId];
    if (b && b.deleted_at === null) b.label = label;
  });
}

export function deleteBoundary(store: MindMapStore, boundaryId: string): void {
  const now = Date.now();
  store.commitDoc((draft) => {
    const b = draft.boundaries[boundaryId];
    if (b && b.deleted_at === null) b.deleted_at = now;
  });
  store.updateSession((s) => {
    if (s.selectedBoundaryId === boundaryId) s.selectedBoundaryId = null;
  });
}

export function addSummary(store: MindMapStore, nodeIds: Iterable<string>): string | null {
  const ids = reduceToTopAncestors(store.doc, nodeIds);
  const parentId = ids[0] ? store.doc.nodes[ids[0]]?.parent_id : null;
  const existing = parentId ? store.indices.summariesByParent.get(parentId) ?? [] : [];
  const res = validateRangeOnParent(store.doc, ids, existing);
  if ('error' in res) return null;

  const summaryId = generateId();
  const summaryRootId = generateId();
  const now = Date.now();

  store.commitDoc((draft) => {
    draft.nodes[summaryRootId] = {
      id: summaryRootId,
      map_id: draft.map.id,
      parent_id: null,
      node_role: 'summary_root',
      side: null,
      sort_order: 0,
      content_json: createPlainContent('概要'),
      collapsed: 0,
      is_recall: 0,
      mastery: 0,
      style_json: '{}',
      updated_at: now,
      deleted_at: null,
    };
    draft.summaries[summaryId] = {
      id: summaryId,
      map_id: draft.map.id,
      parent_id: res.parentId,
      start_node_id: res.startId,
      end_node_id: res.endId,
      summary_root_id: summaryRootId,
      style_json: '{}',
      deleted_at: null,
    };
  });

  store.updateSession((s) => {
    s.selectedNodeIds = new Set([summaryRootId]);
    s.primaryNodeId = summaryRootId;
  });
  return summaryRootId;
}

export function deleteSummary(store: MindMapStore, summaryId: string): void {
  const now = Date.now();
  store.commitDoc((draft) => {
    const s = draft.summaries[summaryId];
    if (!s || s.deleted_at !== null) return;
    s.deleted_at = now;
    softDeleteSubtreeInDraft(draft, s.summary_root_id, now);
  });
}

export function addRelationship(
  store: MindMapStore,
  sourceNodeId: string,
  targetNodeId: string,
  label = '联系',
): string | null {
  if (sourceNodeId === targetNodeId) return null;
  const s = store.doc.nodes[sourceNodeId];
  const t = store.doc.nodes[targetNodeId];
  if (!s || !t || s.deleted_at !== null || t.deleted_at !== null) return null;

  const id = generateId();
  store.commitDoc((draft) => {
    draft.relationships[id] = {
      id,
      map_id: draft.map.id,
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      label,
      ctrl_json: '{}',
      style_json: '{}',
      deleted_at: null,
    };
  });
  store.updateSession((sess) => {
    sess.selectedRelationshipId = id;
    sess.creatingRelationshipFrom = null;
  });
  return id;
}

export function updateRelationship(
  store: MindMapStore,
  relId: string,
  patch: Partial<Pick<RelationshipEntity, 'label' | 'ctrl_json'>>,
): void {
  store.commitDoc((draft) => {
    const rel = draft.relationships[relId];
    if (!rel || rel.deleted_at !== null) return;
    if (patch.label !== undefined) rel.label = patch.label;
    if (patch.ctrl_json !== undefined) rel.ctrl_json = patch.ctrl_json;
  });
}

export function deleteRelationship(store: MindMapStore, relId: string): void {
  const now = Date.now();
  store.commitDoc((draft) => {
    const rel = draft.relationships[relId];
    if (rel && rel.deleted_at === null) rel.deleted_at = now;
  });
  store.updateSession((s) => {
    if (s.selectedRelationshipId === relId) s.selectedRelationshipId = null;
  });
}

export function addNodeLink(
  store: MindMapStore,
  sourceNodeId: string,
  targetNodeId: string,
  label = '',
): string | null {
  if (sourceNodeId === targetNodeId) return null;
  const src = store.doc.nodes[sourceNodeId];
  const dst = store.doc.nodes[targetNodeId];
  if (!src || !dst || src.deleted_at !== null || dst.deleted_at !== null) return null;

  // Enforce active pair uniqueness
  const existing = store.indices.outgoingLinks.get(sourceNodeId) ?? [];
  if (existing.some((l) => l.target_node_id === targetNodeId)) return null;

  const id = generateId();
  const now = Date.now();
  store.commitDoc((draft) => {
    draft.node_links[id] = {
      id,
      map_id: draft.map.id,
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      label,
      created_at: now,
      deleted_at: null,
    };
  });
  return id;
}

export function deleteNodeLink(store: MindMapStore, linkId: string): void {
  const now = Date.now();
  store.commitDoc((draft) => {
    const lk = draft.node_links[linkId];
    if (lk && lk.deleted_at === null) lk.deleted_at = now;
  });
}

function collectSubtreeNodes(doc: DocState, rootIds: string[]): NodeEntity[] {
  const result: NodeEntity[] = [];
  const visited = new Set<string>();
  const walk = (id: string) => {
    if (visited.has(id)) return;
    const n = doc.nodes[id];
    if (!n || n.deleted_at !== null) return;
    visited.add(id);
    result.push({ ...n });
    for (const ch of getSortedChildren(doc, id)) {
      walk(ch.id);
    }
  };
  for (const r of rootIds) walk(r);
  return result;
}

export function copySelection(store: MindMapStore): void {
  const roots = reduceToTopAncestors(store.doc, store.session.selectedNodeIds).filter(
    (id) => !isStructuralRoot(store.doc, id),
  );
  if (roots.length === 0) return;

  const snapshotNodes = collectSubtreeNodes(store.doc, roots);
  const nodeSet = new Set(snapshotNodes.map((n) => n.id));
  const snapshotRelationships = Object.values(store.doc.relationships)
    .filter((r) => r.deleted_at === null && nodeSet.has(r.source_node_id) && nodeSet.has(r.target_node_id))
    .map((r) => ({ ...r }));
  const snapshotNodeLinks = Object.values(store.doc.node_links)
    .filter((l) => l.deleted_at === null && nodeSet.has(l.source_node_id))
    .map((l) => ({ ...l }));

  store.updateSession((s) => {
    s.cutNodeIds.clear();
    s.clipboard = {
      mode: 'clone',
      rootIds: roots,
      snapshotNodes,
      snapshotRelationships,
      snapshotNodeLinks,
    };
  });
}

export function cutSelection(store: MindMapStore): void {
  const roots = reduceToTopAncestors(store.doc, store.session.selectedNodeIds).filter(
    (id) => !isStructuralRoot(store.doc, id),
  );
  if (roots.length === 0) return;
  store.updateSession((s) => {
    s.cutNodeIds = new Set(roots);
    s.clipboard = { mode: 'move', rootIds: roots };
  });
}

export function pasteClipboard(store: MindMapStore, targetParentId: string): boolean {
  const clip = store.session.clipboard;
  if (!clip || clip.rootIds.length === 0) return false;
  const targetParent = store.doc.nodes[targetParentId];
  if (!targetParent || targetParent.deleted_at !== null) return false;
  const now = Date.now();

  if (clip.mode === 'move') {
    const validRoots = clip.rootIds.filter(
      (id) =>
        store.doc.nodes[id]?.deleted_at === null &&
        !isStructuralRoot(store.doc, id) &&
        id !== targetParentId &&
        !isDescendant(store.doc, id, targetParentId),
    );
    if (validRoots.length === 0) return false;

    store.commitDoc((draft) => {
      const leavingByParent = new Map<string, Set<string>>();
      for (const id of validRoots) {
        const n = draft.nodes[id];
        if (!n || !n.parent_id || n.parent_id === targetParentId) continue;
        let set = leavingByParent.get(n.parent_id);
        if (!set) {
          set = new Set();
          leavingByParent.set(n.parent_id, set);
        }
        set.add(id);
      }
      for (const [oldPid, set] of leavingByParent.entries()) {
        shrinkRangesRemovingNodes(draft, oldPid, set, now);
      }

      const existing = getSortedChildren(draft, targetParentId);
      let nextOrder = existing.length > 0 ? existing[existing.length - 1].sort_order + ORDER_STEP : ORDER_STEP;
      const side: NodeSide = targetParentId === draft.map.root_id ? chooseBalancedSide(draft) : null;
      const tp = draft.nodes[targetParentId];
      if (tp && tp.collapsed === 1) tp.collapsed = 0;

      for (const id of validRoots) {
        const n = draft.nodes[id];
        if (!n) continue;
        n.parent_id = targetParentId;
        n.side = side;
        n.sort_order = nextOrder;
        n.updated_at = now;
        nextOrder += ORDER_STEP;
      }
    });

    store.updateSession((s) => {
      s.cutNodeIds.clear();
      s.clipboard = null;
      s.selectedNodeIds = new Set(validRoots);
      s.primaryNodeId = validRoots[0];
    });
    return true;
  }

  // Clone mode: generate new IDs, remap internal relationships & outgoing links, skip backlinks & FSRS
  const snapNodes = clip.snapshotNodes ?? [];
  if (snapNodes.length === 0) return false;
  const idMap = new Map<string, string>();
  for (const n of snapNodes) idMap.set(n.id, generateId());
  const rootSet = new Set(clip.rootIds);
  const newRootIds: string[] = [];

  store.commitDoc((draft) => {
    const existing = getSortedChildren(draft, targetParentId);
    let nextOrder = existing.length > 0 ? existing[existing.length - 1].sort_order + ORDER_STEP : ORDER_STEP;
    const tp = draft.nodes[targetParentId];
    if (tp && tp.collapsed === 1) tp.collapsed = 0;

    for (const orig of snapNodes) {
      const nid = idMap.get(orig.id)!;
      const isTop = rootSet.has(orig.id);
      const pid = isTop ? targetParentId : (orig.parent_id ? idMap.get(orig.parent_id) ?? targetParentId : targetParentId);
      const side: NodeSide = isTop && targetParentId === draft.map.root_id ? chooseBalancedSide(draft) : null;
      const sortOrder = isTop ? nextOrder : orig.sort_order;
      if (isTop) {
        nextOrder += ORDER_STEP;
        newRootIds.push(nid);
      }
      draft.nodes[nid] = {
        ...orig,
        id: nid,
        map_id: draft.map.id,
        parent_id: pid,
        node_role: 'normal',
        side,
        sort_order: sortOrder,
        updated_at: now,
        deleted_at: null,
      };
    }

    for (const r of clip.snapshotRelationships ?? []) {
      const s = idMap.get(r.source_node_id);
      const t = idMap.get(r.target_node_id);
      if (s && t) {
        const rid = generateId();
        draft.relationships[rid] = { ...r, id: rid, source_node_id: s, target_node_id: t, deleted_at: null };
      }
    }

    for (const l of clip.snapshotNodeLinks ?? []) {
      const s = idMap.get(l.source_node_id);
      const t = idMap.get(l.target_node_id) ?? l.target_node_id;
      if (s && t && s !== t && draft.nodes[t]?.deleted_at === null) {
        const lid = generateId();
        draft.node_links[lid] = {
          ...l,
          id: lid,
          source_node_id: s,
          target_node_id: t,
          created_at: now,
          deleted_at: null,
        };
      }
    }
  });

  if (newRootIds.length > 0) {
    store.updateSession((s) => {
      s.selectedNodeIds = new Set(newRootIds);
      s.primaryNodeId = newRootIds[0];
    });
  }
  return true;
}
