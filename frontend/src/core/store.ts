import {
  applyPatches,
  enablePatches,
  produceWithPatches,
  setAutoFreeze,
  type Patch,
} from 'immer';
import { createInitialCramState, type CramSessionState } from './cram';
import type {
  BoundaryEntity,
  DocState,
  MapSnapshot,
  MutationBatch,
  NodeEntity,
  NodeLinkEntity,
  RelationshipEntity,
  SRSCardEntity,
  SRSQueueItem,
  SummaryEntity,
} from './schema';

enablePatches();
setAutoFreeze(false);

export type FSMState =
  | 'IDLE_NAV'
  | 'MULTI_SELECT'
  | 'SPACE_PAN_READY'
  | 'PANNING'
  | 'MARQUEE_SELECT'
  | 'DRAGGING_NODE'
  | 'DRAGGING_REL_CTRL'
  | 'TEXT_EDITING'
  | 'REVIEW_QUESTION'
  | 'REVIEW_ANSWER';

export type DropPosition = 'before' | 'after' | 'inside';

export interface DragPreviewState {
  dragNodeIds: string[];
  pointerWorldX: number;
  pointerWorldY: number;
  targetNodeId: string | null;
  position: DropPosition | null;
  targetSide: 'left' | 'right' | null;
}

export interface MarqueeRect {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface ReviewSessionState {
  active: boolean;
  phase: 'QUESTION' | 'ANSWER';
  scopeLabel: string;
  queue: SRSQueueItem[];
  currentIndex: number;
  completedCount: number;
  history: Array<{ nodeId: string; item: SRSQueueItem }>;
  ancestorsRevealed: Set<string>;
}

export interface ClipboardState {
  mode: 'clone' | 'move';
  rootIds: string[];
  snapshotNodes?: NodeEntity[];
  snapshotRelationships?: RelationshipEntity[];
  snapshotNodeLinks?: NodeLinkEntity[];
}

export interface SessionState {
  fsm: FSMState;
  selectedNodeIds: Set<string>;
  primaryNodeId: string | null;
  selectedBoundaryId: string | null;
  selectedRelationshipId: string | null;
  editingNodeId: string | null;
  cutNodeIds: Set<string>;
  clipboard: ClipboardState | null;
  tempExpandedIds: Set<string>;
  maskMode: boolean;
  revealedRecallIds: Set<string>;
  panWithLeftDrag: boolean;
  creatingRelationshipFrom: string | null;
  dragPreview: DragPreviewState | null;
  marqueeRect: MarqueeRect | null;
  hoverNodeId: string | null;
  review: ReviewSessionState;
  cram: CramSessionState;
}

export interface DerivedIndices {
  childrenByParent: Map<string, NodeEntity[]>;
  boundariesByParent: Map<string, BoundaryEntity[]>;
  summariesByParent: Map<string, SummaryEntity[]>;
  summaryByRootId: Map<string, SummaryEntity>;
  outgoingLinks: Map<string, NodeLinkEntity[]>;
  incomingLinks: Map<string, NodeLinkEntity[]>;
}

interface UndoEntry {
  patches: Patch[];
  inversePatches: Patch[];
}

export type DocMutationListener = (batch: MutationBatch) => void;
export type ChangeListener = () => void;

const PERSISTED_TABLES = ['nodes', 'boundaries', 'summaries', 'relationships', 'node_links'] as const;
type PersistedTable = (typeof PERSISTED_TABLES)[number];

export function createInitialSession(rootId: string | null): SessionState {
  return {
    fsm: 'IDLE_NAV',
    selectedNodeIds: rootId ? new Set([rootId]) : new Set(),
    primaryNodeId: rootId,
    selectedBoundaryId: null,
    selectedRelationshipId: null,
    editingNodeId: null,
    cutNodeIds: new Set(),
    clipboard: null,
    tempExpandedIds: new Set(),
    maskMode: false,
    revealedRecallIds: new Set(),
    panWithLeftDrag: false,
    creatingRelationshipFrom: null,
    dragPreview: null,
    marqueeRect: null,
    hoverNodeId: null,
    review: {
      active: false,
      phase: 'QUESTION',
      scopeLabel: '全图',
      queue: [],
      currentIndex: 0,
      completedCount: 0,
      history: [],
      ancestorsRevealed: new Set(),
    },
    cram: createInitialCramState(),
  };
}

export function snapshotToDocState(snap: MapSnapshot): DocState {
  const nodes: Record<string, NodeEntity> = {};
  for (const n of snap.nodes) nodes[n.id] = n;
  const boundaries: Record<string, BoundaryEntity> = {};
  for (const b of snap.boundaries) boundaries[b.id] = b;
  const summaries: Record<string, SummaryEntity> = {};
  for (const s of snap.summaries) summaries[s.id] = s;
  const relationships: Record<string, RelationshipEntity> = {};
  for (const r of snap.relationships) relationships[r.id] = r;
  const node_links: Record<string, NodeLinkEntity> = {};
  for (const l of snap.node_links) node_links[l.id] = l;
  const srs_cards: Record<string, SRSCardEntity> = {};
  for (const c of snap.srs_cards) srs_cards[c.node_id] = c;
  return { map: snap.map, nodes, boundaries, summaries, relationships, node_links, srs_cards };
}

export class MindMapStore {
  public doc: DocState;
  public session: SessionState;
  public indices: DerivedIndices;

  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private mutationListeners = new Set<DocMutationListener>();
  private layoutListeners = new Set<ChangeListener>();
  private renderListeners = new Set<ChangeListener>();
  private uiListeners = new Set<ChangeListener>();

  constructor(snap: MapSnapshot) {
    this.doc = snapshotToDocState(snap);
    this.session = createInitialSession(snap.map.root_id);
    this.indices = this.buildIndices(this.doc);
  }

  public loadSnapshot(snap: MapSnapshot): void {
    this.doc = snapshotToDocState(snap);
    this.session = createInitialSession(snap.map.root_id);
    this.undoStack = [];
    this.redoStack = [];
    this.indices = this.buildIndices(this.doc);
    this.emitLayout();
    this.emitUI();
  }

  public onMutation(fn: DocMutationListener): () => void {
    this.mutationListeners.add(fn);
    return () => this.mutationListeners.delete(fn);
  }

  public onLayout(fn: ChangeListener): () => void {
    this.layoutListeners.add(fn);
    return () => this.layoutListeners.delete(fn);
  }

  public onRender(fn: ChangeListener): () => void {
    this.renderListeners.add(fn);
    return () => this.renderListeners.delete(fn);
  }

  public onUI(fn: ChangeListener): () => void {
    this.uiListeners.add(fn);
    return () => this.uiListeners.delete(fn);
  }

  public emitLayout(): void {
    for (const fn of this.layoutListeners) fn();
    for (const fn of this.renderListeners) fn();
  }

  public emitRender(): void {
    for (const fn of this.renderListeners) fn();
  }

  public emitUI(): void {
    for (const fn of this.uiListeners) fn();
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public commitDoc(recipe: (draft: DocState) => void): void {
    const [nextDoc, patches, inversePatches] = produceWithPatches(this.doc, recipe);
    if (patches.length === 0) return;
    this.doc = nextDoc;
    this.undoStack.push({ patches, inversePatches });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.afterDocChanged(patches);
  }

  /** Persists change (e.g. manual collapse) without pushing onto Undo/Redo stack. */
  public commitNonUndo(recipe: (draft: DocState) => void): void {
    const [nextDoc, patches] = produceWithPatches(this.doc, recipe);
    if (patches.length === 0) return;
    this.doc = nextDoc;
    this.afterDocChanged(patches);
  }

  public undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.doc = applyPatches(this.doc, entry.inversePatches);
    this.redoStack.push(entry);
    this.afterDocChanged(entry.inversePatches);
    return true;
  }

  public redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.doc = applyPatches(this.doc, entry.patches);
    this.undoStack.push(entry);
    this.afterDocChanged(entry.patches);
    return true;
  }

  public updateSession(updater: (s: SessionState) => void, relayout = false): void {
    updater(this.session);
    if (relayout) {
      this.emitLayout();
    } else {
      this.emitRender();
    }
    this.emitUI();
  }

  public setMapMeta(patch: Partial<DocState['map']>): void {
    this.doc.map = { ...this.doc.map, ...patch };
    this.emitLayout();
    this.emitUI();
  }

  public upsertSRSCards(cards: SRSCardEntity[]): void {
    for (const c of cards) {
      this.doc.srs_cards[c.node_id] = c;
    }
    this.emitUI();
  }

  private afterDocChanged(patches: Patch[]): void {
    this.indices = this.buildIndices(this.doc);
    // Clean selection of any soft-deleted nodes
    for (const id of Array.from(this.session.selectedNodeIds)) {
      const n = this.doc.nodes[id];
      if (!n || n.deleted_at !== null) {
        this.session.selectedNodeIds.delete(id);
      }
    }
    if (this.session.primaryNodeId) {
      const p = this.doc.nodes[this.session.primaryNodeId];
      if (!p || p.deleted_at !== null) {
        this.session.primaryNodeId = this.doc.map.root_id;
        this.session.selectedNodeIds = new Set([this.doc.map.root_id]);
      }
    }
    const batch = this.extractBatch(patches);
    if (batch) {
      for (const fn of this.mutationListeners) fn(batch);
    }
    this.emitLayout();
    this.emitUI();
  }

  private extractBatch(patches: Patch[]): MutationBatch | null {
    const touched: Record<PersistedTable, Set<string>> = {
      nodes: new Set(),
      boundaries: new Set(),
      summaries: new Set(),
      relationships: new Set(),
      node_links: new Set(),
    };
    for (const p of patches) {
      const tbl = p.path[0] as PersistedTable;
      const id = p.path[1];
      if (typeof id === 'string' && tbl in touched) {
        touched[tbl].add(id);
      }
    }
    const batch: MutationBatch = { upserts: {}, soft_deletes: {} };
    let hasAny = false;
    for (const tbl of PERSISTED_TABLES) {
      const upserts: unknown[] = [];
      const softDeletes: string[] = [];
      const record = this.doc[tbl] as Record<string, { deleted_at: number | null } | undefined>;
      for (const id of touched[tbl]) {
        const entity = record[id];
        if (!entity || entity.deleted_at !== null) {
          softDeletes.push(id);
        } else {
          upserts.push(entity);
        }
        hasAny = true;
      }
      if (upserts.length > 0) (batch.upserts as Record<string, unknown[]>)[tbl] = upserts;
      if (softDeletes.length > 0) (batch.soft_deletes as Record<string, string[]>)[tbl] = softDeletes;
    }
    return hasAny ? batch : null;
  }

  private buildIndices(doc: DocState): DerivedIndices {
    const childrenByParent = new Map<string, NodeEntity[]>();
    for (const n of Object.values(doc.nodes)) {
      if (n.deleted_at !== null || !n.parent_id) continue;
      let list = childrenByParent.get(n.parent_id);
      if (!list) {
        list = [];
        childrenByParent.set(n.parent_id, list);
      }
      list.push(n);
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
    }

    const boundariesByParent = new Map<string, BoundaryEntity[]>();
    for (const b of Object.values(doc.boundaries)) {
      if (b.deleted_at !== null) continue;
      let list = boundariesByParent.get(b.parent_id);
      if (!list) {
        list = [];
        boundariesByParent.set(b.parent_id, list);
      }
      list.push(b);
    }

    const summariesByParent = new Map<string, SummaryEntity[]>();
    const summaryByRootId = new Map<string, SummaryEntity>();
    for (const s of Object.values(doc.summaries)) {
      if (s.deleted_at !== null) continue;
      let list = summariesByParent.get(s.parent_id);
      if (!list) {
        list = [];
        summariesByParent.set(s.parent_id, list);
      }
      list.push(s);
      summaryByRootId.set(s.summary_root_id, s);
    }

    const outgoingLinks = new Map<string, NodeLinkEntity[]>();
    const incomingLinks = new Map<string, NodeLinkEntity[]>();
    for (const l of Object.values(doc.node_links)) {
      if (l.deleted_at !== null) continue;
      let out = outgoingLinks.get(l.source_node_id);
      if (!out) {
        out = [];
        outgoingLinks.set(l.source_node_id, out);
      }
      out.push(l);
      let inc = incomingLinks.get(l.target_node_id);
      if (!inc) {
        inc = [];
        incomingLinks.set(l.target_node_id, inc);
      }
      inc.push(l);
    }

    return {
      childrenByParent,
      boundariesByParent,
      summariesByParent,
      summaryByRootId,
      outgoingLinks,
      incomingLinks,
    };
  }
}
