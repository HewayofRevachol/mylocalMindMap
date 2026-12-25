import type {
  LayoutType,
  MapMeta,
  MapSnapshot,
  MutationBatch,
  RatingPreview,
  SRSCardEntity,
  SRSQueueItem,
} from '../core/schema';

export class ConflictError extends Error {
  constructor(message = 'revision conflict') {
    super(message);
    this.name = 'ConflictError';
  }
}

async function handleJson<T>(res: Response): Promise<T> {
  if (res.status === 409) {
    throw new ConflictError('导图已在其他标签页或窗口更新，请刷新以防覆盖');
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async listMaps(): Promise<MapMeta[]> {
    const res = await fetch('/api/maps');
    const data = await handleJson<{ maps: MapMeta[] }>(res);
    return data.maps ?? [];
  },

  async createMap(title: string, layoutType: LayoutType = 'logic_right'): Promise<MapMeta> {
    const res = await fetch('/api/maps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, layout_type: layoutType }),
    });
    return handleJson<MapMeta>(res);
  },

  async updateMap(id: string, patch: { title?: string; layout_type?: LayoutType }): Promise<MapMeta> {
    const res = await fetch(`/api/maps/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return handleJson<MapMeta>(res);
  },

  async deleteMap(id: string): Promise<void> {
    const res = await fetch(`/api/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await handleJson<{ deleted: boolean }>(res);
  },

  async getMapSnapshot(id: string): Promise<MapSnapshot> {
    const res = await fetch(`/api/maps/${encodeURIComponent(id)}`);
    return handleJson<MapSnapshot>(res);
  },

  async applyMutations(
    mapId: string,
    baseRevision: number,
    batch: MutationBatch,
    keepalive = false,
  ): Promise<{ revision: number; srs_cards?: SRSCardEntity[] }> {
    const res = await fetch(`/api/maps/${encodeURIComponent(mapId)}/mutations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_revision: baseRevision, batch }),
      keepalive,
    });
    return handleJson<{ revision: number; srs_cards?: SRSCardEntity[] }>(res);
  },

  async exportMap(id: string, format: 'json' | 'md'): Promise<string> {
    const res = await fetch(`/api/maps/${encodeURIComponent(id)}/export?format=${format}`);
    if (!res.ok) throw new Error(`导出失败 (${res.status})`);
    return res.text();
  },

  async importMap(snapshot: MapSnapshot): Promise<MapMeta> {
    const res = await fetch('/api/maps/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    return handleJson<MapMeta>(res);
  },

  async seedBenchmarkMap(count = 3000): Promise<MapMeta> {
    const res = await fetch('/api/maps/benchmark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: `压测导图 (${count} 节点)`, count }),
    });
    return handleJson<MapMeta>(res);
  },

  async getSRSQueue(
    mapId: string,
    newLimit = 30,
    scopeNodeIds?: string[],
  ): Promise<{
    map_id: string;
    now: number;
    due_count: number;
    new_count: number;
    total_count: number;
    items: SRSQueueItem[];
  }> {
    const params = new URLSearchParams({ new_limit: String(newLimit) });
    if (scopeNodeIds && scopeNodeIds.length > 0) {
      params.set('scope_node_ids', scopeNodeIds.join(','));
    }
    const res = await fetch(`/api/maps/${encodeURIComponent(mapId)}/srs/queue?${params.toString()}`);
    return handleJson(res);
  },

  async reviewSRSCard(
    nodeId: string,
    rating: 1 | 2 | 3 | 4,
  ): Promise<{ card: SRSCardEntity; revlog_id: string; previews: RatingPreview[] }> {
    const res = await fetch(`/api/srs/${encodeURIComponent(nodeId)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating }),
    });
    return handleJson(res);
  },

  async undoSRSCard(
    nodeId: string,
  ): Promise<{ card: SRSCardEntity; undone_revlog_id: string; previews: RatingPreview[] }> {
    const res = await fetch(`/api/srs/${encodeURIComponent(nodeId)}/undo`, {
      method: 'POST',
    });
    return handleJson(res);
  },

  async triggerBackup(): Promise<{ backup_path: string }> {
    const res = await fetch('/api/admin/backup', { method: 'POST' });
    return handleJson(res);
  },
};
