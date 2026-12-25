import type { MindMapStore } from '../core/store';
import { richContentToPlainText } from '../core/schema';

export interface ReviewDockProps {
  store: MindMapStore;
  onReveal: () => void;
  onRate: (rating: 1 | 2 | 3 | 4) => void;
  onUndo: () => void;
  onExit: () => void;
}

export function ReviewDock({ store, onReveal, onRate, onUndo, onExit }: ReviewDockProps) {
  const rev = store.session.review;
  if (!rev.active) return null;

  const current = rev.queue[rev.currentIndex];
  const remaining = Math.max(0, rev.queue.length - rev.currentIndex);

  if (!current) {
    return (
      <div className="review-dock" data-input-isolated="true">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>🎉 本轮 FSRS 复习已全部完成！（共完成 {rev.completedCount} 张）</strong>
          <div style={{ display: 'flex', gap: 6 }}>
            {rev.history.length > 0 && (
              <button className="btn" onClick={onUndo}>撤回上一评 (Ctrl+Z)</button>
            )}
            <button className="btn btn-primary" onClick={onExit}>退出复习并恢复折叠</button>
          </div>
        </div>
      </div>
    );
  }

  const node = store.doc.nodes[current.card.node_id];
  const titlePreview = node
    ? richContentToPlainText(node.content_json).replace(/\n/g, ' ').slice(0, 36)
    : '';

  return (
    <div className="review-dock" data-input-isolated="true">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ background: '#7c3aed', padding: '2px 8px', borderRadius: 999, fontWeight: 600 }}>
            FSRS 复习中
          </span>
          <span style={{ background: 'rgba(148,163,184,0.22)', padding: '2px 8px', borderRadius: 999 }}>
            {rev.scopeLabel}
          </span>
          <span>剩余 {remaining} 张 · 已完成 {rev.completedCount} 张</span>
          {rev.phase === 'ANSWER' && (
            <span style={{ color: '#cbd5e1' }}>「{titlePreview}」</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn" disabled={rev.history.length === 0} onClick={onUndo}>
            撤回评分 (Ctrl+Z)
          </button>
          <button className="btn" onClick={onExit}>
            退出 (Esc)
          </button>
        </div>
      </div>

      {rev.phase === 'QUESTION' ? (
        <button
          className="btn btn-primary"
          style={{ height: 38, justifyContent: 'center', fontSize: 13 }}
          onClick={onReveal}
        >
          揭示答案 (Space)
        </button>
      ) : (
        <div className="review-ratings">
          {current.previews.map((p) => (
            <button
              key={p.rating}
              className={`rate-btn rate-${p.rating}`}
              onClick={() => onRate(p.rating)}
            >
              <span>{p.rating}. {p.label}</span>
              <span style={{ fontSize: 11, opacity: 0.9 }}>{p.interval_label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
