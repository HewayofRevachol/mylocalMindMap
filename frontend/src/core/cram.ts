import { getAncestorIds, getSortedChildren } from './commands';
import type { DocState } from './schema';
import type { DerivedIndices } from './store';

export type CramMaskStyle = 'full' | 'cloze_bold';

export interface CramItemStat {
  streak: number;
  missed: number;
  attempts: number;
}

export interface CramGroup {
  parentId: string;
  itemNodeIds: string[];
  lapses: number;
  attempts: number;
}

export interface CramUndoSnapshot {
  activeQueue: CramGroup[];
  backlog: CramGroup[];
  mastered: CramGroup[];
  itemStats: Record<string, CramItemStat>;
}

export interface CramSessionState {
  active: boolean;
  scopeLabel: string;
  targetStreak: 1 | 2 | 3;
  maskStyle: CramMaskStyle;
  shuffled: boolean;
  workingSetSize: number;
  activeQueue: CramGroup[];
  backlog: CramGroup[];
  mastered: CramGroup[];
  itemStats: Record<string, CramItemStat>;
  revealedItemIds: Set<string>;
  markedWrongIds: Set<string>;
  lastRevealedItemId: string | null;
  hintActive: boolean;
  ancestorsRevealed: Set<string>;
  focusNodeIds: Set<string>;
  totalGroups: number;
  totalItems: number;
  startedAt: number;
  undoStack: CramUndoSnapshot[];
}

export function createInitialCramState(): CramSessionState {
  return {
    active: false,
    scopeLabel: '全图',
    targetStreak: 2,
    maskStyle: 'full',
    shuffled: false,
    workingSetSize: 4,
    activeQueue: [],
    backlog: [],
    mastered: [],
    itemStats: {},
    revealedItemIds: new Set(),
    markedWrongIds: new Set(),
    lastRevealedItemId: null,
    hintActive: false,
    ancestorsRevealed: new Set(),
    focusNodeIds: new Set(),
    totalGroups: 0,
    totalItems: 0,
    startedAt: 0,
    undoStack: [],
  };
}

function cloneGroups(list: CramGroup[]): CramGroup[] {
  return list.map((g) => ({ ...g, itemNodeIds: [...g.itemNodeIds] }));
}

function cloneStats(stats: Record<string, CramItemStat>): Record<string, CramItemStat> {
  const out: Record<string, CramItemStat> = {};
  for (const [k, v] of Object.entries(stats)) out[k] = { ...v };
  return out;
}

function shuffleInPlace<T>(arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

export function buildCramGroups(
  doc: DocState,
  indices: DerivedIndices,
  scopeNodeIds: string[],
  shuffled: boolean,
): CramGroup[] {
  const roots = scopeNodeIds.length > 0 ? scopeNodeIds : [doc.map.root_id];
  const visited = new Set<string>();
  const parentOrder: string[] = [];
  const itemsByParent = new Map<string, string[]>();

  const recordRecallNode = (nodeId: string) => {
    const n = doc.nodes[nodeId];
    if (!n || n.deleted_at !== null || n.is_recall !== 1) return;
    let stemId = n.parent_id;
    if (!stemId && n.node_role === 'summary_root') {
      stemId = indices.summaryByRootId.get(n.id)?.parent_id ?? doc.map.root_id;
    }
    if (!stemId) stemId = doc.map.root_id;
    let list = itemsByParent.get(stemId);
    if (!list) {
      list = [];
      itemsByParent.set(stemId, list);
      parentOrder.push(stemId);
    }
    list.push(nodeId);
  };

  const dfs = (id: string) => {
    if (visited.has(id)) return;
    const n = doc.nodes[id];
    if (!n || n.deleted_at !== null) return;
    visited.add(id);
    recordRecallNode(id);
    for (const ch of getSortedChildren(doc, id)) dfs(ch.id);
    for (const sum of indices.summariesByParent.get(id) ?? []) dfs(sum.summary_root_id);
  };

  for (const r of roots) dfs(r);

  const groups: CramGroup[] = parentOrder.map((pid) => ({
    parentId: pid,
    itemNodeIds: itemsByParent.get(pid) ?? [],
    lapses: 0,
    attempts: 0,
  }));
  if (shuffled) shuffleInPlace(groups);
  return groups;
}

export function syncCramFocusSets(doc: DocState, cram: CramSessionState): void {
  const current = cram.activeQueue[0];
  if (!current) {
    cram.ancestorsRevealed = new Set();
    cram.focusNodeIds = new Set();
    return;
  }
  const ancestors = getAncestorIds(doc, current.parentId);
  const revealedAncestors = new Set<string>([current.parentId, ...ancestors]);
  const focus = new Set<string>(revealedAncestors);
  for (const id of current.itemNodeIds) focus.add(id);
  cram.ancestorsRevealed = revealedAncestors;
  cram.focusNodeIds = focus;
}

export function startCramSession(
  doc: DocState,
  groups: CramGroup[],
  scopeLabel: string,
  opts?: { targetStreak?: 1 | 2 | 3; maskStyle?: CramMaskStyle; shuffled?: boolean },
): CramSessionState {
  const workingSetSize = 4;
  const fresh = cloneGroups(groups);
  const itemStats: Record<string, CramItemStat> = {};
  let totalItems = 0;
  for (const g of fresh) {
    for (const id of g.itemNodeIds) {
      if (!itemStats[id]) {
        itemStats[id] = { streak: 0, missed: 0, attempts: 0 };
        totalItems++;
      }
    }
  }
  const state: CramSessionState = {
    active: true,
    scopeLabel,
    targetStreak: opts?.targetStreak ?? 2,
    maskStyle: opts?.maskStyle ?? 'full',
    shuffled: opts?.shuffled ?? false,
    workingSetSize,
    activeQueue: fresh.slice(0, workingSetSize),
    backlog: fresh.slice(workingSetSize),
    mastered: [],
    itemStats,
    revealedItemIds: new Set(),
    markedWrongIds: new Set(),
    lastRevealedItemId: null,
    hintActive: false,
    ancestorsRevealed: new Set(),
    focusNodeIds: new Set(),
    totalGroups: fresh.length,
    totalItems,
    startedAt: Date.now(),
    undoStack: [],
  };
  syncCramFocusSets(doc, state);
  return state;
}

export function isItemMastered(cram: CramSessionState, nodeId: string): boolean {
  const st = cram.itemStats[nodeId];
  return !!st && st.streak >= cram.targetStreak;
}

/** Returns only the items in `group` that still need memorization (not yet mastered). */
export function getActiveTestItemIds(cram: CramSessionState, group: CramGroup | undefined): string[] {
  if (!group) return [];
  const pending = group.itemNodeIds.filter((id) => !isItemMastered(cram, id));
  return pending.length > 0 ? pending : group.itemNodeIds;
}

export function getCramProgressSummary(cram: CramSessionState): {
  masteredItems: number;
  weakItems: number;
  totalItems: number;
} {
  let masteredItems = 0;
  let weakItems = 0;
  for (const st of Object.values(cram.itemStats)) {
    if (st.streak >= cram.targetStreak) masteredItems++;
    else if (st.missed > 0) weakItems++;
  }
  return { masteredItems, weakItems, totalItems: cram.totalItems };
}

export function isCurrentGroupFullyRevealed(cram: CramSessionState): boolean {
  const cur = cram.activeQueue[0];
  if (!cur) return false;
  const activeIds = getActiveTestItemIds(cram, cur);
  return activeIds.every((id) => cram.revealedItemIds.has(id));
}

export function revealNextCramItem(cram: CramSessionState): string | null {
  const cur = cram.activeQueue[0];
  if (!cur) return null;
  for (const id of getActiveTestItemIds(cram, cur)) {
    if (!cram.revealedItemIds.has(id)) {
      cram.revealedItemIds.add(id);
      cram.lastRevealedItemId = id;
      return id;
    }
  }
  return null;
}

export function revealAllCramItems(cram: CramSessionState): void {
  const cur = cram.activeQueue[0];
  if (!cur) return;
  const activeIds = getActiveTestItemIds(cram, cur);
  for (const id of activeIds) {
    cram.revealedItemIds.add(id);
    cram.lastRevealedItemId = id;
  }
}

export function toggleMarkCramItemWrong(cram: CramSessionState, nodeId: string | null): boolean {
  if (!nodeId) return false;
  const cur = cram.activeQueue[0];
  if (!cur || !cur.itemNodeIds.includes(nodeId) || isItemMastered(cram, nodeId)) return false;
  if (!cram.revealedItemIds.has(nodeId)) return false;
  if (cram.markedWrongIds.has(nodeId)) {
    cram.markedWrongIds.delete(nodeId);
    return false;
  }
  cram.markedWrongIds.add(nodeId);
  return true;
}

/**
 * Settles current group with per-item weak-point tracking:
 * 1 = 整组没背出 (all active items marked missed -> reset streak, re-queue after 2 groups)
 * 2 = 整组模糊 (marked items reset; unmarked keep streak, re-queue after 3 groups)
 * 3 = 结算本组 (marked ✗ items reset & flagged weak; unmarked active items streak +1;
 *              group graduates once EVERY item reaches targetStreak, else weak items return soon!)
 */
export function rateCurrentCramGroup(doc: DocState, cram: CramSessionState, rating: 1 | 2 | 3): void {
  const cur = cram.activeQueue[0];
  if (!cur) return;

  cram.undoStack.push({
    activeQueue: cloneGroups(cram.activeQueue),
    backlog: cloneGroups(cram.backlog),
    mastered: cloneGroups(cram.mastered),
    itemStats: cloneStats(cram.itemStats),
  });
  if (cram.undoStack.length > 40) cram.undoStack.shift();

  const activeIds = getActiveTestItemIds(cram, cur);
  const group = cram.activeQueue.shift()!;
  group.attempts += 1;

  let hadMiss = false;
  for (const id of activeIds) {
    const st = cram.itemStats[id] ?? (cram.itemStats[id] = { streak: 0, missed: 0, attempts: 0 });
    st.attempts += 1;
    if (rating === 1 || cram.markedWrongIds.has(id)) {
      st.streak = 0;
      st.missed += 1;
      hadMiss = true;
    } else if (rating === 3) {
      st.streak += 1;
    }
  }
  if (hadMiss) group.lapses += 1;

  const allMastered = group.itemNodeIds.every((id) => isItemMastered(cram, id));
  if (allMastered) {
    cram.mastered.push(group);
    while (cram.activeQueue.length < cram.workingSetSize && cram.backlog.length > 0) {
      cram.activeQueue.push(cram.backlog.shift()!);
    }
  } else if (hadMiss || rating === 1) {
    // Prioritize weak-point strengthening: bring back after 2 groups
    const insertIdx = Math.min(2, cram.activeQueue.length);
    cram.activeQueue.splice(insertIdx, 0, group);
  } else if (rating === 2) {
    const insertIdx = Math.min(3, cram.activeQueue.length);
    cram.activeQueue.splice(insertIdx, 0, group);
  } else {
    if (cram.activeQueue.length === 0 && cram.backlog.length > 0) {
      cram.activeQueue.push(cram.backlog.shift()!);
    }
    cram.activeQueue.push(group);
  }

  cram.revealedItemIds.clear();
  cram.markedWrongIds.clear();
  cram.lastRevealedItemId = null;
  cram.hintActive = false;
  syncCramFocusSets(doc, cram);
}

export function undoCramRating(doc: DocState, cram: CramSessionState): boolean {
  const prev = cram.undoStack.pop();
  if (!prev) return false;
  cram.activeQueue = prev.activeQueue;
  cram.backlog = prev.backlog;
  cram.mastered = prev.mastered;
  cram.itemStats = prev.itemStats;
  cram.revealedItemIds.clear();
  cram.markedWrongIds.clear();
  cram.lastRevealedItemId = null;
  cram.hintActive = false;
  syncCramFocusSets(doc, cram);
  return true;
}
