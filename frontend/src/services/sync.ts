import type { MutationBatch } from '../core/schema';
import type { MindMapStore } from '../core/store';
import { api, ConflictError } from './api';

export type SyncStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

interface DirtyPool {
  upserts: {
    nodes: Set<string>;
    boundaries: Set<string>;
    summaries: Set<string>;
    relationships: Set<string>;
    node_links: Set<string>;
  };
  softDeletes: {
    nodes: Set<string>;
    boundaries: Set<string>;
    summaries: Set<string>;
    relationships: Set<string>;
    node_links: Set<string>;
  };
}

type TableKey = keyof DirtyPool['upserts'];
const TABLES: TableKey[] = ['nodes', 'boundaries', 'summaries', 'relationships', 'node_links'];

function emptyDirtyPool(): DirtyPool {
  return {
    upserts: {
      nodes: new Set(),
      boundaries: new Set(),
      summaries: new Set(),
      relationships: new Set(),
      node_links: new Set(),
    },
    softDeletes: {
      nodes: new Set(),
      boundaries: new Set(),
      summaries: new Set(),
      relationships: new Set(),
      node_links: new Set(),
    },
  };
}

function isDirtyPoolEmpty(pool: DirtyPool): boolean {
  return TABLES.every((t) => pool.upserts[t].size === 0 && pool.softDeletes[t].size === 0);
}

/**
 * Single-flight serial sync queue with debouncing, keepalive flush on pagehide/visibilitychange,
 * beforeunload guard, and BroadcastChannel multi-tab conflict detection.
 */
export class SyncService {
  private store: MindMapStore;
  private dirty: DirtyPool = emptyDirtyPool();
  private inFlight = false;
  private timer: number | null = null;
  private status: SyncStatus = 'saved';
  private errorMessage = '';
  private statusListeners = new Set<(status: SyncStatus, message: string) => void>();
  private multiTabListeners = new Set<(hasOtherTab: boolean) => void>();
  private channel: BroadcastChannel | null = null;
  private tabId = Math.random().toString(36).slice(2);
  private unsubMutation: (() => void) | null = null;

  constructor(store: MindMapStore) {
    this.store = store;
    this.unsubMutation = store.onMutation((batch) => this.enqueue(batch));
    this.bindLifecycleEvents();
    this.initBroadcastChannel();
  }

  public getStatus(): { status: SyncStatus; message: string } {
    return { status: this.status, message: this.errorMessage };
  }

  public onStatus(fn: (status: SyncStatus, message: string) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  public onMultiTab(fn: (hasOtherTab: boolean) => void): () => void {
    this.multiTabListeners.add(fn);
    return () => this.multiTabListeners.delete(fn);
  }

  public resetForNewMap(): void {
    this.dirty = emptyDirtyPool();
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.setStatus('saved', '');
    this.initBroadcastChannel();
  }

  public destroy(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.unsubMutation) this.unsubMutation();
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handlePageHide);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
  }

  private setStatus(status: SyncStatus, message = ''): void {
    this.status = status;
    this.errorMessage = message;
    for (const fn of this.statusListeners) fn(status, message);
  }

  public hasPendingChanges(): boolean {
    return this.inFlight || !isDirtyPoolEmpty(this.dirty);
  }

  private enqueue(batch: MutationBatch): void {
    for (const tbl of TABLES) {
      for (const entity of (batch.upserts[tbl] ?? []) as Array<{ id: string }>) {
        this.dirty.softDeletes[tbl].delete(entity.id);
        this.dirty.upserts[tbl].add(entity.id);
      }
      for (const id of batch.soft_deletes[tbl] ?? []) {
        this.dirty.upserts[tbl].delete(id);
        this.dirty.softDeletes[tbl].add(id);
      }
    }
    if (this.status !== 'conflict') {
      this.setStatus('dirty', '');
    }
    this.scheduleFlush(380);
  }

  private scheduleFlush(delayMs: number): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.flush(false);
    }, delayMs);
  }

  private buildBatchFromPool(pool: DirtyPool): MutationBatch {
    const batch: MutationBatch = { upserts: {}, soft_deletes: {} };
    for (const tbl of TABLES) {
      const ups: unknown[] = [];
      const dels: string[] = [];
      const rec = this.store.doc[tbl] as Record<string, { deleted_at: number | null } | undefined>;
      for (const id of pool.upserts[tbl]) {
        const entity = rec[id];
        if (entity && entity.deleted_at === null) ups.push(entity);
        else dels.push(id);
      }
      for (const id of pool.softDeletes[tbl]) {
        dels.push(id);
      }
      if (ups.length > 0) (batch.upserts as Record<string, unknown[]>)[tbl] = ups;
      if (dels.length > 0) (batch.soft_deletes as Record<string, string[]>)[tbl] = dels;
    }
    return batch;
  }

  private restorePool(failed: DirtyPool): void {
    for (const tbl of TABLES) {
      for (const id of failed.upserts[tbl]) {
        if (!this.dirty.softDeletes[tbl].has(id)) this.dirty.upserts[tbl].add(id);
      }
      for (const id of failed.softDeletes[tbl]) {
        if (!this.dirty.upserts[tbl].has(id)) this.dirty.softDeletes[tbl].add(id);
      }
    }
  }

  public async flush(keepalive = false): Promise<void> {
    if (this.status === 'conflict') return;
    if (isDirtyPoolEmpty(this.dirty)) return;
    if (this.inFlight && !keepalive) return;

    const snapshotPool = this.dirty;
    this.dirty = emptyDirtyPool();
    const batch = this.buildBatchFromPool(snapshotPool);

    const mapId = this.store.doc.map.id;
    const baseRev = this.store.doc.map.revision;

    if (keepalive) {
      // Best-effort keepalive flush on pagehide / visibilitychange
      try {
        void api.applyMutations(mapId, baseRev, batch, true);
      } catch {
        // ignore
      }
      return;
    }

    this.inFlight = true;
    this.setStatus('saving', '');

    try {
      const resp = await api.applyMutations(mapId, baseRev, batch, false);
      this.store.doc.map = { ...this.store.doc.map, revision: resp.revision };
      if (resp.srs_cards && resp.srs_cards.length > 0) {
        this.store.upsertSRSCards(resp.srs_cards);
      }
      this.inFlight = false;
      if (!isDirtyPoolEmpty(this.dirty)) {
        void this.flush(false);
      } else {
        this.setStatus('saved', '');
      }
    } catch (err) {
      this.inFlight = false;
      this.restorePool(snapshotPool);
      if (err instanceof ConflictError) {
        this.setStatus('conflict', err.message);
      } else {
        const msg = err instanceof Error ? err.message : '同步失败';
        this.setStatus('error', msg);
        // Retry automatically after 3 seconds
        this.scheduleFlush(3000);
      }
    }
  }

  private handleBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (this.hasPendingChanges()) {
      e.preventDefault();
      e.returnValue = '';
    }
  };

  private handlePageHide = (): void => {
    if (!isDirtyPoolEmpty(this.dirty)) {
      void this.flush(true);
    }
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden' && !isDirtyPoolEmpty(this.dirty)) {
      void this.flush(true);
    }
  };

  private bindLifecycleEvents(): void {
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('pagehide', this.handlePageHide);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private initBroadcastChannel(): void {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(`mindmap-local-map-${this.store.doc.map.id}`);
    ch.onmessage = (ev) => {
      const data = ev.data;
      if (!data || data.tabId === this.tabId) return;
      if (data.type === 'hello') {
        ch.postMessage({ type: 'ack', tabId: this.tabId });
        for (const fn of this.multiTabListeners) fn(true);
      } else if (data.type === 'ack') {
        for (const fn of this.multiTabListeners) fn(true);
      }
    };
    ch.postMessage({ type: 'hello', tabId: this.tabId });
    this.channel = ch;
  }
}
