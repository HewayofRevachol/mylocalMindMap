import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Camera } from '../core/camera';
import { addChildNode, getAncestorIds, updateNodeContent } from '../core/commands';
import { InputFSM } from '../core/inputFSM';
import { computeLayout, type LayoutResult } from '../core/layout';
import { CanvasRenderer } from '../core/renderer';
import { createPlainContent } from '../core/schema';
import { SpatialIndex } from '../core/spatial';
import type { MindMapStore } from '../core/store';
import { TextLayoutCache } from '../core/textLayout';
import { InlineEditor } from './InlineEditor';

export interface CanvasHostHandle {
  fitToContent: (animate?: boolean) => void;
  jumpToNodeWithTempExpand: (nodeId: string, minScale?: number) => void;
  focusNodeGroupWithTempExpand: (parentId: string, itemNodeIds: string[]) => void;
  enterEdit: (nodeId: string) => void;
  getPlainText: (nodeId: string) => string;
  getHudStats: () => { nodeCount: number; visibleCount: number; frameMs: number; scale: number };
}

export interface CanvasHostProps {
  store: MindMapStore;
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

interface EditOverlayInfo {
  nodeId: string;
  contentJson: string;
  screenX: number;
  screenY: number;
  worldWidth: number;
  worldHeight: number;
  paddingX: number;
  paddingY: number;
  fontSize: number;
  lineHeight: number;
  borderRadius: number;
  scale: number;
  isRoot: boolean;
  isSummaryRoot: boolean;
  autofocusMode: 'all' | 'end';
}

export const CanvasHost = forwardRef<CanvasHostHandle, CanvasHostProps>(function CanvasHost(props, ref) {
  const { store } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imeProxyRef = useRef<HTMLTextAreaElement | null>(null);
  const imeComposingRef = useRef(false);
  const propsRef = useRef(props);
  propsRef.current = props;

  const textCacheRef = useRef<TextLayoutCache>(new TextLayoutCache());
  const spatialRef = useRef<SpatialIndex>(new SpatialIndex());
  const layoutRef = useRef<LayoutResult>({
    nodeBoxes: new Map(),
    edges: [],
    boundaries: [],
    summaryBrackets: [],
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  });
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const cameraRef = useRef<Camera | null>(null);
  const fsmRef = useRef<InputFSM | null>(null);
  const rafRef = useRef<number | null>(null);

  const [editInfo, setEditInfo] = useState<EditOverlayInfo | null>(null);
  const [imeComposeBox, setImeComposeBox] = useState<EditOverlayInfo | null>(null);
  const [hud, setHud] = useState({ nodeCount: 1, visibleCount: 1, frameMs: 0, scale: 1 });

  const focusImeProxy = () => {
    requestAnimationFrame(() => {
      const el = imeProxyRef.current;
      if (!el || store.session.fsm === 'TEXT_EDITING') return;
      const pid = store.session.primaryNodeId;
      const box = pid ? layoutRef.current.nodeBoxes.get(pid) : null;
      const cam = cameraRef.current;
      if (box && cam) {
        const pos = cam.worldToScreen(box.x, box.y);
        el.style.left = `${Math.max(0, Math.round(pos.x))}px`;
        el.style.top = `${Math.max(0, Math.round(pos.y))}px`;
      }
      el.focus({ preventScroll: true });
    });
  };

  const scheduleRender = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const renderer = rendererRef.current;
      const cam = cameraRef.current;
      if (!renderer || !cam) return;
      renderer.render(store, layoutRef.current, spatialRef.current, cam);
      const proxy = imeProxyRef.current;
      if (proxy && !imeComposingRef.current && store.session.fsm !== 'TEXT_EDITING') {
        const pid = store.session.primaryNodeId;
        const pbox = pid ? layoutRef.current.nodeBoxes.get(pid) : null;
        if (pbox) {
          const ppos = cam.worldToScreen(pbox.x, pbox.y);
          proxy.style.left = `${Math.max(0, Math.round(ppos.x))}px`;
          proxy.style.top = `${Math.max(0, Math.round(ppos.y))}px`;
        }
      }
      setHud({
        nodeCount: layoutRef.current.nodeBoxes.size,
        visibleCount: renderer.lastVisibleCount,
        frameMs: Math.round(renderer.lastFrameMs * 10) / 10,
        scale: Math.round(cam.scale * 100),
      });
    });
  };

  const recomputeLayout = () => {
    const next = computeLayout(store.doc, store.indices, store.session, textCacheRef.current);
    layoutRef.current = next;
    spatialRef.current.rebuild(next, store.doc);
    scheduleRender();
  };

  const buildOverlayGeometry = (
    nodeId: string,
    contentJson: string,
    autofocusMode: 'all' | 'end',
  ): EditOverlayInfo | null => {
    const node = store.doc.nodes[nodeId];
    const cam = cameraRef.current;
    const canvas = canvasRef.current;
    if (!node || node.deleted_at !== null || !cam || !canvas) return null;
    const box = layoutRef.current.nodeBoxes.get(nodeId);
    if (!box) return null;

    // Only pan if node is outside viewport — NEVER change cam.scale (no node enlargement)
    const tl = cam.worldToScreen(box.x, box.y);
    const br = cam.worldToScreen(box.x + box.width, box.y + box.height);
    if (tl.x < 16 || tl.y < 16 || br.x > canvas.clientWidth - 16 || br.y > canvas.clientHeight - 16) {
      cam.centerOnRect(box, canvas.clientWidth, canvas.clientHeight, undefined, false);
    }

    const pos = cam.worldToScreen(box.x, box.y);
    const isSummaryRoot = node.node_role === 'summary_root';
    const isRoot = nodeId === store.doc.map.root_id && !isSummaryRoot;
    return {
      nodeId,
      contentJson,
      screenX: pos.x,
      screenY: pos.y,
      worldWidth: box.width,
      worldHeight: box.height,
      paddingX: box.metrics.paddingX,
      paddingY: box.metrics.paddingY,
      fontSize: box.metrics.fontSize,
      lineHeight: box.metrics.lineHeight,
      borderRadius: isRoot ? 12 : isSummaryRoot ? 10 : 8,
      scale: cam.scale,
      isRoot,
      isSummaryRoot,
      autofocusMode,
    };
  };

  const openEditorForNode = (
    nodeId: string,
    opts?: { replaceText?: string; selectAll?: boolean },
  ) => {
    const node = store.doc.nodes[nodeId];
    if (!node || node.deleted_at !== null) return;

    const ancestors = getAncestorIds(store.doc, nodeId);
    let expandedAny = false;
    for (const aid of ancestors) {
      if (store.doc.nodes[aid]?.collapsed === 1 && !store.session.tempExpandedIds.has(aid)) {
        store.session.tempExpandedIds.add(aid);
        expandedAny = true;
      }
    }
    if (expandedAny) recomputeLayout();

    const contentJson =
      opts?.replaceText !== undefined ? createPlainContent(opts.replaceText) : node.content_json;
    const autofocusMode: 'all' | 'end' =
      opts?.replaceText !== undefined ? 'end' : opts?.selectAll ? 'all' : 'end';
    const info = buildOverlayGeometry(nodeId, contentJson, autofocusMode);
    if (!info) return;

    store.updateSession((s) => {
      s.selectedNodeIds = new Set([nodeId]);
      s.primaryNodeId = nodeId;
      s.editingNodeId = nodeId;
      s.fsm = 'TEXT_EDITING';
    });
    setEditInfo(info);
  };

  useImperativeHandle(ref, () => ({
    fitToContent(animate = true) {
      const cam = cameraRef.current;
      const canvas = canvasRef.current;
      if (!cam || !canvas) return;
      cam.fitToBounds(layoutRef.current.bounds, canvas.clientWidth, canvas.clientHeight, 80, animate);
    },
    jumpToNodeWithTempExpand(nodeId: string, minScale = 0.85) {
      const ancestors = getAncestorIds(store.doc, nodeId);
      let changed = false;
      for (const aid of ancestors) {
        if (store.doc.nodes[aid]?.collapsed === 1 && !store.session.tempExpandedIds.has(aid)) {
          store.session.tempExpandedIds.add(aid);
          changed = true;
        }
      }
      if (changed) recomputeLayout();
      const box = layoutRef.current.nodeBoxes.get(nodeId);
      const cam = cameraRef.current;
      const canvas = canvasRef.current;
      if (box && cam && canvas) {
        store.updateSession((s) => {
          s.selectedNodeIds = new Set([nodeId]);
          s.primaryNodeId = nodeId;
        });
        cam.centerOnRect(box, canvas.clientWidth, canvas.clientHeight, minScale, true);
      }
    },
    focusNodeGroupWithTempExpand(parentId: string, itemNodeIds: string[]) {
      const toExpand = [parentId, ...getAncestorIds(store.doc, parentId)];
      let changed = false;
      for (const nid of toExpand) {
        if (store.doc.nodes[nid]?.collapsed === 1 && !store.session.tempExpandedIds.has(nid)) {
          store.session.tempExpandedIds.add(nid);
          changed = true;
        }
      }
      if (changed) recomputeLayout();
      const cam = cameraRef.current;
      const canvas = canvasRef.current;
      if (!cam || !canvas) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of [parentId, ...itemNodeIds]) {
        const b = layoutRef.current.nodeBoxes.get(id);
        if (!b) continue;
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.width);
        maxY = Math.max(maxY, b.y + b.height);
      }
      if (!Number.isFinite(minX)) return;
      cam.fitToBounds({ minX, minY, maxX, maxY }, canvas.clientWidth, canvas.clientHeight, 130, true);
    },
    enterEdit(nodeId: string) {
      openEditorForNode(nodeId);
    },
    getPlainText(nodeId: string) {
      const node = store.doc.nodes[nodeId];
      return node ? textCacheRef.current.getPlainText(node) : '';
    },
    getHudStats() {
      return {
        nodeCount: layoutRef.current.nodeBoxes.size,
        visibleCount: rendererRef.current?.lastVisibleCount ?? 0,
        frameMs: rendererRef.current?.lastFrameMs ?? 0,
        scale: cameraRef.current?.scale ?? 1,
      };
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new CanvasRenderer(canvas);
    const cam = new Camera(() => scheduleRender());
    rendererRef.current = renderer;
    cameraRef.current = cam;

    const fsm = new InputFSM(store, {
      getLayout: () => layoutRef.current,
      getSpatial: () => spatialRef.current,
      getCamera: () => cam,
      getCanvasSize: () => ({ width: canvas.clientWidth, height: canvas.clientHeight }),
      onEnterEdit: (nid, opts) => openEditorForNode(nid, opts),
      onOpenLinkDrawer: (nid) => propsRef.current.onOpenLinkDrawer(nid),
      onToggleLinkDrawer: () => propsRef.current.onToggleLinkDrawer(),
      onNotify: (msg) => propsRef.current.onNotify(msg),
      onOpenSearch: () => propsRef.current.onOpenSearch(),
      onReviewReveal: () => propsRef.current.onReviewReveal(),
      onReviewRate: (r) => propsRef.current.onReviewRate(r),
      onReviewUndo: () => propsRef.current.onReviewUndo(),
      onReviewExit: () => propsRef.current.onReviewExit(),
      onCramRevealNext: () => propsRef.current.onCramRevealNext(),
      onCramRevealAll: () => propsRef.current.onCramRevealAll(),
      onCramToggleHint: () => propsRef.current.onCramToggleHint(),
      onCramRate: (r) => propsRef.current.onCramRate(r),
      onCramUndo: () => propsRef.current.onCramUndo(),
      onCramExit: () => propsRef.current.onCramExit(),
    });
    fsmRef.current = fsm;

    recomputeLayout();
    cam.fitToBounds(layoutRef.current.bounds, canvas.clientWidth, canvas.clientHeight, 90, false);
    focusImeProxy();

    const unsubLayout = store.onLayout(() => recomputeLayout());
    const unsubRender = store.onRender(() => scheduleRender());

    const onResize = () => scheduleRender();
    const onKeyDown = (e: KeyboardEvent) => fsm.handleKeyDown(e);
    const onKeyUp = (e: KeyboardEvent) => fsm.handleKeyUp(e);
    const onPointerDown = (e: PointerEvent) => {
      fsm.handlePointerDown(e, canvas.getBoundingClientRect());
      if (store.session.fsm !== 'TEXT_EDITING') focusImeProxy();
    };
    const onPointerMove = (e: PointerEvent) => fsm.handlePointerMove(e, canvas.getBoundingClientRect());
    const onPointerUp = () => fsm.handlePointerUp();
    const onDblClick = (e: MouseEvent) => fsm.handleDoubleClick(e, canvas.getBoundingClientRect());
    const onWheel = (e: WheelEvent) => fsm.handleWheel(e, canvas.getBoundingClientRect());
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);

    return () => {
      unsubLayout();
      unsubRender();
      fsm.destroy();
      cam.cancelAnimation();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  const cursor =
    store.session.fsm === 'PANNING'
      ? 'grabbing'
      : store.session.fsm === 'SPACE_PAN_READY'
        ? 'grab'
        : store.session.creatingRelationshipFrom
          ? 'crosshair'
          : 'default';

  return (
    <div className="canvas-stage">
      <canvas ref={canvasRef} className="canvas-el" style={{ cursor }} />
      <textarea
        ref={imeProxyRef}
        data-ime-proxy="true"
        aria-hidden="true"
        tabIndex={-1}
        className={imeComposeBox ? 'ime-proxy-composing' : 'ime-proxy-idle'}
        style={
          imeComposeBox
            ? {
                left: imeComposeBox.screenX,
                top: imeComposeBox.screenY,
                width: Math.max(imeComposeBox.worldWidth, 160),
                minHeight: imeComposeBox.worldHeight,
                padding: `${imeComposeBox.paddingY}px ${imeComposeBox.paddingX}px`,
                fontSize: `${imeComposeBox.fontSize}px`,
                lineHeight: `${imeComposeBox.lineHeight}px`,
                fontWeight: imeComposeBox.isRoot ? 700 : 400,
                borderRadius: `${imeComposeBox.borderRadius}px`,
                background: imeComposeBox.isRoot ? '#0f172a' : imeComposeBox.isSummaryRoot ? '#f0fdfa' : '#ffffff',
                color: imeComposeBox.isRoot ? '#f8fafc' : '#1e293b',
                transform: `scale(${imeComposeBox.scale})`,
              }
            : undefined
        }
        onCompositionStart={() => {
          const sess = store.session;
          if (sess.review.active || sess.cram.active || sess.fsm === 'TEXT_EDITING' || !sess.primaryNodeId) return;
          const info = buildOverlayGeometry(sess.primaryNodeId, createPlainContent(''), 'end');
          if (!info) return;
          imeComposingRef.current = true;
          store.updateSession((s) => {
            s.editingNodeId = info.nodeId;
          });
          setImeComposeBox(info);
        }}
        onCompositionEnd={(e) => {
          const text = e.currentTarget.value;
          e.currentTarget.value = '';
          const nid = imeComposeBox?.nodeId ?? store.session.primaryNodeId;
          imeComposingRef.current = false;
          setImeComposeBox(null);
          if (nid && text.length > 0) {
            openEditorForNode(nid, { replaceText: text });
          } else {
            store.updateSession((s) => {
              s.editingNodeId = null;
            });
          }
        }}
        onChange={(e) => {
          if (imeComposingRef.current) return;
          const text = e.currentTarget.value;
          e.currentTarget.value = '';
          const sess = store.session;
          if (
            text.length > 0 &&
            !sess.review.active &&
            !sess.cram.active &&
            sess.primaryNodeId &&
            (sess.fsm === 'IDLE_NAV' || sess.fsm === 'MULTI_SELECT')
          ) {
            openEditorForNode(sess.primaryNodeId, { replaceText: text });
          }
        }}
      />
      {editInfo && (
        <InlineEditor
          nodeId={editInfo.nodeId}
          initialContentJson={editInfo.contentJson}
          screenX={editInfo.screenX}
          screenY={editInfo.screenY}
          worldWidth={editInfo.worldWidth}
          worldHeight={editInfo.worldHeight}
          paddingX={editInfo.paddingX}
          paddingY={editInfo.paddingY}
          fontSize={editInfo.fontSize}
          lineHeight={editInfo.lineHeight}
          borderRadius={editInfo.borderRadius}
          scale={editInfo.scale}
          isRoot={editInfo.isRoot}
          isSummaryRoot={editInfo.isSummaryRoot}
          autofocusMode={editInfo.autofocusMode}
          onCommit={(json, addChildAfter) => {
            const targetId = editInfo.nodeId;
            setEditInfo(null);
            store.updateSession((s) => {
              s.editingNodeId = null;
              s.fsm = 'IDLE_NAV';
            });
            updateNodeContent(store, targetId, json);
            if (addChildAfter) {
              const childId = addChildNode(store, targetId);
              if (childId) setTimeout(() => openEditorForNode(childId, { selectAll: true }), 0);
            } else {
              focusImeProxy();
            }
          }}
          onCancel={() => {
            setEditInfo(null);
            store.updateSession((s) => {
              s.editingNodeId = null;
              s.fsm = 'IDLE_NAV';
            });
            focusImeProxy();
          }}
        />
      )}
      <div className="status-hud">
        <span>可见节点: {hud.nodeCount}</span>
        <span>视口图元: {hud.visibleCount}</span>
        <span>帧耗时: {hud.frameMs} ms</span>
        <span>缩放: {hud.scale}%</span>
      </div>
    </div>
  );
});
