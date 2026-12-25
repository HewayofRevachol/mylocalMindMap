import {
  getSortedChildren,
  isDescendant,
  isStructuralRoot,
  normalizeSiblingOrders,
  reconcileRangesForParent,
  reduceToTopAncestors,
  shrinkRangesRemovingNodes,
} from './commands';
import type { NodeSide } from './schema';
import type { DropPosition, MindMapStore } from './store';
import type { LayoutResult, NodeBox } from './layout';

const ORDER_STEP = 1024;

export interface DropHitResult {
  targetNodeId: string;
  position: DropPosition;
  targetSide: 'left' | 'right' | null;
}

export function canStartDrag(store: MindMapStore, nodeIds: Iterable<string>): string[] {
  const roots = reduceToTopAncestors(store.doc, nodeIds);
  return roots.filter((id) => !isStructuralRoot(store.doc, id));
}

export function computeDropTarget(
  store: MindMapStore,
  layout: LayoutResult,
  dragNodeIds: string[],
  worldX: number,
  worldY: number,
  hoveredNodeBox: NodeBox | null,
): DropHitResult | null {
  if (!hoveredNodeBox) return null;
  const targetId = hoveredNodeBox.nodeId;
  // Disallow dropping onto self or any descendant of dragged nodes
  for (const dragId of dragNodeIds) {
    if (dragId === targetId || isDescendant(store.doc, dragId, targetId)) {
      return null;
    }
  }

  const targetNode = store.doc.nodes[targetId];
  if (!targetNode || targetNode.deleted_at !== null) return null;

  const isRoot = targetId === store.doc.map.root_id;
  const isSummaryRoot = targetNode.node_role === 'summary_root';

  if (isRoot) {
    let targetSide: 'left' | 'right' | null = null;
    if (store.doc.map.layout_type === 'mindmap_balanced') {
      const centerX = hoveredNodeBox.x + hoveredNodeBox.width / 2;
      targetSide = worldX < centerX ? 'left' : 'right';
    }
    return { targetNodeId: targetId, position: 'inside', targetSide };
  }

  if (isSummaryRoot) {
    return { targetNodeId: targetId, position: 'inside', targetSide: null };
  }

  const relY = (worldY - hoveredNodeBox.y) / Math.max(hoveredNodeBox.height, 1);
  if (relY < 0.25) {
    return { targetNodeId: targetId, position: 'before', targetSide: null };
  }
  if (relY > 0.75) {
    return { targetNodeId: targetId, position: 'after', targetSide: null };
  }
  // Ignore unused param lint by referencing layout
  void layout;
  return { targetNodeId: targetId, position: 'inside', targetSide: null };
}

export function executeNodeDrop(
  store: MindMapStore,
  dragNodeIds: string[],
  hit: DropHitResult,
): boolean {
  const roots = reduceToTopAncestors(store.doc, dragNodeIds).filter(
    (id) => !isStructuralRoot(store.doc, id),
  );
  if (roots.length === 0) return false;

  const targetNode = store.doc.nodes[hit.targetNodeId];
  if (!targetNode || targetNode.deleted_at !== null) return false;

  for (const id of roots) {
    if (id === hit.targetNodeId || isDescendant(store.doc, id, hit.targetNodeId)) {
      return false;
    }
  }

  const newParentId = hit.position === 'inside' ? targetNode.id : targetNode.parent_id;
  if (!newParentId) return false;

  const now = Date.now();
  const movingSet = new Set(roots);

  store.commitDoc((draft) => {
    // 1. Shrink boundaries/summaries at old parents for nodes leaving those parents
    const leavingByParent = new Map<string, Set<string>>();
    for (const id of roots) {
      const n = draft.nodes[id];
      if (!n || !n.parent_id || n.parent_id === newParentId) continue;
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

    // 2. Compute insertion sort_order under newParentId
    const existingSiblings = getSortedChildren(draft, newParentId).filter((c) => !movingSet.has(c.id));
    let newSide: NodeSide = null;
    if (newParentId === draft.map.root_id) {
      if (hit.position === 'inside') {
        newSide = hit.targetSide ?? 'right';
      } else {
        newSide = targetNode.side ?? 'right';
      }
    }

    let baseOrder: number;
    let step: number;
    if (hit.position === 'inside') {
      const last = existingSiblings[existingSiblings.length - 1];
      baseOrder = last ? last.sort_order + ORDER_STEP : ORDER_STEP;
      step = ORDER_STEP;
      const np = draft.nodes[newParentId];
      if (np && np.collapsed === 1) {
        np.collapsed = 0;
        np.updated_at = now;
      }
    } else {
      const tIdx = existingSiblings.findIndex((c) => c.id === hit.targetNodeId);
      if (tIdx === -1) {
        baseOrder = ORDER_STEP;
        step = ORDER_STEP;
      } else if (hit.position === 'before') {
        const prev = existingSiblings[tIdx - 1];
        const curr = existingSiblings[tIdx];
        if (!prev) {
          baseOrder = curr.sort_order - ORDER_STEP * roots.length;
          step = ORDER_STEP;
        } else {
          const gap = (curr.sort_order - prev.sort_order) / (roots.length + 1);
          baseOrder = prev.sort_order + gap;
          step = gap;
        }
      } else {
        const curr = existingSiblings[tIdx];
        const next = existingSiblings[tIdx + 1];
        if (!next) {
          baseOrder = curr.sort_order + ORDER_STEP;
          step = ORDER_STEP;
        } else {
          const gap = (next.sort_order - curr.sort_order) / (roots.length + 1);
          baseOrder = curr.sort_order + gap;
          step = gap;
        }
      }
    }

    roots.forEach((id, i) => {
      const n = draft.nodes[id];
      if (!n) return;
      n.parent_id = newParentId;
      n.side = newSide;
      n.sort_order = baseOrder + i * step;
      n.updated_at = now;
    });

    if (Math.abs(step) < 0.01) {
      normalizeSiblingOrders(draft, newParentId, now);
    }
    reconcileRangesForParent(draft, newParentId, now);
  });

  store.updateSession((s) => {
    s.selectedNodeIds = new Set(roots);
    s.primaryNodeId = roots[0];
  });
  return true;
}
