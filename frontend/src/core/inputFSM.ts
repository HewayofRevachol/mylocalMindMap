import type { Camera } from './camera';
import {
  addBoundary,
  addChildNode,
  addRelationship,
  addSiblingNode,
  addSummary,
  copySelection,
  cutSelection,
  deleteBoundary,
  deleteNodes,
  deleteRelationship,
  getSortedChildren,
  insertParentNode,
  isStructuralRoot,
  pasteClipboard,
  reorderSibling,
  setMastery,
  toggleCollapse,
  toggleNodesBold,
  toggleNodesHighlight,
  toggleRecall,
  updateBoundaryLabel,
  updateRelationship,
} from './commands';
import {
  isCurrentGroupFullyRevealed,
  isItemMastered,
  toggleMarkCramItemWrong,
} from './cram';
import { canStartDrag, computeDropTarget, executeNodeDrop } from './dragDrop';
import type { LayoutResult } from './layout';
import { findNextNavigationNode } from './navigation';
import type { MasteryLevel, RelCtrlOffset } from './schema';
import type { SpatialIndex } from './spatial';
import type { MindMapStore } from './store';

export interface FSMCallbacks {
  getLayout: () => LayoutResult;
  getSpatial: () => SpatialIndex;
  getCamera: () => Camera;
  getCanvasSize: () => { width: number; height: number };
  onEnterEdit: (nodeId: string, opts?: { replaceText?: string; selectAll?: boolean }) => void;
  onOpenLinkDrawer: (nodeId: string) => void;
  onToggleLinkDrawer: () => void;
  onNotify: (message: string) => void;
  onOpenSearch: () => void;
  onReviewReveal: () => void;
  onReviewRate: (rating: 1 | 2 | 3 | 4) => void;
  onReviewUndo: () => void;
  onReviewExit: () => void;
  onCramRevealNext: () => void;
  onCramRevealAll: () => void;
  onCramToggleHint: () => void;
  onCramRate: (rating: 1 | 2 | 3) => void;
  onCramUndo: () => void;
  onCramExit: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.dataset.imeProxy === 'true') return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.closest('[data-editor-overlay="true"], [data-input-isolated="true"]')) return true;
  return false;
}

export class InputFSM {
  private store: MindMapStore;
  private cb: FSMCallbacks;
  private pointerDown = false;
  private pointerButton = 0;
  private startClientX = 0;
  private startClientY = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private spaceDragged = false;
  private marqueeAdditive = false;
  private blankPanClick = false;
  private pendingDragIds: string[] = [];
  private draggingRel: { relId: string; handle: 1 | 2; baseCtrl: RelCtrlOffset } | null = null;
  private hoverExpandTimer: number | null = null;
  private hoverExpandNodeId: string | null = null;

  constructor(store: MindMapStore, cb: FSMCallbacks) {
    this.store = store;
    this.cb = cb;
  }

  public destroy(): void {
    this.clearHoverExpandTimer();
  }

  private clearHoverExpandTimer(): void {
    if (this.hoverExpandTimer !== null) {
      window.clearTimeout(this.hoverExpandTimer);
      this.hoverExpandTimer = null;
      this.hoverExpandNodeId = null;
    }
  }

  public handleKeyDown(e: KeyboardEvent): void {
    // Guard 1: IME composition guard
    if (e.isComposing || e.keyCode === 229) return;
    // Guard 2: Input focus isolation
    if (this.store.session.fsm === 'TEXT_EDITING' || isEditableTarget(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const sess = this.store.session;

    // Global Ctrl/Cmd+K Search
    if (mod && key.toLowerCase() === 'k') {
      e.preventDefault();
      this.cb.onOpenSearch();
      return;
    }

    // Short-Term Cram Mode FSM (Space=逐条, A=全揭, H=非加粗提示, X=标错当前条, Enter/1/2/3=结算, Ctrl+Z=撤回, Esc=退出)
    if (sess.cram.active) {
      if (key === 'Escape') {
        e.preventDefault();
        this.cb.onCramExit();
        return;
      }
      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        this.cb.onCramUndo();
        return;
      }
      if (key === ' ' && !e.repeat) {
        e.preventDefault();
        this.cb.onCramRevealNext();
        return;
      }
      if (!mod && !e.altKey && e.code === 'KeyA') {
        e.preventDefault();
        this.cb.onCramRevealAll();
        return;
      }
      if (!mod && !e.altKey && e.code === 'KeyH') {
        e.preventDefault();
        this.cb.onCramToggleHint();
        return;
      }
      if (!mod && !e.altKey && e.code === 'KeyX') {
        e.preventDefault();
        this.store.updateSession((s) => {
          toggleMarkCramItemWrong(s.cram, s.cram.lastRevealedItemId);
        });
        return;
      }
      if (!mod && !e.altKey && key === 'Enter') {
        e.preventDefault();
        if (isCurrentGroupFullyRevealed(sess.cram)) {
          this.cb.onCramRate(3);
        }
        return;
      }
      if (!mod && !e.altKey && (key === '1' || key === '2' || key === '3')) {
        e.preventDefault();
        if (isCurrentGroupFullyRevealed(sess.cram)) {
          this.cb.onCramRate(Number(key) as 1 | 2 | 3);
        }
        return;
      }
      return;
    }

    // Review Mode FSM (REVIEW_QUESTION / REVIEW_ANSWER)
    if (sess.review.active) {
      if (key === 'Escape') {
        e.preventDefault();
        this.cb.onReviewExit();
        return;
      }
      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        this.cb.onReviewUndo();
        return;
      }
      if (sess.fsm === 'REVIEW_QUESTION') {
        if (key === ' ' && !e.repeat) {
          e.preventDefault();
          this.cb.onReviewReveal();
          return;
        }
        if (key === '1' || key === '2' || key === '3' || key === '4') {
          e.preventDefault(); // Guard against accidental rating before reveal
          return;
        }
      } else if (sess.fsm === 'REVIEW_ANSWER') {
        if (key === '1' || key === '2' || key === '3' || key === '4') {
          e.preventDefault();
          this.cb.onReviewRate(Number(key) as 1 | 2 | 3 | 4);
          return;
        }
      }
      return;
    }

    // Cancel active drag or selection/cut state with Esc
    if (key === 'Escape') {
      if (sess.fsm === 'DRAGGING_NODE') {
        this.clearHoverExpandTimer();
        this.store.updateSession((s) => {
          s.dragPreview = null;
          s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
        });
        return;
      }
      this.store.updateSession((s) => {
        s.cutNodeIds.clear();
        s.creatingRelationshipFrom = null;
        s.selectedBoundaryId = null;
        s.selectedRelationshipId = null;
        if (s.primaryNodeId) {
          s.selectedNodeIds = new Set([s.primaryNodeId]);
        }
        s.fsm = 'IDLE_NAV';
      });
      return;
    }

    // Space key down -> SPACE_PAN_READY
    if (key === ' ' && !e.repeat && (sess.fsm === 'IDLE_NAV' || sess.fsm === 'MULTI_SELECT')) {
      e.preventDefault();
      this.spaceDragged = false;
      this.store.updateSession((s) => {
        s.fsm = 'SPACE_PAN_READY';
      });
      return;
    }

    // Undo / Redo
    if (mod && key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.store.redo();
      else this.store.undo();
      return;
    }
    if (mod && key.toLowerCase() === 'y') {
      e.preventDefault();
      this.store.redo();
      return;
    }

    // Copy / Cut / Paste
    if (mod && key.toLowerCase() === 'c') {
      e.preventDefault();
      copySelection(this.store);
      return;
    }
    if (mod && key.toLowerCase() === 'x') {
      e.preventDefault();
      cutSelection(this.store);
      return;
    }
    if (mod && key.toLowerCase() === 'v') {
      e.preventDefault();
      const target = sess.primaryNodeId ?? this.store.doc.map.root_id;
      pasteClipboard(this.store, target);
      return;
    }

    // Toggle persistent collapse: Ctrl/Cmd + /
    if (mod && key === '/') {
      e.preventDefault();
      if (sess.primaryNodeId) toggleCollapse(this.store, sess.primaryNodeId);
      return;
    }

    // Whole-node formatting: Ctrl/Cmd + B (Bold), Ctrl/Cmd + Shift + H (Highlight)
    if (mod && !e.altKey && !e.shiftKey && (key.toLowerCase() === 'b' || e.code === 'KeyB')) {
      e.preventDefault();
      if (sess.selectedNodeIds.size > 0) {
        toggleNodesBold(this.store, sess.selectedNodeIds);
      }
      return;
    }
    if (mod && !e.altKey && e.shiftKey && (key.toLowerCase() === 'h' || e.code === 'KeyH')) {
      e.preventDefault();
      if (sess.selectedNodeIds.size > 0) {
        toggleNodesHighlight(this.store, sess.selectedNodeIds);
      }
      return;
    }

    const primaryId = sess.primaryNodeId;

    // Delete / Backspace
    if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      if (sess.selectedRelationshipId) {
        deleteRelationship(this.store, sess.selectedRelationshipId);
      } else if (sess.selectedBoundaryId) {
        deleteBoundary(this.store, sess.selectedBoundaryId);
      } else if (sess.selectedNodeIds.size > 0) {
        deleteNodes(this.store, sess.selectedNodeIds);
      }
      return;
    }

    // Alt + Up / Down: reorder sibling
    if (e.altKey && !mod && (key === 'ArrowUp' || key === 'ArrowDown') && primaryId) {
      e.preventDefault();
      reorderSibling(this.store, primaryId, key === 'ArrowUp' ? -1 : 1);
      return;
    }

    // Alt shortcuts for annotations & review markers (use e.code for cross-platform safety)
    if (e.altKey && !mod && !e.shiftKey) {
      if (e.code === 'KeyR') {
        e.preventDefault();
        if (sess.selectedNodeIds.size > 0) toggleRecall(this.store, sess.selectedNodeIds);
        return;
      }
      if (e.code === 'KeyB') {
        e.preventDefault();
        if (sess.selectedNodeIds.size > 0) {
          const bid = addBoundary(this.store, sess.selectedNodeIds, '重点分组');
          if (!bid) this.cb.onNotify('外框需选中同一父节点下连续非根节点，且不可部分重叠或跨左右侧');
        }
        return;
      }
      if (e.code === 'KeyG') {
        e.preventDefault();
        if (sess.selectedNodeIds.size > 0) {
          const sumRootId = addSummary(this.store, sess.selectedNodeIds);
          if (!sumRootId) this.cb.onNotify('概要需选中同一父节点下连续非根节点，且不可部分重叠或跨左右侧');
          else this.cb.onEnterEdit(sumRootId, { selectAll: true });
        }
        return;
      }
      if (e.code === 'KeyL') {
        e.preventDefault();
        if (primaryId) {
          this.store.updateSession((s) => {
            s.creatingRelationshipFrom = s.creatingRelationshipFrom === primaryId ? null : primaryId;
          });
        }
        return;
      }
      if (e.code === 'KeyK') {
        e.preventDefault();
        this.cb.onToggleLinkDrawer();
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        this.store.updateSession((s) => {
          s.maskMode = !s.maskMode;
          s.revealedRecallIds.clear();
        });
        return;
      }
      if (
        (e.code === 'Digit0' || e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') &&
        sess.selectedNodeIds.size > 0
      ) {
        e.preventDefault();
        const level = Number(e.code.slice(5)) as MasteryLevel;
        setMastery(this.store, sess.selectedNodeIds, level);
        return;
      }
    }

    // Directional tree navigation (Shift+Up/Down extends multi-selection)
    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      e.preventDefault();
      this.navigateTree(key, e.shiftKey);
      return;
    }

    // Tab / Shift+Tab
    if (key === 'Tab' && primaryId) {
      e.preventDefault();
      if (e.shiftKey) {
        const newId = insertParentNode(this.store, sess.selectedNodeIds);
        if (newId) this.cb.onEnterEdit(newId, { selectAll: true });
      } else {
        const newId = addChildNode(this.store, primaryId);
        if (newId) this.cb.onEnterEdit(newId, { selectAll: true });
      }
      return;
    }

    // Enter / Shift+Enter
    if (key === 'Enter' && primaryId) {
      e.preventDefault();
      if (!isStructuralRoot(this.store.doc, primaryId)) {
        const newId = addSiblingNode(this.store, primaryId, e.shiftKey ? 'before' : 'after');
        if (newId) this.cb.onEnterEdit(newId, { selectAll: true });
      }
      return;
    }

    // F2 -> Enter text editing (keep existing content)
    if (key === 'F2' && primaryId) {
      e.preventDefault();
      this.cb.onEnterEdit(primaryId, { selectAll: false });
      return;
    }

    // Direct printable character typing -> type-to-replace (XMind style)
    if (
      !mod &&
      !e.altKey &&
      key.length === 1 &&
      key !== ' ' &&
      primaryId &&
      (sess.fsm === 'IDLE_NAV' || sess.fsm === 'MULTI_SELECT')
    ) {
      const fromProxy = e.target instanceof HTMLElement && e.target.dataset.imeProxy === 'true';
      if (!fromProxy) {
        e.preventDefault();
        this.cb.onEnterEdit(primaryId, { replaceText: key });
      }
    }
  }

  public handleKeyUp(e: KeyboardEvent): void {
    if (e.key !== ' ') return;
    const sess = this.store.session;
    if (sess.fsm === 'SPACE_PAN_READY' || sess.fsm === 'PANNING') {
      e.preventDefault();
      const wasDragged = this.spaceDragged;
      this.spaceDragged = false;
      this.store.updateSession((s) => {
        s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
      });
      if (!wasDragged && sess.selectedNodeIds.size === 1 && sess.primaryNodeId) {
        const node = this.store.doc.nodes[sess.primaryNodeId];
        if (node && node.is_recall === 1 && sess.maskMode) {
          // Toggle temporary recall reveal without touching Undo or DB
          this.store.updateSession((s) => {
            if (s.revealedRecallIds.has(node.id)) s.revealedRecallIds.delete(node.id);
            else s.revealedRecallIds.add(node.id);
          });
        } else if (node) {
          this.cb.onEnterEdit(node.id);
        }
      }
    }
  }

  private navigateTree(
    key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
    extendSelection = false,
  ): void {
    const layout = this.cb.getLayout();
    const curId = this.store.session.primaryNodeId ?? this.store.doc.map.root_id;
    const nextId = findNextNavigationNode(
      this.store.doc,
      this.store.indices,
      layout,
      curId,
      key,
      extendSelection,
    );

    if (nextId) {
      this.store.updateSession((s) => {
        if (extendSelection && (key === 'ArrowUp' || key === 'ArrowDown')) {
          s.selectedNodeIds.add(curId);
          s.selectedNodeIds.add(nextId!);
        } else {
          s.selectedNodeIds = new Set([nextId!]);
        }
        s.primaryNodeId = nextId!;
        s.selectedBoundaryId = null;
        s.selectedRelationshipId = null;
        s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
      });
      const nb = layout.nodeBoxes.get(nextId);
      if (nb) this.ensureNodeInView(nb);
    }
  }

  private ensureNodeInView(box: { x: number; y: number; width: number; height: number }): void {
    const cam = this.cb.getCamera();
    const { width, height } = this.cb.getCanvasSize();
    const tl = cam.worldToScreen(box.x, box.y);
    const br = cam.worldToScreen(box.x + box.width, box.y + box.height);
    const pad = 64;
    if (tl.x < pad || tl.y < pad || br.x > width - pad || br.y > height - pad) {
      cam.centerOnRect(box, width, height, undefined, true);
    }
  }

  public handlePointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    if (this.store.session.fsm === 'TEXT_EDITING') return;
    const sx = e.clientX - canvasRect.left;
    const sy = e.clientY - canvasRect.top;
    const cam = this.cb.getCamera();
    const world = cam.screenToWorld(sx, sy);
    const layout = this.cb.getLayout();
    const spatial = this.cb.getSpatial();
    const sess = this.store.session;

    this.pointerDown = true;
    this.pointerButton = e.button;
    this.startClientX = e.clientX;
    this.startClientY = e.clientY;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;
    this.pendingDragIds = [];
    this.draggingRel = null;

    // Right click or Space+Left click -> Pan
    if (e.button === 2 || e.button === 1 || sess.fsm === 'SPACE_PAN_READY') {
      if (sess.fsm === 'SPACE_PAN_READY') this.spaceDragged = true;
      this.store.updateSession((s) => {
        s.fsm = 'PANNING';
      });
      return;
    }
    if (e.button !== 0) return;

    const hit = spatial.hitTest(
      world.x,
      world.y,
      cam.scale,
      layout,
      sess.selectedRelationshipId,
      (nid) =>
        (this.store.indices.outgoingLinks.get(nid)?.length ?? 0) +
        (this.store.indices.incomingLinks.get(nid)?.length ?? 0),
      (nid) => (this.store.indices.childrenByParent.get(nid)?.length ?? 0) > 0,
    );

    if (hit.kind === 'collapse_btn') {
      toggleCollapse(this.store, hit.nodeId);
      this.pointerDown = false;
      return;
    }
    if (hit.kind === 'link_badge') {
      this.store.updateSession((s) => {
        s.selectedNodeIds = new Set([hit.nodeId]);
        s.primaryNodeId = hit.nodeId;
      });
      this.cb.onOpenLinkDrawer(hit.nodeId);
      this.pointerDown = false;
      return;
    }
    if (hit.kind === 'rel_ctrl') {
      const rel = this.store.doc.relationships[hit.relId];
      let baseCtrl: RelCtrlOffset = {};
      try {
        baseCtrl = JSON.parse(rel?.ctrl_json || '{}');
      } catch {
        baseCtrl = {};
      }
      this.draggingRel = { relId: hit.relId, handle: hit.handle, baseCtrl };
      this.store.updateSession((s) => {
        s.fsm = 'DRAGGING_REL_CTRL';
      });
      return;
    }
    if (hit.kind === 'node') {
      // If currently linking relationship, complete it
      if (sess.creatingRelationshipFrom) {
        if (sess.creatingRelationshipFrom !== hit.nodeId) {
          addRelationship(this.store, sess.creatingRelationshipFrom, hit.nodeId);
        } else {
          this.store.updateSession((s) => {
            s.creatingRelationshipFrom = null;
          });
        }
        this.pointerDown = false;
        return;
      }

      // Clicking an active item in Cram group: reveal if masked, or toggle ✗ missed mark if revealed
      if (sess.cram.active) {
        const cur = sess.cram.activeQueue[0];
        if (cur && cur.itemNodeIds.includes(hit.nodeId) && !isItemMastered(sess.cram, hit.nodeId)) {
          this.store.updateSession((s) => {
            s.cram.lastRevealedItemId = hit.nodeId;
            if (!s.cram.revealedItemIds.has(hit.nodeId)) {
              s.cram.revealedItemIds.add(hit.nodeId);
            } else {
              toggleMarkCramItemWrong(s.cram, hit.nodeId);
            }
          });
        }
        this.pointerDown = false;
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const clickedNode = this.store.doc.nodes[hit.nodeId];
      // Single click on masked recall node in maskMode toggles temporary reveal
      if (!mod && !shift && !sess.review.active && sess.maskMode && clickedNode?.is_recall === 1) {
        this.store.updateSession((s) => {
          s.selectedNodeIds = new Set([hit.nodeId]);
          s.primaryNodeId = hit.nodeId;
          if (s.revealedRecallIds.has(hit.nodeId)) s.revealedRecallIds.delete(hit.nodeId);
          else s.revealedRecallIds.add(hit.nodeId);
        });
      } else {
        this.store.updateSession((s) => {
          s.selectedBoundaryId = null;
          s.selectedRelationshipId = null;
          if (shift && clickedNode) {
            const anchorId = s.primaryNodeId;
            const anchorNode = anchorId ? this.store.doc.nodes[anchorId] : null;
            const sameParent =
              anchorNode &&
              anchorId !== hit.nodeId &&
              anchorNode.parent_id !== null &&
              anchorNode.parent_id === clickedNode.parent_id;
            const sameSide =
              this.store.doc.map.layout_type !== 'mindmap_balanced' ||
              anchorNode?.parent_id !== this.store.doc.map.root_id ||
              (anchorNode?.side ?? 'right') === (clickedNode.side ?? 'right');

            if (sameParent && sameSide && anchorNode.parent_id) {
              let siblings = getSortedChildren(this.store.doc, anchorNode.parent_id);
              if (
                this.store.doc.map.layout_type === 'mindmap_balanced' &&
                anchorNode.parent_id === this.store.doc.map.root_id
              ) {
                const side = clickedNode.side ?? 'right';
                siblings = siblings.filter((c) => (c.side ?? 'right') === side);
              }
              const i1 = siblings.findIndex((c) => c.id === anchorId);
              const i2 = siblings.findIndex((c) => c.id === hit.nodeId);
              if (i1 !== -1 && i2 !== -1) {
                const lo = Math.min(i1, i2);
                const hi = Math.max(i1, i2);
                for (let i = lo; i <= hi; i++) {
                  if (layout.nodeBoxes.has(siblings[i].id)) {
                    s.selectedNodeIds.add(siblings[i].id);
                  }
                }
                s.primaryNodeId = hit.nodeId;
              } else {
                s.selectedNodeIds.add(hit.nodeId);
                s.primaryNodeId = hit.nodeId;
              }
            } else if (s.selectedNodeIds.has(hit.nodeId) && s.selectedNodeIds.size > 1) {
              s.selectedNodeIds.delete(hit.nodeId);
              if (s.primaryNodeId === hit.nodeId) {
                s.primaryNodeId = Array.from(s.selectedNodeIds)[0] ?? null;
              }
            } else {
              s.selectedNodeIds.add(hit.nodeId);
              s.primaryNodeId = hit.nodeId;
            }
          } else if (mod) {
            if (s.selectedNodeIds.has(hit.nodeId)) {
              if (s.selectedNodeIds.size > 1) {
                s.selectedNodeIds.delete(hit.nodeId);
                if (s.primaryNodeId === hit.nodeId) {
                  s.primaryNodeId = Array.from(s.selectedNodeIds)[0] ?? null;
                }
              }
            } else {
              s.selectedNodeIds.add(hit.nodeId);
              s.primaryNodeId = hit.nodeId;
            }
          } else if (!s.selectedNodeIds.has(hit.nodeId)) {
            s.selectedNodeIds = new Set([hit.nodeId]);
            s.primaryNodeId = hit.nodeId;
          } else {
            s.primaryNodeId = hit.nodeId;
          }
          s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
        });
      }
      if (!sess.review.active && !sess.cram.active) {
        this.pendingDragIds = canStartDrag(this.store, this.store.session.selectedNodeIds);
      }
      return;
    }
    if (hit.kind === 'relationship') {
      this.store.updateSession((s) => {
        s.selectedRelationshipId = hit.relId;
        s.selectedBoundaryId = null;
      });
      this.pointerDown = false;
      return;
    }
    if (hit.kind === 'boundary') {
      this.store.updateSession((s) => {
        s.selectedBoundaryId = hit.boundaryId;
        s.selectedRelationshipId = null;
      });
      this.pointerDown = false;
      return;
    }

    // Blank canvas click: either marquee select or pan depending on user setting & Shift
    const usePan = sess.panWithLeftDrag ? !e.shiftKey : false;
    if (usePan) {
      this.marqueeAdditive = false;
      this.blankPanClick = true;
      this.store.updateSession((s) => {
        s.selectedBoundaryId = null;
        s.selectedRelationshipId = null;
        s.fsm = 'PANNING';
      });
    } else {
      this.blankPanClick = false;
      const additive = e.ctrlKey || e.metaKey || (e.shiftKey && !sess.panWithLeftDrag);
      this.marqueeAdditive = additive;
      this.store.updateSession((s) => {
        s.selectedBoundaryId = null;
        s.selectedRelationshipId = null;
        s.creatingRelationshipFrom = null;
        if (!additive) {
          s.selectedNodeIds.clear();
          s.primaryNodeId = null;
        }
        s.marqueeRect = { startX: world.x, startY: world.y, currentX: world.x, currentY: world.y };
        s.fsm = 'MARQUEE_SELECT';
      });
    }
  }

  public handlePointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    const sx = e.clientX - canvasRect.left;
    const sy = e.clientY - canvasRect.top;
    const cam = this.cb.getCamera();
    const world = cam.screenToWorld(sx, sy);
    const layout = this.cb.getLayout();
    const spatial = this.cb.getSpatial();
    const sess = this.store.session;

    if (!this.pointerDown) {
      const hit = spatial.hitTest(world.x, world.y, cam.scale, layout, sess.selectedRelationshipId, () => 0, () => false);
      const nextHover = hit.kind === 'node' ? hit.nodeId : null;
      if (nextHover !== sess.hoverNodeId) {
        this.store.updateSession((s) => {
          s.hoverNodeId = nextHover;
        });
      }
      return;
    }

    const dx = e.clientX - this.lastClientX;
    const dy = e.clientY - this.lastClientY;
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;

    if (sess.fsm === 'PANNING') {
      cam.panBy(dx, dy);
      return;
    }

    if (sess.fsm === 'DRAGGING_REL_CTRL' && this.draggingRel) {
      const totalDx = (e.clientX - this.startClientX) / cam.scale;
      const totalDy = (e.clientY - this.startClientY) / cam.scale;
      const nextCtrl: RelCtrlOffset = { ...this.draggingRel.baseCtrl };
      if (this.draggingRel.handle === 1) {
        nextCtrl.c1x = (this.draggingRel.baseCtrl.c1x ?? 0) + totalDx;
        nextCtrl.c1y = (this.draggingRel.baseCtrl.c1y ?? 0) + totalDy;
      } else {
        nextCtrl.c2x = (this.draggingRel.baseCtrl.c2x ?? 0) + totalDx;
        nextCtrl.c2y = (this.draggingRel.baseCtrl.c2y ?? 0) + totalDy;
      }
      const rel = this.store.doc.relationships[this.draggingRel.relId];
      if (rel) {
        rel.ctrl_json = JSON.stringify(nextCtrl);
        spatial.rebuild(layout, this.store.doc);
        this.store.emitRender();
      }
      return;
    }

    if (sess.fsm === 'MARQUEE_SELECT' && sess.marqueeRect) {
      this.store.updateSession((s) => {
        if (!s.marqueeRect) return;
        s.marqueeRect.currentX = world.x;
        s.marqueeRect.currentY = world.y;
      });
      return;
    }

    // Start node drag once pointer moves > 4px
    if (this.pointerButton === 0 && this.pendingDragIds.length > 0 && sess.fsm !== 'DRAGGING_NODE') {
      if (Math.hypot(e.clientX - this.startClientX, e.clientY - this.startClientY) > 4) {
        this.store.updateSession((s) => {
          s.fsm = 'DRAGGING_NODE';
          s.dragPreview = {
            dragNodeIds: this.pendingDragIds,
            pointerWorldX: world.x,
            pointerWorldY: world.y,
            targetNodeId: null,
            position: null,
            targetSide: null,
          };
        });
      }
    }

    if (this.store.session.fsm === 'DRAGGING_NODE' && this.store.session.dragPreview) {
      const hit = spatial.hitTest(world.x, world.y, cam.scale, layout, null, () => 0, () => false);
      const hoveredBox = hit.kind === 'node' ? hit.box : null;
      const drop = computeDropTarget(
        this.store,
        layout,
        this.store.session.dragPreview.dragNodeIds,
        world.x,
        world.y,
        hoveredBox,
      );

      // Auto temp-expand collapsed node when hovering 'inside' during drag
      if (drop?.position === 'inside' && hoveredBox?.isCollapsed) {
        if (this.hoverExpandNodeId !== drop.targetNodeId) {
          this.clearHoverExpandTimer();
          this.hoverExpandNodeId = drop.targetNodeId;
          const targetId = drop.targetNodeId;
          this.hoverExpandTimer = window.setTimeout(() => {
            this.store.updateSession((s) => {
              s.tempExpandedIds.add(targetId);
            }, true);
          }, 500);
        }
      } else {
        this.clearHoverExpandTimer();
      }

      this.store.updateSession((s) => {
        if (!s.dragPreview) return;
        s.dragPreview.pointerWorldX = world.x;
        s.dragPreview.pointerWorldY = world.y;
        s.dragPreview.targetNodeId = drop?.targetNodeId ?? null;
        s.dragPreview.position = drop?.position ?? null;
        s.dragPreview.targetSide = drop?.targetSide ?? null;
      });
    }
  }

  public handlePointerUp(): void {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    this.clearHoverExpandTimer();
    const sess = this.store.session;
    const layout = this.cb.getLayout();
    const spatial = this.cb.getSpatial();

    if (sess.fsm === 'DRAGGING_REL_CTRL' && this.draggingRel) {
      const relId = this.draggingRel.relId;
      const finalCtrl = this.store.doc.relationships[relId]?.ctrl_json ?? '{}';
      const baseStr = JSON.stringify(this.draggingRel.baseCtrl);
      // Restore base then commit via Immer so Undo/Redo & Sync capture it cleanly
      const rel = this.store.doc.relationships[relId];
      if (rel) rel.ctrl_json = baseStr;
      updateRelationship(this.store, relId, { ctrl_json: finalCtrl });
      this.draggingRel = null;
      this.store.updateSession((s) => {
        s.fsm = 'IDLE_NAV';
      });
      return;
    }

    if (sess.fsm === 'MARQUEE_SELECT' && sess.marqueeRect) {
      const r = sess.marqueeRect;
      const minX = Math.min(r.startX, r.currentX);
      const minY = Math.min(r.startY, r.currentY);
      const maxX = Math.max(r.startX, r.currentX);
      const maxY = Math.max(r.startY, r.currentY);
      const ids =
        Math.hypot(maxX - minX, maxY - minY) > 4
          ? spatial.queryRectNodes(minX, minY, maxX, maxY, layout)
          : [];
      const additive = this.marqueeAdditive;
      this.marqueeAdditive = false;
      this.store.updateSession((s) => {
        s.marqueeRect = null;
        if (ids.length > 0) {
          if (additive) {
            for (const id of ids) s.selectedNodeIds.add(id);
            s.primaryNodeId = ids[ids.length - 1];
          } else {
            s.selectedNodeIds = new Set(ids);
            s.primaryNodeId = ids[0];
          }
          s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
        } else {
          s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
        }
      });
      return;
    }

    if (sess.fsm === 'DRAGGING_NODE' && sess.dragPreview) {
      const dp = sess.dragPreview;
      this.store.updateSession((s) => {
        s.dragPreview = null;
        s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
      });
      if (dp.targetNodeId && dp.position) {
        executeNodeDrop(this.store, dp.dragNodeIds, {
          targetNodeId: dp.targetNodeId,
          position: dp.position,
          targetSide: dp.targetSide,
        });
      }
      return;
    }

    if (sess.fsm === 'PANNING') {
      const wasBlankClick =
        this.blankPanClick &&
        Math.hypot(this.lastClientX - this.startClientX, this.lastClientY - this.startClientY) <= 4;
      this.blankPanClick = false;
      this.store.updateSession((s) => {
        if (wasBlankClick) {
          s.selectedNodeIds.clear();
          s.primaryNodeId = null;
        }
        s.fsm = s.selectedNodeIds.size > 1 ? 'MULTI_SELECT' : 'IDLE_NAV';
      });
    }
    this.pendingDragIds = [];
  }

  public handleDoubleClick(e: MouseEvent, canvasRect: DOMRect): void {
    if (this.store.session.review.active || this.store.session.cram.active) return;
    const cam = this.cb.getCamera();
    const world = cam.screenToWorld(e.clientX - canvasRect.left, e.clientY - canvasRect.top);
    const hit = this.cb
      .getSpatial()
      .hitTest(world.x, world.y, cam.scale, this.cb.getLayout(), this.store.session.selectedRelationshipId, () => 0, () => false);
    if (hit.kind === 'node') {
      this.cb.onEnterEdit(hit.nodeId);
    } else if (hit.kind === 'relationship') {
      const rel = this.store.doc.relationships[hit.relId];
      if (!rel) return;
      const next = window.prompt('编辑联系线标注文本：', rel.label);
      if (next !== null) updateRelationship(this.store, rel.id, { label: next.trim() });
    } else if (hit.kind === 'boundary') {
      const b = this.store.doc.boundaries[hit.boundaryId];
      if (!b) return;
      const next = window.prompt('编辑外框标题：', b.label);
      if (next !== null) updateBoundaryLabel(this.store, b.id, next.trim());
    }
  }

  public handleWheel(e: WheelEvent, canvasRect: DOMRect): void {
    e.preventDefault();
    const cam = this.cb.getCamera();
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0022);
      cam.zoomAt(e.clientX - canvasRect.left, e.clientY - canvasRect.top, factor);
    } else if (Math.abs(e.deltaX) > 0 || e.shiftKey) {
      const dx = e.shiftKey ? -e.deltaY : -e.deltaX;
      const dy = e.shiftKey ? 0 : -e.deltaY;
      cam.panBy(dx, dy);
    } else {
      // Standard mouse wheel zooms cleanly around cursor (like XMind / Figma)
      const factor = Math.exp(-e.deltaY * 0.0014);
      cam.zoomAt(e.clientX - canvasRect.left, e.clientY - canvasRect.top, factor);
    }
  }
}
