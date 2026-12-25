import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addBoundary,
  addSummary,
  collapseToDepth,
  getAncestorIds,
  reduceToTopAncestors,
  setMastery,
  toggleNodesBold,
  toggleNodesHighlight,
  toggleRecall,
} from '../core/commands';
import {
  buildCramGroups,
  createInitialCramState,
  rateCurrentCramGroup,
  revealAllCramItems,
  revealNextCramItem,
  startCramSession,
  toggleMarkCramItemWrong,
  undoCramRating,
  type CramMaskStyle,
} from '../core/cram';
import { richContentToPlainText, type LayoutType, type MapMeta, type MapSnapshot, type MasteryLevel } from '../core/schema';
import { MindMapStore } from '../core/store';
import { api } from '../services/api';
import { SyncService, type SyncStatus } from '../services/sync';
import { CanvasHost, type CanvasHostHandle } from './CanvasHost';
import { CramDock } from './CramDock';
import { LinkDrawer } from './LinkDrawer';
import { ReviewDock } from './ReviewDock';
import { SearchModal } from './SearchModal';
import { SyncModal } from './SyncModal';
import { TopBar } from './TopBar';
import './styles.css';

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function App() {
  const [maps, setMaps] = useState<MapMeta[]>([]);
  const [store, setStore] = useState<MindMapStore | null>(null);
  const [, setUiTick] = useState(0);
  const [syncState, setSyncState] = useState<{ status: SyncStatus; message: string }>({
    status: 'saved',
    message: '',
  });
  const [hasOtherTab, setHasOtherTab] = useState(false);
  const [linkDrawerOpen, setLinkDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const syncRef = useRef<SyncService | null>(null);
  const canvasRef = useRef<CanvasHostHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const openMap = useCallback(async (mapId: string) => {
    if (syncRef.current) {
      await syncRef.current.flush(false);
      syncRef.current.destroy();
      syncRef.current = null;
    }
    const snap = await api.getMapSnapshot(mapId);
    const nextStore = new MindMapStore(snap);
    const nextSync = new SyncService(nextStore);
    nextSync.onStatus((status, message) => setSyncState({ status, message }));
    nextSync.onMultiTab((other) => setHasOtherTab(other));
    syncRef.current = nextSync;
    setHasOtherTab(false);
    setSyncState({ status: 'saved', message: '' });
    setStore(nextStore);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      let list = await api.listMaps();
      if (list.length === 0) {
        const created = await api.createMap('我的知识导图', 'logic_right');
        list = [created];
      }
      if (!active) return;
      setMaps(list);
      await openMap(list[0].id);
    })();
    return () => {
      active = false;
      syncRef.current?.destroy();
    };
  }, [openMap]);

  useEffect(() => {
    if (!store) return;
    return store.onUI(() => setUiTick((t) => t + 1));
  }, [store]);

  const focusReviewCard = useCallback(
    (s: MindMapStore, nodeId: string) => {
      const ancestors = getAncestorIds(s.doc, nodeId);
      s.updateSession((sess) => {
        sess.review.ancestorsRevealed = new Set(ancestors);
        sess.revealedRecallIds.clear();
        sess.review.phase = 'QUESTION';
        sess.fsm = 'REVIEW_QUESTION';
      });
      canvasRef.current?.jumpToNodeWithTempExpand(nodeId, 0.9);
    },
    [],
  );

  const handleToggleReview = useCallback(async () => {
    if (!store) return;
    if (store.session.review.active) {
      store.updateSession((s) => {
        s.review.active = false;
        s.review.queue = [];
        s.review.history = [];
        s.review.ancestorsRevealed.clear();
        s.tempExpandedIds.clear();
        s.revealedRecallIds.clear();
        s.fsm = 'IDLE_NAV';
      }, true);
      return;
    }
    if (syncRef.current) await syncRef.current.flush(false);
    const scopeIds = reduceToTopAncestors(store.doc, store.session.selectedNodeIds).filter(
      (id) => id !== store.doc.map.root_id,
    );
    let scopeLabel = '全图';
    if (scopeIds.length === 1) {
      const n = store.doc.nodes[scopeIds[0]];
      const txt = n ? richContentToPlainText(n.content_json).replace(/\n/g, ' ').trim() : '';
      scopeLabel = `分支：${(txt || '未命名').slice(0, 16)}`;
    } else if (scopeIds.length > 1) {
      scopeLabel = `已选 ${scopeIds.length} 个分支`;
    }

    const q = await api.getSRSQueue(store.doc.map.id, 30, scopeIds);
    if (q.items.length === 0) {
      showToast(
        scopeIds.length > 0
          ? '所选分支下暂无待复习的回忆节点（可用 Alt+R 标记子节点为回忆节点）'
          : '当前导图暂无待复习的回忆节点（可用 Alt+R 标记节点为回忆节点）',
      );
      return;
    }
    store.updateSession((s) => {
      s.review = {
        active: true,
        phase: 'QUESTION',
        scopeLabel,
        queue: q.items,
        currentIndex: 0,
        completedCount: 0,
        history: [],
        ancestorsRevealed: new Set(),
      };
      s.fsm = 'REVIEW_QUESTION';
    });
    focusReviewCard(store, q.items[0].card.node_id);
  }, [store, focusReviewCard, showToast]);

  const handleReviewReveal = useCallback(() => {
    if (!store || !store.session.review.active) return;
    store.updateSession((s) => {
      s.review.phase = 'ANSWER';
      s.fsm = 'REVIEW_ANSWER';
    });
  }, [store]);

  const handleReviewRate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!store || !store.session.review.active) return;
      const rev = store.session.review;
      const curItem = rev.queue[rev.currentIndex];
      if (!curItem) return;
      const resp = await api.reviewSRSCard(curItem.card.node_id, rating);
      store.upsertSRSCards([resp.card]);

      const requeueWindowMs = Date.now() + 20 * 60 * 1000;
      const shouldRequeue = resp.card.due <= requeueWindowMs;

      store.updateSession((s) => {
        s.review.history.push({ nodeId: curItem.card.node_id, item: curItem });
        if (shouldRequeue) {
          s.review.queue.push({ card: resp.card, previews: resp.previews });
        }
        s.review.completedCount += 1;
        s.review.currentIndex += 1;
      });
      const next = store.session.review.queue[store.session.review.currentIndex];
      if (next) {
        focusReviewCard(store, next.card.node_id);
      } else {
        store.updateSession((s) => {
          s.fsm = 'REVIEW_QUESTION';
        });
      }
    },
    [store, focusReviewCard],
  );

  const handleReviewUndo = useCallback(async () => {
    if (!store || !store.session.review.active) return;
    const last = store.session.review.history[store.session.review.history.length - 1];
    if (!last) return;
    const resp = await api.undoSRSCard(last.nodeId);
    store.upsertSRSCards([resp.card]);

    store.updateSession((s) => {
      s.review.history.pop();
      // Remove any short-interval re-queued duplicate at tail
      if (s.review.queue.length > 0 && s.review.queue[s.review.queue.length - 1].card.node_id === last.nodeId) {
        if (s.review.queue.length - 1 >= s.review.currentIndex) {
          s.review.queue.pop();
        }
      }
      s.review.currentIndex = Math.max(0, s.review.currentIndex - 1);
      s.review.completedCount = Math.max(0, s.review.completedCount - 1);
      s.review.queue[s.review.currentIndex] = { card: resp.card, previews: resp.previews };
    });
    focusReviewCard(store, last.nodeId);
    showToast('已撤回上一条 FSRS 评分');
  }, [store, focusReviewCard, showToast]);

  const handleReviewExit = useCallback(() => {
    if (!store) return;
    store.updateSession((s) => {
      s.review.active = false;
      s.review.queue = [];
      s.review.history = [];
      s.review.ancestorsRevealed.clear();
      s.tempExpandedIds.clear();
      s.revealedRecallIds.clear();
      s.fsm = 'IDLE_NAV';
    }, true);
  }, [store]);

  const focusCurrentCramGroup = useCallback((s: MindMapStore) => {
    const cur = s.session.cram.activeQueue[0];
    if (cur) {
      canvasRef.current?.focusNodeGroupWithTempExpand(cur.parentId, cur.itemNodeIds);
    }
  }, []);

  const handleCramExit = useCallback(() => {
    if (!store) return;
    store.updateSession((s) => {
      s.cram = createInitialCramState();
      s.tempExpandedIds.clear();
      s.fsm = 'IDLE_NAV';
    }, true);
  }, [store]);

  const handleToggleCram = useCallback(() => {
    if (!store) return;
    if (store.session.cram.active) {
      handleCramExit();
      return;
    }
    const scopeIds = reduceToTopAncestors(store.doc, store.session.selectedNodeIds).filter(
      (id) => id !== store.doc.map.root_id,
    );
    let scopeLabel = '全图';
    if (scopeIds.length === 1) {
      const n = store.doc.nodes[scopeIds[0]];
      const txt = n ? richContentToPlainText(n.content_json).replace(/\n/g, ' ').trim() : '';
      scopeLabel = `分支：${(txt || '未命名').slice(0, 16)}`;
    } else if (scopeIds.length > 1) {
      scopeLabel = `已选 ${scopeIds.length} 个分支`;
    }

    const groups = buildCramGroups(store.doc, store.indices, scopeIds, false);
    if (groups.length === 0) {
      showToast(
        scopeIds.length > 0
          ? '所选分支下暂无回忆节点（可用 Alt+R 标记子节点为回忆节点）'
          : '当前导图暂无回忆节点（可用 Alt+R 标记节点为回忆节点）',
      );
      return;
    }
    store.updateSession((s) => {
      s.cram = startCramSession(store.doc, groups, scopeLabel, {
        targetStreak: 2,
        maskStyle: 'full',
        shuffled: false,
      });
    }, true);
    focusCurrentCramGroup(store);
  }, [store, handleCramExit, focusCurrentCramGroup, showToast]);

  const handleCramRevealNext = useCallback(() => {
    if (!store || !store.session.cram.active) return;
    store.updateSession((s) => {
      revealNextCramItem(s.cram);
    });
  }, [store]);

  const handleCramRevealAll = useCallback(() => {
    if (!store || !store.session.cram.active) return;
    store.updateSession((s) => {
      revealAllCramItems(s.cram);
    });
  }, [store]);

  const handleCramToggleHint = useCallback(() => {
    if (!store || !store.session.cram.active) return;
    store.updateSession((s) => {
      s.cram.hintActive = !s.cram.hintActive;
    });
  }, [store]);

  const handleCramRate = useCallback(
    (rating: 1 | 2 | 3) => {
      if (!store || !store.session.cram.active) return;
      store.updateSession((s) => {
        rateCurrentCramGroup(store.doc, s.cram, rating);
      });
      focusCurrentCramGroup(store);
    },
    [store, focusCurrentCramGroup],
  );

  const handleCramUndo = useCallback(() => {
    if (!store || !store.session.cram.active) return;
    let undone = false;
    store.updateSession((s) => {
      undone = undoCramRating(store.doc, s.cram);
    });
    if (undone) {
      focusCurrentCramGroup(store);
      showToast('已撤回上一条速背反馈');
    }
  }, [store, focusCurrentCramGroup, showToast]);

  const handleCramRestartWeak = useCallback(() => {
    if (!store || !store.session.cram.active) return;
      const weak = store.session.cram.mastered
      .filter((g) => g.lapses > 0)
      .map((g) => ({ ...g, lapses: 0, attempts: 0 }));
    if (weak.length === 0) return;
    store.updateSession((s) => {
      s.cram = startCramSession(store.doc, weak, '易错题组重刷', {
        targetStreak: s.cram.targetStreak,
        maskStyle: s.cram.maskStyle,
        shuffled: s.cram.shuffled,
      });
    }, true);
    focusCurrentCramGroup(store);
  }, [store, focusCurrentCramGroup]);

  const handleCreateMap = async () => {
    const title = window.prompt('请输入新导图名称：', '新建思维导图');
    if (!title) return;
    const created = await api.createMap(title.trim());
    setMaps((prev) => [created, ...prev]);
    await openMap(created.id);
  };

  const handleRenameMap = async () => {
    if (!store) return;
    const title = window.prompt('请输入新标题：', store.doc.map.title);
    if (!title || title.trim() === store.doc.map.title) return;
    if (syncRef.current) await syncRef.current.flush(false);
    const updated = await api.updateMap(store.doc.map.id, { title: title.trim() });
    store.setMapMeta(updated);
    setMaps((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  };

  const handleDeleteMap = async () => {
    if (!store || maps.length <= 1) {
      showToast('至少保留一张导图');
      return;
    }
    if (!window.confirm(`确定永久删除导图「${store.doc.map.title}」吗？此操作不可撤销。`)) return;
    const targetId = store.doc.map.id;
    await api.deleteMap(targetId);
    const nextList = maps.filter((m) => m.id !== targetId);
    setMaps(nextList);
    await openMap(nextList[0].id);
  };

  const handleSwitchLayout = async (layoutType: LayoutType) => {
    if (!store || store.doc.map.layout_type === layoutType) return;
    if (syncRef.current) await syncRef.current.flush(false);
    const updated = await api.updateMap(store.doc.map.id, { layout_type: layoutType });
    store.setMapMeta(updated);
    setMaps((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    setTimeout(() => canvasRef.current?.fitToContent(true), 30);
  };

  const handleExport = async (fmt: 'json' | 'md') => {
    if (!store) return;
    if (syncRef.current) await syncRef.current.flush(false);
    const text = await api.exportMap(store.doc.map.id, fmt);
    const ext = fmt === 'json' ? 'json' : 'md';
    const mime = fmt === 'json' ? 'application/json' : 'text/markdown';
    downloadText(`${store.doc.map.title}.${ext}`, text, mime);
    showToast(`已导出 ${ext.toUpperCase()} 文件`);
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const snap = JSON.parse(text) as MapSnapshot;
      const imported = await api.importMap(snap);
      setMaps((prev) => [imported, ...prev]);
      await openMap(imported.id);
      showToast(`已导入导图「${imported.title}」`);
    } catch (err) {
      showToast(`导入失败：${err instanceof Error ? err.message : 'JSON 格式错误'}`);
    }
  };

  const handleSeedBenchmark = async () => {
    showToast('正在生成 3,000 节点压测导图…');
    const created = await api.seedBenchmarkMap(3000);
    setMaps((prev) => [created, ...prev]);
    await openMap(created.id);
    showToast('3,000 节点压测导图已加载！可自由平移缩放测试帧率');
  };

  const handleBackup = async () => {
    if (syncRef.current) await syncRef.current.flush(false);
    const res = await api.triggerBackup();
    showToast(`热备成功：${res.backup_path}`);
  };

  if (!store) {
    return (
      <main style={{ padding: 32, fontSize: 14, color: '#475569' }}>
        正在加载 MindMap Local...
      </main>
    );
  }

  return (
    <div className="app-shell">
      <TopBar
        maps={maps}
        currentMap={store.doc.map}
        store={store}
        syncStatus={syncState.status}
        syncMessage={syncState.message}
        onSelectMap={(id) => void openMap(id)}
        onCreateMap={() => void handleCreateMap()}
        onRenameMap={() => void handleRenameMap()}
        onDeleteMap={() => void handleDeleteMap()}
        onSeedBenchmark={() => void handleSeedBenchmark()}
        onSwitchLayout={(lt) => void handleSwitchLayout(lt)}
        onToggleBold={() => toggleNodesBold(store, store.session.selectedNodeIds)}
        onToggleHighlight={() => toggleNodesHighlight(store, store.session.selectedNodeIds)}
        onAddBoundary={() => {
          const label = window.prompt('请输入外框标题（可留空）：', '重点分组');
          if (label === null) return;
          const id = addBoundary(store, store.session.selectedNodeIds, label.trim());
          if (!id) showToast('外框需选中同一父节点下连续非根节点，且不可部分重叠或跨左右侧');
        }}
        onAddSummary={() => {
          const id = addSummary(store, store.session.selectedNodeIds);
          if (!id) showToast('概要需选中同一父节点下连续非根节点，且不可部分重叠或跨左右侧');
          else setTimeout(() => canvasRef.current?.enterEdit(id), 0);
        }}
        onStartRelationship={() => {
          const src = store.session.primaryNodeId;
          if (!src) return;
          store.updateSession((s) => {
            s.creatingRelationshipFrom = s.creatingRelationshipFrom === src ? null : src;
          });
        }}
        onToggleRecall={() => toggleRecall(store, store.session.selectedNodeIds)}
        onSetMastery={(m: MasteryLevel) => setMastery(store, store.session.selectedNodeIds, m)}
        onToggleMaskMode={() =>
          store.updateSession((s) => {
            s.maskMode = !s.maskMode;
            s.revealedRecallIds.clear();
          })
        }

        onRevealAllMask={(reveal) =>
          store.updateSession((s) => {
            s.revealedRecallIds.clear();
            if (reveal) {
              for (const n of Object.values(store.doc.nodes)) {
                if (n.deleted_at === null && n.is_recall === 1) s.revealedRecallIds.add(n.id);
              }
            }
          })
        }
        onCollapseDepth={(depth) => collapseToDepth(store, depth)}
        onToggleReview={() => void handleToggleReview()}
        onToggleCram={handleToggleCram}
        onToggleLinkDrawer={() => setLinkDrawerOpen((v) => !v)}
        onOpenSearch={() => setSearchOpen(true)}
        onFitView={() => canvasRef.current?.fitToContent(true)}
        onExport={(fmt) => void handleExport(fmt)}
        onImport={() => fileInputRef.current?.click()}
        onBackup={() => void handleBackup()}
        onOpenPhoneSync={() => setSyncModalOpen(true)}
        onTogglePanMode={() =>
          store.updateSession((s) => {
            s.panWithLeftDrag = !s.panWithLeftDrag;
          })
        }
      />

      {hasOtherTab && (
        <div className="banner-warn">
          <span>⚠️ 检测到另一个浏览器标签页也打开了当前导图，请避免同时编辑以防版本冲突。</span>
          <button className="btn" onClick={() => setHasOtherTab(false)}>知道了</button>
        </div>
      )}

      {syncState.status === 'conflict' && (
        <div className="banner-danger">
          <span>⛔ {syncState.message || '检测到并发修改冲突（409 Conflict），请重新加载最新数据。'}</span>
          <button className="btn btn-primary" onClick={() => void openMap(store.doc.map.id)}>
            重新加载导图
          </button>
        </div>
      )}

      <CanvasHost
        ref={canvasRef}
        store={store}
        onOpenLinkDrawer={() => setLinkDrawerOpen(true)}
        onToggleLinkDrawer={() => setLinkDrawerOpen((v) => !v)}
        onNotify={showToast}
        onOpenSearch={() => setSearchOpen(true)}
        onReviewReveal={handleReviewReveal}
        onReviewRate={(r) => void handleReviewRate(r)}
        onReviewUndo={() => void handleReviewUndo()}
        onReviewExit={handleReviewExit}
        onCramRevealNext={handleCramRevealNext}
        onCramRevealAll={handleCramRevealAll}
        onCramToggleHint={handleCramToggleHint}
        onCramRate={handleCramRate}
        onCramUndo={handleCramUndo}
        onCramExit={handleCramExit}
      />

      {linkDrawerOpen && store.session.primaryNodeId && (
        <LinkDrawer
          store={store}
          nodeId={store.session.primaryNodeId}
          onJumpToNode={(targetId) => canvasRef.current?.jumpToNodeWithTempExpand(targetId, 0.85)}
          onClose={() => setLinkDrawerOpen(false)}
        />
      )}

      <ReviewDock
        store={store}
        onReveal={handleReviewReveal}
        onRate={(r) => void handleReviewRate(r)}
        onUndo={() => void handleReviewUndo()}
        onExit={handleReviewExit}
      />

      <CramDock
        store={store}
        onRevealNext={handleCramRevealNext}
        onRevealAll={handleCramRevealAll}
        onToggleHint={handleCramToggleHint}
        onToggleLastWrong={() =>
          store.updateSession((s) => {
            toggleMarkCramItemWrong(s.cram, s.cram.lastRevealedItemId);
          })
        }
        onRate={handleCramRate}
        onUndo={handleCramUndo}
        onExit={handleCramExit}
        onCycleTargetStreak={() =>
          store.updateSession((s) => {
            s.cram.targetStreak = s.cram.targetStreak === 2 ? 3 : s.cram.targetStreak === 3 ? 1 : 2;
          })
        }
        onToggleMaskStyle={(style: CramMaskStyle) =>
          store.updateSession((s) => {
            s.cram.maskStyle = style;
          })
        }
        onRestartWeakGroups={handleCramRestartWeak}
      />

      {searchOpen && (
        <SearchModal
          store={store}
          getPlainText={(nid) => canvasRef.current?.getPlainText(nid) ?? ''}
          onSelect={(nid) => {
            setSearchOpen(false);
            canvasRef.current?.jumpToNodeWithTempExpand(nid, 0.9);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {syncModalOpen && (
        <SyncModal onClose={() => setSyncModalOpen(false)} onNotify={showToast} />
      )}

      {toast && (
        <div
          style={{
            position: 'fixed',
            top: 60,
            left: '50%',
            transform: 'translateX(-50%)',
            background: '#0f172a',
            color: '#ffffff',
            padding: '7px 14px',
            borderRadius: 8,
            fontSize: 12,
            zIndex: 60,
            boxShadow: '0 8px 24px rgba(15,23,42,0.25)',
          }}
        >
          {toast}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
