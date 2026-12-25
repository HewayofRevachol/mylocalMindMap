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

  async getLanSyncStatus(): Promise<LanSyncStatus> {
    const res = await fetch('/api/admin/sync/status');
    return handleJson(res);
  },

  async enableLanSync(): Promise<LanSyncStatus> {
    const res = await fetch('/api/admin/sync/enable', { method: 'POST' });
    return handleJson(res);
  },

  async disableLanSync(): Promise<LanSyncStatus> {
    const res = await fetch('/api/admin/sync/disable', { method: 'POST' });
    return handleJson(res);
  },

  async refreshLanPairCode(): Promise<LanSyncStatus> {
    const res = await fetch('/api/admin/sync/pair-code', { method: 'POST' });
    return handleJson(res);
  },

  async deleteLanSyncDevice(id: string): Promise<void> {
    const res = await fetch(`/api/admin/sync/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await handleJson<{ deleted: boolean }>(res);
  },

  async getUsbSyncStatus(): Promise<UsbSyncStatus> {
    const res = await fetch('/api/admin/sync/usb/status');
    return handleJson(res);
  },

  async connectUsbSync(): Promise<{ usb: UsbSyncStatus; sync: LanSyncStatus }> {
    const res = await fetch('/api/admin/sync/usb/connect', { method: 'POST' });
    return handleJson(res);
  },

  async exportOfflineSyncBundle(): Promise<string> {
    const res = await fetch('/api/admin/sync/file/export');
    if (!res.ok) throw new Error(`导出同步包失败 (${res.status})`);
    return res.text();
  },

  async importOfflineMobileSync(jsonText: string): Promise<{ applied_patches: number; applied_revlogs: number; replayed_cards: number }> {
    const res = await fetch('/api/admin/sync/file/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jsonText,
    });
    return handleJson(res);
  },
};

export interface UsbDeviceInfo {
  serial: string;
  state: string;
  model: string;
  reversed: boolean;
  error?: string;
}

export interface UsbSyncStatus {
  adb_found: boolean;
  adb_path?: string;
  port: number;
  reverse_url: string;
  devices: UsbDeviceInfo[];
  message?: string;
}

export interface LanSyncDevice {
  id: string;
  name: string;
  created_at: number;
  last_sync_at: number;
}

export interface LanSyncStatus {
  enabled: boolean;
  port: number;
  server_id: string;
  urls: string[];
  pair_code?: string;
  pair_expires_at?: number;
  qr_payload?: string;
  devices: LanSyncDevice[];
}
