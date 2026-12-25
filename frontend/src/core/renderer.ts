import type { Camera } from './camera';
import { getActiveTestItemIds, isItemMastered } from './cram';
import type { BoundaryBox, LayoutResult, NodeBox, SummaryBracketBox, TreeEdge } from './layout';
import type { MindMapStore } from './store';
import type { ComputedRelationshipCurve, SpatialIndex } from './spatial';
import { buildFontString } from './textLayout';

const MASTERY_COLORS: Record<number, string> = {
  1: '#ef4444', // 未掌握
  2: '#f59e0b', // 模糊
  3: '#10b981', // 已掌握
};

const BRANCH_PALETTE = [
  '#3b82f6',
  '#8b5cf6',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
];

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  public lastFrameMs = 0;
  public lastVisibleCount = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
  }

  public render(
    store: MindMapStore,
    layout: LayoutResult,
    spatial: SpatialIndex,
    camera: Camera,
  ): void {
    const t0 = performance.now();
    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 0. Canvas background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    this.drawGridDots(ctx, width, height, camera);

    // World space transform
    ctx.translate(camera.x, camera.y);
    ctx.scale(camera.scale, camera.scale);

    const viewBounds = camera.getViewportWorldBounds(width, height, 100);
    const visible = spatial.queryViewport(viewBounds);
    this.lastVisibleCount = visible.length;

    const visBoundaries: BoundaryBox[] = [];
    const visEdges: TreeEdge[] = [];
    const visSummaries: SummaryBracketBox[] = [];
    const visNodes: NodeBox[] = [];
    const visRels: ComputedRelationshipCurve[] = [];

    for (const item of visible) {
      if (item.kind === 'boundary') {
        const b = spatial.boundaryMap.get(item.id);
        if (b) visBoundaries.push(b);
      } else if (item.kind === 'edge') {
        const e = spatial.edgeMap.get(item.id);
        if (e) visEdges.push(e);
      } else if (item.kind === 'summary') {
        const s = spatial.summaryMap.get(item.id);
        if (s) visSummaries.push(s);
      } else if (item.kind === 'node') {
        const n = layout.nodeBoxes.get(item.id);
        if (n) visNodes.push(n);
      } else if (item.kind === 'relationship') {
        const c = spatial.curves.get(item.id);
        if (c) visRels.push(c);
      }
    }

    const scale = camera.scale;
    const lod: 0 | 1 | 2 = scale >= 0.45 ? 2 : scale >= 0.2 ? 1 : 0;

    // 1. Boundaries (outermost first)
    visBoundaries.sort((a, b) => b.depth - a.depth);
    for (const b of visBoundaries) {
      this.drawBoundary(ctx, b, store.session.selectedBoundaryId === b.boundaryId, lod);
    }

    // 2. Tree edges & summary curly brackets
    for (const e of visEdges) {
      this.drawTreeEdge(ctx, e, lod);
    }
    for (const s of visSummaries) {
      this.drawSummaryBracket(ctx, s);
    }

    // 3. Nodes, Rich Text / Recall Masks, Badges
    const rev = store.session.review;
    const reviewFocusId =
      rev.active && rev.queue[rev.currentIndex] ? rev.queue[rev.currentIndex].card.node_id : null;

    for (const box of visNodes) {
      const entity = store.doc.nodes[box.nodeId];
      if (!entity) continue;
      this.drawNode(ctx, store, box, entity.node_role === 'summary_root', lod, reviewFocusId);
    }

    // 4. Cross-node Relationships
    for (const curve of visRels) {
      this.drawRelationship(ctx, curve, store.session.selectedRelationshipId === curve.rel.id, lod);
    }

    // 5. Drag preview & Marquee selection
    if (store.session.dragPreview) {
      this.drawDragPreview(ctx, store, layout);
    }
    if (store.session.marqueeRect) {
      this.drawMarquee(ctx, store.session.marqueeRect);
    }

    ctx.restore();
    this.lastFrameMs = performance.now() - t0;
  }

  private drawGridDots(ctx: CanvasRenderingContext2D, w: number, h: number, camera: Camera): void {
    if (camera.scale < 0.35) return;
    const step = 28 * camera.scale;
    const offX = ((camera.x % step) + step) % step;
    const offY = ((camera.y % step) + step) % step;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    for (let x = offX; x < w; x += step) {
      for (let y = offY; y < h; y += step) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }
  }

  private drawBoundary(ctx: CanvasRenderingContext2D, b: BoundaryBox, selected: boolean, lod: 0 | 1 | 2): void {
    ctx.save();
    roundedRect(ctx, b.x, b.y, b.width, b.height, 12);
    ctx.fillStyle = selected ? 'rgba(59, 130, 246, 0.11)' : 'rgba(99, 102, 241, 0.06)';
    ctx.fill();
    ctx.lineWidth = selected ? 2.2 : 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = selected ? '#2563eb' : '#6366f1';
    ctx.stroke();
    ctx.setLineDash([]);

    if (lod >= 1 && b.label) {
      ctx.font = buildFontString(11, true, false, false);
      const tw = ctx.measureText(b.label).width + 14;
      roundedRect(ctx, b.x + 10, b.y - 10, tw, 20, 6);
      ctx.fillStyle = selected ? '#2563eb' : '#6366f1';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, b.x + 17, b.y);
    }
    ctx.restore();
  }

  private drawTreeEdge(ctx: CanvasRenderingContext2D, e: TreeEdge, lod: 0 | 1 | 2): void {
    ctx.save();
    const dx = Math.abs(e.toX - e.fromX) * 0.5;
    ctx.beginPath();
    ctx.moveTo(e.fromX, e.fromY);
    if (lod === 0) {
      ctx.lineTo(e.toX, e.toY);
    } else {
      ctx.bezierCurveTo(
        e.fromX + e.direction * dx,
        e.fromY,
        e.toX - e.direction * dx,
        e.toY,
        e.toX,
        e.toY,
      );
    }
    ctx.strokeStyle = e.depth === 1 ? '#64748b' : '#94a3b8';
    ctx.lineWidth = e.depth === 1 ? 2.2 : 1.6;
    ctx.stroke();
    ctx.restore();
  }

  private drawSummaryBracket(ctx: CanvasRenderingContext2D, s: SummaryBracketBox): void {
    ctx.save();
    const midX = (s.bracketX + s.tipX) / 2;
    ctx.beginPath();
    ctx.moveTo(s.bracketX, s.topY);
    ctx.quadraticCurveTo(midX, s.topY, midX, s.topY + Math.min(14, (s.midY - s.topY) * 0.5));
    ctx.lineTo(midX, s.midY - Math.min(10, (s.midY - s.topY) * 0.3));
    ctx.quadraticCurveTo(midX, s.midY, s.tipX, s.midY);
    ctx.quadraticCurveTo(midX, s.midY, midX, s.midY + Math.min(10, (s.bottomY - s.midY) * 0.3));
    ctx.lineTo(midX, s.bottomY - Math.min(14, (s.bottomY - s.midY) * 0.5));
    ctx.quadraticCurveTo(midX, s.bottomY, s.bracketX, s.bottomY);
    ctx.strokeStyle = '#0d9488';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private shouldMaskNode(store: MindMapStore, nodeId: string, reviewFocusId: string | null): boolean {
    const node = store.doc.nodes[nodeId];
    if (!node || node.is_recall !== 1) return false;
    const { review, cram, maskMode, revealedRecallIds } = store.session;

    if (cram.active) {
      if (cram.ancestorsRevealed.has(nodeId)) return false;
      const cur = cram.activeQueue[0];
      if (cur && cur.itemNodeIds.includes(nodeId)) {
        if (isItemMastered(cram, nodeId)) return false;
        return !cram.revealedItemIds.has(nodeId);
      }
      return true;
    }

    if (review.active) {
      if (review.ancestorsRevealed.has(nodeId)) return false;
      if (nodeId === reviewFocusId) return review.phase === 'QUESTION';
      return !revealedRecallIds.has(nodeId);
    }

    if (!maskMode) return false;
    return !revealedRecallIds.has(nodeId);
  }

  private drawNode(
    ctx: CanvasRenderingContext2D,
    store: MindMapStore,
    box: NodeBox,
    isSummaryRoot: boolean,
    lod: 0 | 1 | 2,
    reviewFocusId: string | null,
  ): void {
    const node = store.doc.nodes[box.nodeId];
    if (!node) return;
    const isRoot = box.depth === 0 && !isSummaryRoot;
    const isSelected = store.session.selectedNodeIds.has(box.nodeId);
    const isPrimary = store.session.primaryNodeId === box.nodeId;
    const isCut = store.session.cutNodeIds.has(box.nodeId);
    const isReviewFocus = box.nodeId === reviewFocusId;

    const cram = store.session.cram;
    const cramCur = cram.active ? cram.activeQueue[0] ?? null : null;
    const cramItemIdx = cramCur ? cramCur.itemNodeIds.indexOf(box.nodeId) : -1;
    const isCramStem = cramCur !== null && cramCur.parentId === box.nodeId;
    const isCramItem = cramItemIdx !== -1;
    const cramStat = isCramItem ? cram.itemStats[box.nodeId] : undefined;
    const isCramMastered = isCramItem && isItemMastered(cram, box.nodeId);
    const isCramRevealed = isCramItem && !isCramMastered && cram.revealedItemIds.has(box.nodeId);
    const isCramMarkedWrong = isCramRevealed && cram.markedWrongIds.has(box.nodeId);
    const isCramWeak = isCramItem && !isCramMastered && (cramStat?.missed ?? 0) > 0;
    const activeTestIds = cramCur ? getActiveTestItemIds(cram, cramCur) : [];
    const nextCramItemId = activeTestIds.find((id) => !cram.revealedItemIds.has(id)) ?? null;
    const isNextCramItem = isCramItem && box.nodeId === nextCramItemId;

    ctx.save();
    if (isCut) ctx.globalAlpha = 0.45;
    if (cramCur && !cram.focusNodeIds.has(box.nodeId)) ctx.globalAlpha *= 0.28;

    // LOD 0: ultra-fast silhouette rects
    if (lod === 0) {
      ctx.fillStyle = isRoot ? '#1e293b' : isSelected ? '#3b82f6' : '#cbd5e1';
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.restore();
      return;
    }

    const radius = isRoot ? 12 : isSummaryRoot ? 10 : 8;
    roundedRect(ctx, box.x, box.y, box.width, box.height, radius);

    if (isRoot) {
      ctx.fillStyle = '#0f172a';
    } else if (isSummaryRoot) {
      ctx.fillStyle = '#f0fdfa';
    } else if (box.depth === 1) {
      ctx.fillStyle = '#ffffff';
    } else {
      ctx.fillStyle = '#ffffff';
    }
    ctx.fill();

    // Border styling
    if (isCramMarkedWrong) {
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#ef4444';
      ctx.stroke();
    } else if (isReviewFocus || isNextCramItem) {
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = isCramWeak ? '#ea580c' : '#7c3aed';
      ctx.stroke();
    } else if (isCramStem) {
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#f59e0b';
      ctx.stroke();
    } else if (isCramMastered || isCramRevealed) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#10b981';
      ctx.stroke();
    } else if (isCramWeak) {
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#f97316';
      ctx.stroke();
    } else if (isSelected) {
      ctx.lineWidth = isPrimary ? 2.4 : 2;
      ctx.strokeStyle = '#2563eb';
      ctx.stroke();
    } else if (lod >= 2) {
      ctx.lineWidth = box.depth === 1 ? 1.8 : 1.1;
      if (isSummaryRoot) {
        ctx.strokeStyle = '#14b8a6';
      } else if (box.depth === 1) {
        const idx = Math.abs(box.nodeId.charCodeAt(0) + box.nodeId.charCodeAt(box.nodeId.length - 1)) % BRANCH_PALETTE.length;
        ctx.strokeStyle = BRANCH_PALETTE[idx];
      } else if (!isRoot) {
        ctx.strokeStyle = '#cbd5e1';
      }
      if (isCut) ctx.setLineDash([5, 3]);
      if (!isRoot) ctx.stroke();
      ctx.setLineDash([]);
    }

    // Text or Recall Mask (skip text while actively editing this node in overlay)
    const isEditingThis = store.session.editingNodeId === box.nodeId;
    const masked = this.shouldMaskNode(store, box.nodeId, reviewFocusId);
    if (isEditingThis) {
      // Overlay editor renders text at 1:1 scale on top of the node
    } else if (masked && isCramItem && lod >= 2) {
      this.drawCramItemMask(ctx, box, cramItemIdx, isNextCramItem, isCramWeak, cram.hintActive, cram.maskStyle);
    } else if (masked) {
      this.drawRecallMask(ctx, box, isReviewFocus);
    } else if (lod === 1) {
      ctx.fillStyle = isRoot ? '#f8fafc' : '#334155';
      ctx.font = buildFontString(box.metrics.fontSize, isRoot, false, false);
      ctx.textBaseline = 'middle';
      const firstLine = box.metrics.plainText.split('\n')[0] || '';
      const truncated = firstLine.length > 26 ? firstLine.slice(0, 25) + '…' : firstLine;
      ctx.fillText(truncated, box.x + box.metrics.paddingX, box.y + box.height / 2);
    } else {
      this.drawRichText(ctx, box, isRoot);
    }

    if (lod >= 2) {
      this.drawNodeBadges(ctx, store, box, node.is_recall === 1, node.mastery);
      if (isCramItem) {
        this.drawCramItemPill(
          ctx,
          box,
          isCramMastered,
          isCramMarkedWrong,
          isCramRevealed,
          isCramWeak,
          cramStat?.streak ?? 0,
          cram.targetStreak,
        );
      }
    }

    ctx.restore();
  }

  private drawRecallMask(ctx: CanvasRenderingContext2D, box: NodeBox, isReviewFocus: boolean): void {
    const padX = box.metrics.paddingX - 4;
    const padY = box.metrics.paddingY - 2;
    const rx = box.x + padX;
    const ry = box.y + padY;
    const rw = Math.max(24, box.width - padX * 2);
    const rh = Math.max(18, box.height - padY * 2);

    roundedRect(ctx, rx, ry, rw, rh, 6);
    ctx.fillStyle = isReviewFocus ? '#ede9fe' : '#e2e8f0';
    ctx.fill();
    ctx.strokeStyle = isReviewFocus ? '#8b5cf6' : '#94a3b8';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = isReviewFocus ? '#6d28d9' : '#475569';
    ctx.font = buildFontString(11.5, true, false, false);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isReviewFocus ? '按 Space 揭示答案' : '点击 / Space 揭示', rx + rw / 2, ry + rh / 2);
    ctx.textAlign = 'left';
  }

  private drawCramItemPill(
    ctx: CanvasRenderingContext2D,
    box: NodeBox,
    mastered: boolean,
    markedWrong: boolean,
    revealed: boolean,
    weak: boolean,
    streak: number,
    targetStreak: number,
  ): void {
    let label = '';
    let bg = '#64748b';
    if (mastered) {
      label = '✓ 已达标';
      bg = '#10b981';
    } else if (markedWrong) {
      label = '✗ 没记住 · 下轮加强';
      bg = '#ef4444';
    } else if (revealed) {
      label = weak ? `🔥 加强 (${streak}/${targetStreak}) · 点/X标错` : `${streak}/${targetStreak} · 点/X标错`;
      bg = weak ? '#ea580c' : '#059669';
    } else if (weak) {
      label = `🔥 易错加强 ${streak}/${targetStreak}`;
      bg = '#ea580c';
    } else if (streak > 0) {
      label = `${streak}/${targetStreak}`;
      bg = '#6366f1';
    }
    if (!label) return;
    ctx.font = buildFontString(10, true, false, false);
    const w = ctx.measureText(label).width + 10;
    const px = box.x + box.width - w + 4;
    const py = box.y - 10;
    roundedRect(ctx, px, py, w, 16, 8);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + w / 2, py + 8.5);
    ctx.textAlign = 'left';
  }

  private drawCramItemMask(
    ctx: CanvasRenderingContext2D,
    box: NodeBox,
    slotIdx: number,
    isNext: boolean,
    isWeak: boolean,
    hintActive: boolean,
    maskStyle: 'full' | 'cloze_bold',
  ): void {
    const m = box.metrics;
    const hasBold = m.lines.some((l) => l.segments.some((s) => s.bold && s.text.trim().length > 0));
    const showNonBoldFrame = (hintActive || maskStyle === 'cloze_bold') && hasBold;
    const showBoldFirstChar = hintActive && maskStyle === 'cloze_bold' && hasBold;

    // Show non-bold surrounding text as hint/frame, masking ONLY the bold key points!
    if (showNonBoldFrame) {
      const baseX = box.x + m.paddingX;
      const baseY = box.y + m.paddingY;
      ctx.textBaseline = 'middle';
      for (const line of m.lines) {
        const cy = baseY + line.y + m.lineHeight / 2;
        for (const seg of line.segments) {
          const sx = baseX + seg.x;
          if (seg.bold) {
            const bw = Math.max(18, seg.width);
            roundedRect(ctx, sx, baseY + line.y + 2, bw, m.lineHeight - 4, 4);
            ctx.fillStyle = isWeak ? '#ffedd5' : isNext ? '#ede9fe' : '#e2e8f0';
            ctx.fill();
            ctx.strokeStyle = isWeak ? '#f97316' : isNext ? '#8b5cf6' : '#94a3b8';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 2]);
            ctx.stroke();
            ctx.setLineDash([]);
            if (showBoldFirstChar && seg.text.trim().length > 0) {
              ctx.font = buildFontString(m.fontSize, true, seg.italic, seg.code);
              ctx.fillStyle = isWeak ? '#c2410c' : '#6d28d9';
              ctx.fillText(seg.text.trim()[0], sx + 3, cy);
            }
          } else {
            ctx.font = buildFontString(m.fontSize, false, seg.italic, seg.code);
            ctx.fillStyle = '#1e293b';
            ctx.fillText(seg.text, sx + (seg.code ? 3 : 0), cy);
          }
        }
      }
      return;
    }

    // Fallback hint when node has no bold segments at all
    if (hintActive && !hasBold) {
      const preview = m.plainText.replace(/\n/g, ' ').slice(0, 4) + '……';
      ctx.font = buildFontString(m.fontSize, false, false, false);
      ctx.fillStyle = '#475569';
      ctx.textBaseline = 'middle';
      ctx.fillText(`#${slotIdx + 1} ${preview}`, box.x + m.paddingX, box.y + box.height / 2);
      return;
    }

    // Full mask with slot number & weak-point emphasis
    const padX = m.paddingX - 4;
    const padY = m.paddingY - 2;
    const rx = box.x + padX;
    const ry = box.y + padY;
    const rw = Math.max(24, box.width - padX * 2);
    const rh = Math.max(18, box.height - padY * 2);
    roundedRect(ctx, rx, ry, rw, rh, 6);
    ctx.fillStyle = isWeak ? '#fff7ed' : isNext ? '#ede9fe' : '#f1f5f9';
    ctx.fill();
    ctx.strokeStyle = isWeak ? '#f97316' : isNext ? '#8b5cf6' : '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = isWeak ? '#c2410c' : isNext ? '#6d28d9' : '#64748b';
    ctx.font = buildFontString(11.5, isNext || isWeak, false, false);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tag = isWeak ? `#${slotIdx + 1} 🔥加强` : `#${slotIdx + 1}`;
    ctx.fillText(isNext ? `${tag} · Space 揭晓` : `${tag} · 待回忆`, rx + rw / 2, ry + rh / 2);
    ctx.textAlign = 'left';
  }

  private drawRichText(ctx: CanvasRenderingContext2D, box: NodeBox, isRoot: boolean): void {
    const m = box.metrics;
    const baseX = box.x + m.paddingX;
    const baseY = box.y + m.paddingY;
    ctx.textBaseline = 'middle';

    for (const line of m.lines) {
      const cy = baseY + line.y + m.lineHeight / 2;
      for (const seg of line.segments) {
        const sx = baseX + seg.x;
        if (seg.highlight) {
          ctx.fillStyle = seg.highlight;
          ctx.fillRect(sx - 1, baseY + line.y + 2, seg.width + 2, m.lineHeight - 4);
        }
        if (seg.code) {
          roundedRect(ctx, sx, baseY + line.y + 2, seg.width, m.lineHeight - 4, 4);
          ctx.fillStyle = isRoot ? 'rgba(255,255,255,0.16)' : '#f1f5f9';
          ctx.fill();
        }

        ctx.font = buildFontString(m.fontSize, seg.bold, seg.italic, seg.code);
        ctx.fillStyle = seg.code
          ? isRoot && !seg.highlight
            ? '#f8fafc'
            : '#be123c'
          : isRoot && !seg.highlight
            ? '#f8fafc'
            : '#1e293b';
        ctx.fillText(seg.text, sx + (seg.code ? 3 : 0), cy);

        if (seg.underline) {
          ctx.strokeStyle = ctx.fillStyle;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx, cy + m.fontSize * 0.48);
          ctx.lineTo(sx + seg.width, cy + m.fontSize * 0.48);
          ctx.stroke();
        }
        if (seg.strike) {
          ctx.strokeStyle = ctx.fillStyle;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(sx, cy);
          ctx.lineTo(sx + seg.width, cy);
          ctx.stroke();
        }
      }
    }
  }

  private drawNodeBadges(
    ctx: CanvasRenderingContext2D,
    store: MindMapStore,
    box: NodeBox,
    isRecall: boolean,
    mastery: number,
  ): void {
    // Mastery dot (left edge)
    if (mastery > 0 && MASTERY_COLORS[mastery]) {
      ctx.beginPath();
      ctx.arc(box.x + 6, box.y + 6, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = MASTERY_COLORS[mastery];
      ctx.fill();
    }

    // Recall indicator dot (bottom-left corner)
    if (isRecall) {
      ctx.beginPath();
      ctx.arc(box.x + 6, box.y + box.height - 6, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#8b5cf6';
      ctx.fill();
    }

    // External bi-link count badge (top-right corner: "⇄ N")
    const outCount = store.indices.outgoingLinks.get(box.nodeId)?.length ?? 0;
    const inCount = store.indices.incomingLinks.get(box.nodeId)?.length ?? 0;
    const totalLinks = outCount + inCount;
    if (totalLinks > 0) {
      const label = `⇄ ${totalLinks}`;
      ctx.font = buildFontString(10, true, false, false);
      const w = ctx.measureText(label).width + 10;
      const bx = box.x + box.width - w + 8;
      const by = box.y - 9;
      roundedRect(ctx, bx, by, w, 16, 8);
      ctx.fillStyle = '#0ea5e9';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + w / 2, by + 8.5);
      ctx.textAlign = 'left';
    }

    // Collapse / hidden descendant count badge
    const hasChildren = (store.indices.childrenByParent.get(box.nodeId)?.length ?? 0) > 0;
    if (box.depth > 0 && (box.isCollapsed || hasChildren)) {
      const cx = box.direction === 1 ? box.x + box.width + 10 : box.x - 10;
      const cy = box.y + box.height / 2;
      if (box.isCollapsed) {
        const text = `${box.hiddenDescendantCount}`;
        ctx.font = buildFontString(10, true, false, false);
        const bw = Math.max(18, ctx.measureText(text).width + 8);
        roundedRect(ctx, cx - bw / 2, cy - 9, bw, 18, 9);
        ctx.fillStyle = '#334155';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, cx, cy + 0.5);
        ctx.textAlign = 'left';
      } else if (store.session.hoverNodeId === box.nodeId || store.session.selectedNodeIds.has(box.nodeId)) {
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 3.5, cy);
        ctx.lineTo(cx + 3.5, cy);
        ctx.stroke();
      }
    }
  }

  private drawRelationship(
    ctx: CanvasRenderingContext2D,
    c: ComputedRelationshipCurve,
    selected: boolean,
    lod: 0 | 1 | 2,
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(c.x0, c.y0);
    ctx.bezierCurveTo(c.cx1, c.cy1, c.cx2, c.cy2, c.x3, c.y3);
    ctx.strokeStyle = selected ? '#ea580c' : '#f97316';
    ctx.lineWidth = selected ? 2.6 : 1.9;
    if (c.snapped) ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Arrowhead at target
    const angle = Math.atan2(c.y3 - c.cy2, c.x3 - c.cx2);
    const headLen = 9;
    ctx.beginPath();
    ctx.moveTo(c.x3, c.y3);
    ctx.lineTo(c.x3 - headLen * Math.cos(angle - 0.42), c.y3 - headLen * Math.sin(angle - 0.42));
    ctx.lineTo(c.x3 - headLen * Math.cos(angle + 0.42), c.y3 - headLen * Math.sin(angle + 0.42));
    ctx.closePath();
    ctx.fillStyle = selected ? '#ea580c' : '#f97316';
    ctx.fill();

    // Label at Bezier midpoint t = 0.5
    if (lod >= 1 && c.rel.label) {
      const mx = 0.125 * c.x0 + 0.375 * c.cx1 + 0.375 * c.cx2 + 0.125 * c.x3;
      const my = 0.125 * c.y0 + 0.375 * c.cy1 + 0.375 * c.cy2 + 0.125 * c.y3;
      ctx.font = buildFontString(11, false, false, false);
      const tw = ctx.measureText(c.rel.label).width + 12;
      roundedRect(ctx, mx - tw / 2, my - 10, tw, 20, 6);
      ctx.fillStyle = '#fff7ed';
      ctx.fill();
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#c2410c';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.rel.label, mx, my + 0.5);
      ctx.textAlign = 'left';
    }

    // Draggable control point handles when selected
    if (selected) {
      ctx.strokeStyle = 'rgba(234, 88, 12, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(c.x0, c.y0);
      ctx.lineTo(c.cx1, c.cy1);
      ctx.moveTo(c.x3, c.y3);
      ctx.lineTo(c.cx2, c.cy2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const [hx, hy] of [
        [c.cx1, c.cy1],
        [c.cx2, c.cy2],
      ]) {
        ctx.beginPath();
        ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawDragPreview(ctx: CanvasRenderingContext2D, store: MindMapStore, layout: LayoutResult): void {
    const dp = store.session.dragPreview;
    if (!dp) return;
    ctx.save();

    // Target drop indicator
    if (dp.targetNodeId && dp.position) {
      const tb = layout.nodeBoxes.get(dp.targetNodeId);
      if (tb) {
        if (dp.position === 'inside') {
          roundedRect(ctx, tb.x - 4, tb.y - 4, tb.width + 8, tb.height + 8, 10);
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = 2.5;
          ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
          ctx.fill();
          ctx.stroke();
          if (dp.targetSide) {
            const sideX = dp.targetSide === 'left' ? tb.x - 16 : tb.x + tb.width + 16;
            ctx.beginPath();
            ctx.arc(sideX, tb.y + tb.height / 2, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#2563eb';
            ctx.fill();
          }
        } else {
          const lineY = dp.position === 'before' ? tb.y - 6 : tb.y + tb.height + 6;
          ctx.beginPath();
          ctx.moveTo(tb.x, lineY);
          ctx.lineTo(tb.x + tb.width, lineY);
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(tb.x, lineY, 4, 0, Math.PI * 2);
          ctx.fillStyle = '#2563eb';
          ctx.fill();
        }
      }
    }

    // Translucent ghost card following pointer
    const firstBox = layout.nodeBoxes.get(dp.dragNodeIds[0]);
    const gw = firstBox ? Math.min(200, firstBox.width) : 110;
    const gh = firstBox ? Math.min(44, firstBox.height) : 34;
    ctx.globalAlpha = 0.72;
    roundedRect(ctx, dp.pointerWorldX + 12, dp.pointerWorldY - gh / 2, gw, gh, 8);
    ctx.fillStyle = '#dbeafe';
    ctx.fill();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#1d4ed8';
    ctx.font = buildFontString(12, true, false, false);
    ctx.textBaseline = 'middle';
    const label = dp.dragNodeIds.length > 1 ? `移动 ${dp.dragNodeIds.length} 个节点` : '移动节点';
    ctx.fillText(label, dp.pointerWorldX + 22, dp.pointerWorldY);
    ctx.restore();
  }

  private drawMarquee(
    ctx: CanvasRenderingContext2D,
    m: { startX: number; startY: number; currentX: number; currentY: number },
  ): void {
    const x = Math.min(m.startX, m.currentX);
    const y = Math.min(m.startY, m.currentY);
    const w = Math.abs(m.currentX - m.startX);
    const h = Math.abs(m.currentY - m.startY);
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.1)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.2;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}
