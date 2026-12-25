import { getNodesFormatState } from '../core/commands';
import type { LayoutType, MapMeta, MasteryLevel } from '../core/schema';
import type { MindMapStore } from '../core/store';
import type { SyncStatus } from '../services/sync';

export interface TopBarProps {
  maps: MapMeta[];
  currentMap: MapMeta;
  store: MindMapStore;
  syncStatus: SyncStatus;
  syncMessage: string;
  onSelectMap: (id: string) => void;
  onCreateMap: () => void;
  onRenameMap: () => void;
  onDeleteMap: () => void;
  onSeedBenchmark: () => void;
  onSwitchLayout: (layout: LayoutType) => void;
  onToggleBold: () => void;
  onToggleHighlight: () => void;
  onAddBoundary: () => void;
  onAddSummary: () => void;
  onStartRelationship: () => void;
  onToggleRecall: () => void;
  onSetMastery: (m: MasteryLevel) => void;
  onToggleMaskMode: () => void;
  onRevealAllMask: (reveal: boolean) => void;
  onCollapseDepth: (depth: number) => void;
  onToggleReview: () => void;
  onToggleCram: () => void;
  onToggleLinkDrawer: () => void;
  onOpenSearch: () => void;
  onFitView: () => void;
  onExport: (fmt: 'json' | 'md') => void;
  onImport: () => void;
  onBackup: () => void;
  onOpenPhoneSync: () => void;
  onTogglePanMode: () => void;
}

const SYNC_LABELS: Record<SyncStatus, string> = {
  saved: '已保存',
  dirty: '待同步…',
  saving: '同步中…',
  error: '同步重试中',
  conflict: '版本冲突',
};

export function TopBar(props: TopBarProps) {
  const { store, currentMap, maps, syncStatus, syncMessage } = props;
  const sess = store.session;
  const primary = sess.primaryNodeId ? store.doc.nodes[sess.primaryNodeId] : null;
  const canEdit = !sess.review.active && !sess.cram.active;
  const formatState = getNodesFormatState(store.doc, sess.selectedNodeIds);
  const canFormatNodes = canEdit && sess.fsm !== 'TEXT_EDITING' && formatState.hasText;

  return (
    <header className="topbar" data-input-isolated="true">
      <div className="topbar-group">
        <select
          className="select-input"
          value={currentMap.id}
          onChange={(e) => props.onSelectMap(e.target.value)}
          title="切换导图"
        >
          {maps.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
        <button className="btn" onClick={props.onCreateMap} title="新建导图">+ 新建</button>
        <button className="btn" onClick={props.onRenameMap} title="重命名导图">重命名</button>
        <button className="btn btn-danger" onClick={props.onDeleteMap} title="删除当前导图">删图</button>
      </div>

      <div className="topbar-group">
        <button
          className={`btn${currentMap.layout_type === 'logic_right' ? ' btn-active' : ''}`}
          onClick={() => props.onSwitchLayout('logic_right')}
          title="向右逻辑图"
        >
          向右逻辑
        </button>
        <button
          className={`btn${currentMap.layout_type === 'mindmap_balanced' ? ' btn-active' : ''}`}
          onClick={() => props.onSwitchLayout('mindmap_balanced')}
          title="左右均衡思维导图"
        >
          左右均衡
        </button>
      </div>

      <div className="topbar-group">
        <button className="btn" disabled={!canEdit || !store.canUndo()} onClick={() => store.undo()} title="撤销 Ctrl+Z">
          ↶ 撤销
        </button>
        <button className="btn" disabled={!canEdit || !store.canRedo()} onClick={() => store.redo()} title="重做 Ctrl+Shift+Z">
          ↷ 重做
        </button>
        <button
          className={`btn${formatState.allBold ? ' btn-active' : ''}`}
          disabled={!canFormatNodes}
          onMouseDown={(e) => e.preventDefault()}
          onClick={props.onToggleBold}
          title="将选中节点整框内容加粗/取消加粗 (Ctrl+B)"
        >
          <strong>B</strong> 加粗
        </button>
        <button
          className={`btn${formatState.allHighlighted ? ' btn-active' : ''}`}
          disabled={!canFormatNodes}
          onMouseDown={(e) => e.preventDefault()}
          onClick={props.onToggleHighlight}
          title="将选中节点整框内容高亮/取消高亮 (Ctrl+Shift+H)"
        >
          <span className="topbar-hl-swatch">高亮</span>
        </button>
        <button className="btn" disabled={!canEdit} onClick={props.onAddBoundary} title="为选中节点添加外框 (Alt+B)">
          外框
        </button>
        <button className="btn" disabled={!canEdit} onClick={props.onAddSummary} title="为选中节点添加概要 (Alt+G)">
          概要
        </button>
        <button
          className={`btn${sess.creatingRelationshipFrom ? ' btn-active' : ''}`}
          disabled={!canEdit}
          onClick={props.onStartRelationship}
          title="点击或按 Alt+L 后选择目标节点建立跨分支联系线"
        >
          {sess.creatingRelationshipFrom ? '选择目标节点…' : '联系线'}
        </button>
        <button className="btn" onClick={props.onToggleLinkDrawer} title="打开/关闭外挂双向链接抽屉 (Alt+K)">
          ⇄ 双链
        </button>
      </div>

      <div className="topbar-group">
        <button
          className={`btn${primary?.is_recall === 1 ? ' btn-active' : ''}`}
          disabled={!canEdit || !primary}
          onClick={props.onToggleRecall}
          title="标记/取消回忆节点 (Alt+R)"
        >
          🧠 回忆
        </button>
        <select
          className="select-input"
          style={{ width: 88 }}
          disabled={!canEdit || !primary}
          value={primary?.mastery ?? 0}
          onChange={(e) => props.onSetMastery(Number(e.target.value) as MasteryLevel)}
          title="掌握度标记 (Alt+0/1/2/3，独立于 FSRS)"
        >
          <option value={0}>未标记</option>
          <option value={1}>🔴 未掌握</option>
          <option value={2}>🟡 模糊</option>
          <option value={3}>🟢 已掌握</option>
        </select>
        <button
          className={`btn${sess.maskMode ? ' btn-active' : ''}`}
          disabled={sess.review.active || sess.cram.active}
          onClick={props.onToggleMaskMode}
          title="切换主动回忆遮罩浏览模式 (Alt+M)"
        >
          {sess.maskMode ? '遮罩:开' : '遮罩:关'}
        </button>
        {sess.maskMode && !sess.review.active && !sess.cram.active && (
          <>
            <button className="btn" onClick={() => props.onRevealAllMask(true)}>全揭示</button>
            <button className="btn" onClick={() => props.onRevealAllMask(false)}>全隐藏</button>
          </>
        )}
        {(() => {
          const hasBranchScope = Array.from(sess.selectedNodeIds).some((id) => id !== currentMap.root_id);
          return (
            <>
              <button
                className={`btn${sess.cram.active ? ' btn-active' : ''}`}
                style={!sess.cram.active ? { borderColor: '#f59e0b', color: '#b45309', background: '#fffbeb' } : undefined}
                disabled={sess.review.active}
                onClick={props.onToggleCram}
                title={
                  sess.cram.active
                    ? '退出短期速背并恢复原折叠状态'
                    : hasBranchScope
                      ? '按题组短期反复速背所选分支（Space逐条 / A全揭 / H加粗词提示 / 连对2次过关）'
                      : '按题组短期反复速背整张导图（点击选中分支可定向速背）'
                }
              >
                {sess.cram.active ? '退出速背' : hasBranchScope ? '⚡ 速背所选分支' : '⚡ 短期速背'}
              </button>
              <button
                className={`btn${sess.review.active ? ' btn-active' : ' btn-primary'}`}
                disabled={sess.cram.active}
                onClick={props.onToggleReview}
                title={
                  sess.review.active
                    ? '退出 FSRS 复习并恢复原折叠状态'
                    : hasBranchScope
                      ? '仅复习当前选中节点及其子节点下的回忆卡片（点击空白处取消选中可复习全图）'
                      : '开启当前导图全部回忆节点的 FSRS 遗忘曲线复习队列'
                }
              >
                {sess.review.active ? '退出复习' : hasBranchScope ? '▶ FSRS分支' : '▶ FSRS全图'}
              </button>
            </>
          );
        })()}
      </div>

      <div className="topbar-group">
        <select
          className="select-input"
          style={{ width: 92 }}
          defaultValue=""
          onChange={(e) => {
            const val = Number(e.target.value);
            if (!Number.isNaN(val) && e.target.value !== '') {
              props.onCollapseDepth(val);
            }
            e.target.value = '';
          }}
          title="按层级批量折叠/展开"
        >
          <option value="" disabled>折叠层级</option>
          <option value="1">仅展 1 级</option>
          <option value="2">展至 2 级</option>
          <option value="3">展至 3 级</option>
          <option value="99">全部展开</option>
        </select>
        <button className="btn" onClick={props.onOpenSearch} title="全局搜索 Ctrl+K">🔍 搜索</button>
        <button className="btn" onClick={props.onFitView} title="适配全图视图">适配</button>
        <button
          className="btn"
          onClick={props.onTogglePanMode}
          title="切换左键空白拖拽行为（默认左键框选+Space/右键平移）"
        >
          {sess.panWithLeftDrag ? '左键:平移' : '左键:框选'}
        </button>
      </div>

      <div className="topbar-group">
        <button className="btn" onClick={() => props.onExport('json')} title="导出无损 JSON 备份">导JSON</button>
        <button className="btn" onClick={() => props.onExport('md')} title="导出 Markdown 大纲">导MD</button>
        <button className="btn" onClick={props.onImport} title="导入 JSON 备份">导入</button>
        <button className="btn" onClick={props.onBackup} title="执行 SQLite VACUUM INTO 一致性热备">热备</button>
        <button className="btn" onClick={props.onOpenPhoneSync} title="开启局域网 Wi-Fi 与 Android 手机双向同步">
          📱 手机同步
        </button>
        <button className="btn" onClick={props.onSeedBenchmark} title="生成 3000 节点压测导图">3K压测</button>
        <span className={`sync-pill sync-${syncStatus}`} title={syncMessage || SYNC_LABELS[syncStatus]}>
          {SYNC_LABELS[syncStatus]}
        </span>
      </div>
    </header>
  );
}
