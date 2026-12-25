import { useMemo, useState } from 'react';
import { addNodeLink, deleteNodeLink } from '../core/commands';
import { richContentToPlainText } from '../core/schema';
import type { MindMapStore } from '../core/store';

export interface LinkDrawerProps {
  store: MindMapStore;
  nodeId: string;
  onJumpToNode: (targetNodeId: string) => void;
  onClose: () => void;
}

export function LinkDrawer({ store, nodeId, onJumpToNode, onClose }: LinkDrawerProps) {
  const [query, setQuery] = useState('');
  const [linkLabel, setLinkLabel] = useState('');

  const node = store.doc.nodes[nodeId];
  const outgoing = store.indices.outgoingLinks.get(nodeId) ?? [];
  const incoming = store.indices.incomingLinks.get(nodeId) ?? [];

  const getLabel = (id: string): string => {
    const n = store.doc.nodes[id];
    if (!n) return '(已删除)';
    return richContentToPlainText(n.content_json).replace(/\n/g, ' ') || '(空节点)';
  };

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const existingTargets = new Set(outgoing.map((l) => l.target_node_id));
    const list: Array<{ id: string; text: string }> = [];
    for (const n of Object.values(store.doc.nodes)) {
      if (n.deleted_at !== null || n.id === nodeId || existingTargets.has(n.id)) continue;
      const text = richContentToPlainText(n.content_json).replace(/\n/g, ' ');
      if (text.toLowerCase().includes(q)) {
        list.push({ id: n.id, text: text || '(空节点)' });
        if (list.length >= 12) break;
      }
    }
    return list;
  }, [query, store.doc.nodes, nodeId, outgoing]);

  if (!node || node.deleted_at !== null) return null;

  return (
    <aside className="drawer-right" data-input-isolated="true">
      <div className="drawer-header">
        <span>⇄ 外挂双向链接</span>
        <button className="btn" onClick={onClose}>关闭</button>
      </div>
      <div className="drawer-body">
        <div>
          <div style={{ fontSize: 11, color: '#64748b', marginBottom: 4 }}>当前节点</div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>{getLabel(nodeId)}</div>
        </div>

        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>新建出链（禁止自环）</div>
          <input
            className="select-input"
            style={{ width: '100%', maxWidth: 'none', marginBottom: 6 }}
            placeholder="搜索目标节点..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <input
            className="select-input"
            style={{ width: '100%', maxWidth: 'none', marginBottom: 6 }}
            placeholder="链接说明（可选）"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
          />
          {candidates.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {candidates.map((c) => (
                <button
                  key={c.id}
                  className="btn"
                  style={{ justifyContent: 'space-between', width: '100%' }}
                  onClick={() => {
                    addNodeLink(store, nodeId, c.id, linkLabel.trim());
                    setQuery('');
                    setLinkLabel('');
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>+ {c.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            出链 Outgoing ({outgoing.length})
          </div>
          {outgoing.length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>暂无出链</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {outgoing.map((lk) => (
                <div key={lk.id} className="link-item">
                  <button className="link-jump" onClick={() => onJumpToNode(lk.target_node_id)}>
                    → {getLabel(lk.target_node_id)}
                    {lk.label ? ` (${lk.label})` : ''}
                  </button>
                  <button className="btn btn-danger" style={{ height: 24, padding: '0 6px' }} onClick={() => deleteNodeLink(store, lk.id)}>
                    删
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            入链 Backlinks ({incoming.length})
          </div>
          {incoming.length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>暂无反向引用</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {incoming.map((lk) => (
                <div key={lk.id} className="link-item">
                  <button className="link-jump" onClick={() => onJumpToNode(lk.source_node_id)}>
                    ← {getLabel(lk.source_node_id)}
                    {lk.label ? ` (${lk.label})` : ''}
                  </button>
                  <button className="btn btn-danger" style={{ height: 24, padding: '0 6px' }} onClick={() => deleteNodeLink(store, lk.id)}>
                    删
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
