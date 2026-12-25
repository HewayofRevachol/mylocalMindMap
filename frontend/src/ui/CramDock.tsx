import {
  getActiveTestItemIds,
  getCramProgressSummary,
  isCurrentGroupFullyRevealed,
  type CramMaskStyle,
} from '../core/cram';
import { richContentToPlainText } from '../core/schema';
import type { MindMapStore } from '../core/store';

export interface CramDockProps {
  store: MindMapStore;
  onRevealNext: () => void;
  onRevealAll: () => void;
  onToggleHint: () => void;
  onToggleLastWrong: () => void;
  onRate: (rating: 1 | 2 | 3) => void;
  onUndo: () => void;
  onExit: () => void;
  onCycleTargetStreak: () => void;
  onToggleMaskStyle: (style: CramMaskStyle) => void;
  onRestartWeakGroups: () => void;
}

export function CramDock(props: CramDockProps) {
  const { store } = props;
  const cram = store.session.cram;
  if (!cram.active) return null;

  const current = cram.activeQueue[0];
  const progress = getCramProgressSummary(cram);
  const getNodeLabel = (id: string) => {
    const n = store.doc.nodes[id];
    return n ? richContentToPlainText(n.content_json).replace(/\n/g, ' ').trim() : '(已删除)';
  };

  if (!current) {
    const elapsedSec = Math.max(1, Math.round((Date.now() - cram.startedAt) / 1000));
    const min = Math.floor(elapsedSec / 60);
    const sec = elapsedSec % 60;
    const weakGroups = cram.mastered.filter((g) => g.lapses > 0);
    const weakItemIds = Object.entries(cram.itemStats)
      .filter(([, st]) => st.missed > 0)
      .map(([id]) => id);
    return (
      <div className="review-dock" data-input-isolated="true" style={{ minWidth: 560 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <strong style={{ fontSize: 14 }}>
              🎉 全部知识点达标通关！（{progress.totalItems} 条 / {cram.mastered.length} 组 · 用时{' '}
              {min > 0 ? `${min}分${sec}秒` : `${sec}秒`}）
            </strong>
            {weakItemIds.length > 0 && (
              <div style={{ fontSize: 12, color: '#fca5a5', marginTop: 4 }}>
                本轮曾卡壳并加强过的点（{weakItemIds.length} 条）：
                {weakItemIds.slice(0, 4).map((id) => getNodeLabel(id).slice(0, 12)).join('、')}
                {weakItemIds.length > 4 ? '…' : ''}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {weakGroups.length > 0 && (
              <button className="btn" onClick={props.onRestartWeakGroups}>
                重刷易错组 ({weakGroups.length})
              </button>
            )}
            <button className="btn btn-primary" onClick={props.onExit}>
              退出并恢复折叠
            </button>
          </div>
        </div>
      </div>
    );
  }

  const stemLabel = getNodeLabel(current.parentId).slice(0, 24);
  const activeIds = getActiveTestItemIds(cram, current);
  const revealedCount = activeIds.filter((id) => cram.revealedItemIds.has(id)).length;
  const totalActive = activeIds.length;
  const allRevealed = isCurrentGroupFullyRevealed(cram);
  const wrongCount = activeIds.filter((id) => cram.markedWrongIds.has(id)).length;
  const okCount = totalActive - wrongCount;
  const isStrengthenPass = totalActive < current.itemNodeIds.length;

  return (
    <div className="review-dock" data-input-isolated="true" style={{ minWidth: 600 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ background: '#f59e0b', color: '#0f172a', padding: '2px 8px', borderRadius: 999, fontWeight: 700 }}>
            ⚡ 短期速背
          </span>
          <span style={{ background: 'rgba(148,163,184,0.22)', padding: '2px 8px', borderRadius: 999 }}>
            {cram.scopeLabel}
          </span>
          <span>
            已达标 {progress.masteredItems}/{progress.totalItems} 条
          </span>
          {progress.weakItems > 0 && (
            <span style={{ background: '#9a3412', color: '#ffedd5', padding: '2px 7px', borderRadius: 999, fontWeight: 600 }}>
              🔥 需加强 {progress.weakItems} 条
            </span>
          )}
          <span style={{ color: '#cbd5e1' }}>
            「{stemLabel}」{isStrengthenPass ? ` (定向加强 ${totalActive}/${current.itemNodeIds.length} 条)` : ''}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
          <button
            className="btn"
            style={{ height: 26, fontSize: 11 }}
            onClick={() => props.onToggleMaskStyle(cram.maskStyle === 'full' ? 'cloze_bold' : 'full')}
            title="切换整条遮罩或常驻仅遮加粗词挖空"
          >
            {cram.maskStyle === 'full' ? '整条遮罩' : '加粗挖空'}
          </button>
          <button
            className="btn"
            style={{ height: 26, fontSize: 11 }}
            onClick={props.onCycleTargetStreak}
            title="切换每条知识点达标所需连续背对次数（1/2/3次）"
          >
            达标:{cram.targetStreak}次
          </button>
          <button
            className="btn"
            style={{ height: 26, fontSize: 11 }}
            disabled={cram.undoStack.length === 0}
            onClick={props.onUndo}
          >
            撤回
          </button>
          <button className="btn" style={{ height: 26, fontSize: 11 }} onClick={props.onExit}>
            退出 (Esc)
          </button>
        </div>
      </div>

      {!allRevealed ? (
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: 8 }}>
          <button
            className="btn btn-primary"
            style={{ height: 38, justifyContent: 'center', fontSize: 13 }}
            onClick={props.onRevealNext}
          >
            逐条揭开 (Space) · {revealedCount}/{totalActive}
          </button>
          <button
            className="btn"
            style={{ height: 38, justifyContent: 'center', fontSize: 12, fontWeight: 600 }}
            onClick={props.onRevealAll}
          >
            全部揭开 (A)
          </button>
          <button
            className={`btn${cram.hintActive ? ' btn-active' : ''}`}
            style={{ height: 38, justifyContent: 'center', fontSize: 12, fontWeight: 600 }}
            onClick={props.onToggleHint}
          >
            {cram.hintActive ? '关闭提示 (H)' : cram.maskStyle === 'cloze_bold' ? '首字提示 (H)' : '非加粗提示 (H)'}
          </button>
          <button
            className="btn btn-danger"
            style={{ height: 38, justifyContent: 'center', fontSize: 12, fontWeight: 600 }}
            disabled={!cram.lastRevealedItemId}
            onClick={props.onToggleLastWrong}
            title="将刚揭开的这一条标记为没记住（也可直接点击画布上的已揭开节点）"
          >
            标错当前条 (X)
          </button>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 11, color: '#94a3b8', display: 'flex', justifyContent: 'space-between' }}>
            <span>💡 直接点击画布上没记住的节点（或按 X 标错最近一条），下轮自动定向加强这些点</span>
            {wrongCount > 0 && <span style={{ color: '#fca5a5', fontWeight: 600 }}>本组已标错 {wrongCount} 条</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: wrongCount > 0 ? '1fr 1fr 2fr' : 'repeat(3, 1fr)', gap: 8 }}>
            <button className="rate-btn rate-1" onClick={() => props.onRate(1)}>
              <span>1. 整组没背出</span>
              <span style={{ fontSize: 11, opacity: 0.9 }}>全标需加强 · 2 组后回炉</span>
            </button>
            <button className="rate-btn rate-2" onClick={() => props.onRate(2)}>
              <span>2. 整组模糊</span>
              <span style={{ fontSize: 11, opacity: 0.9 }}>保持进度 · 稍后再测</span>
            </button>
            <button
              className={`rate-btn ${wrongCount > 0 ? 'rate-4' : 'rate-3'}`}
              onClick={() => props.onRate(3)}
            >
              <span>{wrongCount > 0 ? '3 / Enter. 按标错结算' : '3 / Enter. 全部记住'}</span>
              <span style={{ fontSize: 11, opacity: 0.9 }}>
                {wrongCount > 0
                  ? `${wrongCount} 条回炉加强 · ${okCount} 条连对 +1`
                  : `本轮 ${okCount} 条连对 +1`}
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
