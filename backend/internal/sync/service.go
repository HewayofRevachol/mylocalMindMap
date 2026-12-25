package lansync

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"mindmap-local/backend/internal/repo"
	"mindmap-local/backend/internal/srs"
)

var (
	ErrInvalidPairCode = errors.New("invalid or expired pair code")
	ErrUnauthorized    = errors.New("unauthorized device token")
)

type Manager struct {
	db       *sql.DB
	repo     *repo.Repository
	srs      *srs.Service
	serverID string
	port     int

	mu            sync.Mutex
	enabled       bool
	httpServer    *http.Server
	udpConn       *net.UDPConn
	pairCode      string
	pairExpiresAt int64
}

func NewManager(db *sql.DB, r *repo.Repository, s *srs.Service, syncPort int) (*Manager, error) {
	if syncPort <= 0 {
		syncPort = 18428
	}
	sid, err := ensureServerID(db)
	if err != nil {
		return nil, err
	}
	return &Manager{
		db:       db,
		repo:     r,
		srs:      s,
		serverID: sid,
		port:     syncPort,
	}, nil
}

func ensureServerID(db *sql.DB) (string, error) {
	var val string
	err := db.QueryRow(`SELECT value FROM sync_meta WHERE key = 'server_id'`).Scan(&val)
	if err == nil && val != "" {
		return val, nil
	}
	sid := uuid.NewString()
	if _, err := db.Exec(`INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('server_id', ?)`, sid); err != nil {
		return "", err
	}
	return sid, nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func randomDigits(n int) string {
	var b strings.Builder
	for i := 0; i < n; i++ {
		v, err := rand.Int(rand.Reader, big.NewInt(10))
		if err != nil {
			b.WriteByte('0')
		} else {
			b.WriteByte(byte('0' + v.Int64()))
		}
	}
	return b.String()
}

func randomHexToken(byteLen int) (string, error) {
	buf := make([]byte, byteLen)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func (m *Manager) Enable() (*AdminSyncStatus, error) {
	m.mu.Lock()
	if m.enabled {
		if time.Now().UnixMilli() >= m.pairExpiresAt || m.pairCode == "" {
			m.pairCode = randomDigits(6)
			m.pairExpiresAt = time.Now().Add(10 * time.Minute).UnixMilli()
		}
		m.mu.Unlock()
		return m.AdminStatus(context.Background())
	}

	addr := fmt.Sprintf("0.0.0.0:%d", m.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		m.mu.Unlock()
		return nil, fmt.Errorf("listen LAN sync %s: %w", addr, err)
	}

	srv := &http.Server{
		Handler:           m.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	m.httpServer = srv
	m.enabled = true
	m.pairCode = randomDigits(6)
	m.pairExpiresAt = time.Now().Add(10 * time.Minute).UnixMilli()
	m.startDiscoveryLocked()
	m.mu.Unlock()
	_, _ = m.db.Exec(`INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('sync_enabled', '1')`)

	go func() {
		_ = srv.Serve(ln)
	}()

	return m.AdminStatus(context.Background())
}

func (m *Manager) AutoStartIfEnabled() {
	var v string
	if err := m.db.QueryRow(`SELECT value FROM sync_meta WHERE key = 'sync_enabled'`).Scan(&v); err == nil && v == "1" {
		_, _ = m.Enable()
	}
}

func (m *Manager) Disable() error {
	_, _ = m.db.Exec(`INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('sync_enabled', '0')`)
	return m.Shutdown()
}

func (m *Manager) Shutdown() error {
	m.mu.Lock()
	srv := m.httpServer
	udp := m.udpConn
	m.httpServer = nil
	m.udpConn = nil
	m.enabled = false
	m.pairCode = ""
	m.pairExpiresAt = 0
	m.mu.Unlock()

	if udp != nil {
		_ = udp.Close()
	}
	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return srv.Shutdown(ctx)
	}
	return nil
}

func (m *Manager) RefreshPairCode() (*AdminSyncStatus, error) {
	m.mu.Lock()
	m.pairCode = randomDigits(6)
	m.pairExpiresAt = time.Now().Add(10 * time.Minute).UnixMilli()
	m.mu.Unlock()
	return m.AdminStatus(context.Background())
}

func (m *Manager) PairDevice(ctx context.Context, code, deviceName string) (*PairResponse, error) {
	m.mu.Lock()
	expected := m.pairCode
	expires := m.pairExpiresAt
	m.mu.Unlock()

	trimmed := strings.TrimSpace(code)
	if expected == "" || time.Now().UnixMilli() > expires || len(trimmed) != len(expected) ||
		subtle.ConstantTimeCompare([]byte(trimmed), []byte(expected)) != 1 {
		return nil, ErrInvalidPairCode
	}
	if strings.TrimSpace(deviceName) == "" {
		deviceName = "Android 设备"
	}
	token, err := randomHexToken(32)
	if err != nil {
		return nil, err
	}
	devID := uuid.NewString()
	now := time.Now().UnixMilli()
	_, err = m.db.ExecContext(ctx, `
		INSERT INTO sync_devices (id, name, token_hash, created_at, last_sync_at)
		VALUES (?, ?, ?, ?, ?)`,
		devID, strings.TrimSpace(deviceName), hashToken(token), now, 0,
	)
	if err != nil {
		return nil, err
	}
	return &PairResponse{
		ServerID:    m.serverID,
		DeviceID:    devID,
		DeviceToken: token,
	}, nil
}

func (m *Manager) VerifyDeviceToken(ctx context.Context, token string) (string, error) {
	if token == "" {
		return "", ErrUnauthorized
	}
	var id string
	err := m.db.QueryRowContext(ctx, `SELECT id FROM sync_devices WHERE token_hash = ?`, hashToken(token)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrUnauthorized
	}
	if err != nil {
		return "", err
	}
	return id, nil
}

func (m *Manager) ListDevices(ctx context.Context) ([]DeviceInfo, error) {
	rows, err := m.db.QueryContext(ctx, `
		SELECT id, name, created_at, last_sync_at FROM sync_devices ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]DeviceInfo, 0)
	for rows.Next() {
		var d DeviceInfo
		if err := rows.Scan(&d.ID, &d.Name, &d.CreatedAt, &d.LastSyncAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (m *Manager) DeleteDevice(ctx context.Context, id string) error {
	_, err := m.db.ExecContext(ctx, `DELETE FROM sync_devices WHERE id = ?`, id)
	return err
}

func (m *Manager) AdminStatus(ctx context.Context) (*AdminSyncStatus, error) {
	devices, err := m.ListDevices(ctx)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	enabled := m.enabled
	code := m.pairCode
	expires := m.pairExpiresAt
	m.mu.Unlock()

	if time.Now().UnixMilli() > expires {
		code = ""
		expires = 0
	}

	ips := detectLanIPs()
	urls := make([]string, 0, len(ips))
	for _, ip := range ips {
		urls = append(urls, fmt.Sprintf("http://%s:%d", ip, m.port))
	}

	var qrPayload string
	if enabled && code != "" && len(ips) > 0 {
		b, _ := json.Marshal(map[string]any{
			"v":         ProtocolVersion,
			"server_id": m.serverID,
			"ip":        ips[0],
			"ips":       ips,
			"port":      m.port,
			"pair_code": code,
		})
		qrPayload = string(b)
	}

	return &AdminSyncStatus{
		Enabled:       enabled,
		Port:          m.port,
		ServerID:      m.serverID,
		URLs:          urls,
		PairCode:      code,
		PairExpiresAt: expires,
		QRPayload:     qrPayload,
		Devices:       devices,
	}, nil
}

func detectLanIPs() []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var primary, secondary []string
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		lower := strings.ToLower(iface.Name)
		isVirtual := strings.Contains(lower, "vethernet") ||
			strings.Contains(lower, "vmware") ||
			strings.Contains(lower, "virtualbox") ||
			strings.Contains(lower, "wsl") ||
			strings.Contains(lower, "docker") ||
			strings.Contains(lower, "tailscale")
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipNet.IP.To4()
			if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() || !ip.IsPrivate() {
				continue
			}
			if isVirtual {
				secondary = append(secondary, ip.String())
			} else {
				primary = append(primary, ip.String())
			}
		}
	}
	return append(primary, secondary...)
}
