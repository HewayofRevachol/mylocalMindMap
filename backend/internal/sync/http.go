package lansync

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"
)

func (m *Manager) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/sync/ping", m.handlePing)
	mux.HandleFunc("POST /api/sync/pair", m.handlePair)
	mux.HandleFunc("GET /api/sync/status", m.withAuth(m.handleStatus))
	mux.HandleFunc("POST /api/sync/exchange", m.withAuth(m.handleExchange))
	return mux
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (m *Manager) withAuth(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		if !strings.HasPrefix(strings.ToLower(auth), "bearer ") {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing bearer token"})
			return
		}
		token := strings.TrimSpace(auth[7:])
		devID, err := m.VerifyDeviceToken(r.Context(), token)
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized device"})
			return
		}
		next(w, r, devID)
	}
}

func (m *Manager) handlePing(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, DiscoveryAnnouncement{
		ServerID: m.serverID,
		Port:     m.port,
		Name:     "MindMap Local PC",
		Protocol: ProtocolVersion,
	})
}

func (m *Manager) handlePair(w http.ResponseWriter, r *http.Request) {
	var req PairRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	resp, err := m.PairDevice(r.Context(), req.PairCode, req.DeviceName)
	if errors.Is(err, ErrInvalidPairCode) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (m *Manager) handleStatus(w http.ResponseWriter, r *http.Request, _ string) {
	resp, err := m.GetClientStatus(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (m *Manager) handleExchange(w http.ResponseWriter, r *http.Request, devID string) {
	var req ExchangeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid exchange payload"})
		return
	}
	resp, err := m.Exchange(r.Context(), devID, req)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (m *Manager) startDiscoveryLocked() {
	addr := &net.UDPAddr{IP: net.IPv4zero, Port: DiscoveryUDPPort}
	conn, err := net.ListenUDP("udp4", addr)
	if err != nil {
		return
	}
	m.udpConn = conn
	payload, _ := json.Marshal(DiscoveryAnnouncement{
		ServerID: m.serverID,
		Port:     m.port,
		Name:     "MindMap Local PC",
		Protocol: ProtocolVersion,
	})
	go func() {
		buf := make([]byte, 256)
		for {
			_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
			n, remote, err := conn.ReadFromUDP(buf)
			if err != nil {
				if ne, ok := err.(net.Error); ok && ne.Timeout() {
					continue
				}
				return
			}
			if strings.TrimSpace(string(buf[:n])) == DiscoveryMagic {
				_, _ = conn.WriteToUDP(payload, remote)
			}
		}
	}()
}
