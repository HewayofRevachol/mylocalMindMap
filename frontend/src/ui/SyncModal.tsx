import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type LanSyncStatus, type UsbSyncStatus } from '../services/api';

export interface SyncModalProps {
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function formatTime(ms: number): string {
  if (!ms) return '尚未同步';
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function SyncModal({ onClose, onNotify }: SyncModalProps) {
  const [status, setStatus] = useState<LanSyncStatus | null>(null);
  const [usb, setUsb] = useState<UsbSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [st, u] = await Promise.all([api.getLanSyncStatus(), api.getUsbSyncStatus()]);
      setStatus(st);
      setUsb(u);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '加载同步状态失败');
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!status) return;
    setBusy(true);
    try {
      const next = status.enabled ? await api.disableLanSync() : await api.enableLanSync();
      setStatus(next);
      onNotify(next.enabled ? '局域网手机同步已开启' : '局域网手机同步已关闭');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '切换同步状态失败');
    } finally {
      setBusy(false);
    }
  };

  const refreshCode = async () => {
    setBusy(true);
    try {
      setStatus(await api.refreshLanPairCode());
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    await api.deleteLanSyncDevice(id);
    await load();
    onNotify('已解绑设备');
  };

  const connectUsb = async () => {
    setBusy(true);
    try {
      const res = await api.connectUsbSync();
      setUsb(res.usb);
      setStatus(res.sync);
      onNotify(res.usb.message || 'USB 同步通道检查完成');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '建立 USB 同步通道失败');
    } finally {
      setBusy(false);
    }
  };

  const exportFileBundle = async () => {
    setBusy(true);
    try {
      const text = await api.exportOfflineSyncBundle();
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mindmap-sync-bundle.json';
      a.click();
      URL.revokeObjectURL(url);
      onNotify('已导出全量同步包 mindmap-sync-bundle.json');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '导出同步包失败');
    } finally {
      setBusy(false);
    }
  };

  const importMobileFile = async (file: File) => {
    setBusy(true);
    try {
      const res = await api.importOfflineMobileSync(await file.text());
      onNotify(`合并成功：更新 ${res.applied_patches} 条学习标记，合并 ${res.applied_revlogs} 条复习日志（刷新页面可见最新进度）`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '导入手机进度失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="search-backdrop" data-input-isolated="true" onMouseDown={onClose}>
      <div
        className="search-modal"
        style={{ width: 510, maxHeight: '84vh', padding: 18, gap: 12, overflowY: 'auto' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 15 }}>📱 手机同步（Wi-Fi / USB 数据线）</strong>
          <button className="btn" onClick={onClose}>关闭</button>
        </div>

        {!status ? (
          <div style={{ fontSize: 13, color: '#64748b' }}>正在加载同步状态…</div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '10px 12px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  状态：{status.enabled ? '🟢 已开启（仅暴露 /api/sync/*）' : '⚪ 未开启'}
                </div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                  同步端口：{status.port} · 自动支持同 Wi-Fi 局域网发现
                </div>
              </div>
              <button className={`btn${status.enabled ? ' btn-danger' : ' btn-primary'}`} disabled={busy} onClick={() => void toggle()}>
                {status.enabled ? '关闭同步' : '开启同步'}
              </button>
            </div>

            {status.enabled && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, background: '#f0f9ff', padding: 12, borderRadius: 8, border: '1px solid #bae6fd' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: '#0369a1', fontWeight: 600 }}>6 位配对码（10 分钟有效）</span>
                  <button className="btn" disabled={busy} onClick={() => void refreshCode()}>刷新配对码</button>
                </div>
                <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 6, textAlign: 'center', color: '#0f172a', fontFamily: 'Consolas, monospace' }}>
                  {status.pair_code || '------'}
                </div>
                <div style={{ fontSize: 12, color: '#334155' }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>本机局域网地址：</div>
                  {status.urls.length === 0 ? (
                    <div style={{ color: '#b45309' }}>未检测到局域网 IPv4，请确认已连接 Wi-Fi</div>
                  ) : (
                    status.urls.map((u) => (
                      <div key={u} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <code style={{ fontSize: 12 }}>{u}</code>
                        <button className="btn" style={{ height: 24 }} onClick={() => { void navigator.clipboard.writeText(u); onNotify('已复制同步地址'); }}>复制</button>
                      </div>
                    ))
                  )}
                </div>
                <div style={{ fontSize: 11, color: '#475569' }}>
                  手机端连上同一 Wi-Fi 后点「自动发现 PC」或填入地址与配对码即可完成绑定；首次若连不上请在 Windows 防火墙放行端口 {status.port}。
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#f0fdf4', padding: 12, borderRadius: 8, border: '1px solid #bbf7d0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: '#166534' }}>🔌 USB 数据线直连（免 Wi-Fi / 免防火墙）</div>
                  <div style={{ fontSize: 11, color: '#15803d', marginTop: 2 }}>
                    通过 ADB 端口转发打通 <code>{usb?.reverse_url || `http://127.0.0.1:${status.port}`}</code>
                  </div>
                </div>
                <button className="btn btn-primary" disabled={busy} onClick={() => void connectUsb()}>
                  一键建立 USB 通道
                </button>
              </div>
              {usb && usb.devices.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {usb.devices.map((d) => (
                    <div key={d.serial} style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', background: '#ffffff', padding: '5px 8px', borderRadius: 6, border: '1px solid #dcfce7' }}>
                      <span>{d.model} ({d.serial})</span>
                      <span style={{ fontWeight: 600, color: d.reversed ? '#15803d' : d.state === 'device' ? '#0369a1' : '#b45309' }}>
                        {d.reversed ? '🟢 隧道已就绪' : d.error || (d.state === 'device' ? '已连接，点右上建立通道' : d.state)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {usb?.message && <div style={{ fontSize: 11, color: '#334155' }}>{usb.message}</div>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: '#f8fafc', padding: '10px 12px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 600 }}>📁 USB 离线同步包（免开 USB 调试）</div>
                <div style={{ fontSize: 11, color: '#64748b' }}>通过数据线文件传输导入/导出 .json 同步包</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" disabled={busy} onClick={() => void exportFileBundle()}>导出同步包</button>
                <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>导入手机进度</button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importMobileFile(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>已配对设备 ({status.devices.length})</div>
              {status.devices.length === 0 ? (
                <div style={{ fontSize: 12, color: '#94a3b8' }}>暂无已配对手机</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 140, overflowY: 'auto' }}>
                  {status.devices.map((d) => (
                    <div key={d.id} className="link-item">
                      <div>
                        <div style={{ fontWeight: 600 }}>{d.name}</div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>最近同步：{formatTime(d.last_sync_at)}</div>
                      </div>
                      <button className="btn btn-danger" style={{ height: 26 }} onClick={() => void revoke(d.id)}>解绑</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
