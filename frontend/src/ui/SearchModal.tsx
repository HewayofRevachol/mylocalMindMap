import { useEffect, useMemo, useRef, useState } from 'react';
import type { MindMapStore } from '../core/store';

export interface SearchModalProps {
  store: MindMapStore;
  getPlainText: (nodeId: string) => string;
  onSelect: (nodeId: string) => void;
  onClose: () => void;
}

export function SearchModal({ store, getPlainText, onSelect, onClose }: SearchModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: Array<{ id: string; text: string; isRecall: boolean }> = [];
    for (const n of Object.values(store.doc.nodes)) {
      if (n.deleted_at !== null) continue;
      const text = getPlainText(n.id).replace(/\n/g, ' ');
      if (!q || text.toLowerCase().includes(q)) {
        list.push({ id: n.id, text: text || '(空节点)', isRecall: n.is_recall === 1 });
        if (list.length >= 60) break;
      }
    }
    return list;
  }, [query, store.doc.nodes, getPlainText]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  return (
    <div className="search-backdrop" data-input-isolated="true" onMouseDown={onClose}>
      <div className="search-modal" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          className="search-input"
          placeholder="搜索当前导图节点（支持全文检索，↑↓ 导航，Enter 跳转）..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && results[activeIdx]) {
              e.preventDefault();
              onSelect(results[activeIdx].id);
            }
          }}
        />
        <div className="search-list">
          {results.length === 0 ? (
            <div style={{ padding: 16, fontSize: 13, color: '#94a3b8' }}>未找到匹配节点</div>
          ) : (
            results.map((r, idx) => (
              <div
                key={r.id}
                className={`search-row${idx === activeIdx ? ' active' : ''}`}
                onClick={() => onSelect(r.id)}
              >
                {r.isRecall && (
                  <span style={{ color: '#7c3aed', fontWeight: 700, marginRight: 6 }}>[回忆]</span>
                )}
                {r.text}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
