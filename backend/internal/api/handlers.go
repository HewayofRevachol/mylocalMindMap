package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"mindmap-local/backend/internal/db"
	"mindmap-local/backend/internal/model"
	"mindmap-local/backend/internal/repo"
	"mindmap-local/backend/internal/srs"
	lansync "mindmap-local/backend/internal/sync"
)

type Server struct {
	db        *db.Database
	repo      *repo.Repository
	srs       *srs.Service
	syncMgr   *lansync.Manager
	backupDir string
}

func NewServer(database *db.Database, r *repo.Repository, s *srs.Service, backupDir string) *Server {
	return &Server{db: database, repo: r, srs: s, backupDir: backupDir}
}

func (s *Server) SetSyncManager(m *lansync.Manager) {
	s.syncMgr = m
}

func (s *Server) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/maps", s.handleListMaps)
	mux.HandleFunc("POST /api/maps", s.handleCreateMap)
	mux.HandleFunc("POST /api/maps/import", s.handleImportMap)
	mux.HandleFunc("POST /api/maps/benchmark", s.handleSeedBenchmark)
	mux.HandleFunc("GET /api/maps/{id}", s.handleGetMap)
	mux.HandleFunc("PATCH /api/maps/{id}", s.handleUpdateMap)
	mux.HandleFunc("DELETE /api/maps/{id}", s.handleDeleteMap)
	mux.HandleFunc("POST /api/maps/{id}/mutations", s.handleMutations)
	mux.HandleFunc("GET /api/maps/{id}/export", s.handleExportMap)
	mux.HandleFunc("GET /api/maps/{id}/srs/queue", s.handleSRSQueue)
	mux.HandleFunc("POST /api/srs/{nodeId}/review", s.handleSRSReview)
	mux.HandleFunc("POST /api/srs/{nodeId}/undo", s.handleSRSUndo)
	mux.HandleFunc("POST /api/admin/backup", s.handleBackup)
	mux.HandleFunc("GET /api/admin/sync/status", s.handleAdminSyncStatus)
	mux.HandleFunc("POST /api/admin/sync/enable", s.handleAdminSyncEnable)
	mux.HandleFunc("POST /api/admin/sync/disable", s.handleAdminSyncDisable)
	mux.HandleFunc("POST /api/admin/sync/pair-code", s.handleAdminSyncPairCode)
	mux.HandleFunc("DELETE /api/admin/sync/devices/{id}", s.handleAdminSyncDeleteDevice)
	mux.HandleFunc("GET /api/admin/sync/usb/status", s.handleAdminUSBStatus)
	mux.HandleFunc("POST /api/admin/sync/usb/connect", s.handleAdminUSBConnect)
	mux.HandleFunc("GET /api/admin/sync/file/export", s.handleAdminSyncFileExport)
	mux.HandleFunc("POST /api/admin/sync/file/import", s.handleAdminSyncFileImport)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleListMaps(w http.ResponseWriter, r *http.Request) {
	maps, err := s.repo.ListMaps(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"maps": maps})
}

func (s *Server) handleCreateMap(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title      string `json:"title"`
		LayoutType string `json:"layout_type"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	m, err := s.repo.CreateMap(r.Context(), strings.TrimSpace(body.Title), body.LayoutType)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func (s *Server) handleGetMap(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	snap, err := s.repo.GetMapSnapshot(r.Context(), id)
	if errors.Is(err, repo.ErrNotFound) {
		writeError(w, http.StatusNotFound, "map not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleUpdateMap(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Title      *string `json:"title"`
		LayoutType *string `json:"layout_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	m, err := s.repo.UpdateMap(r.Context(), id, body.Title, body.LayoutType)
	if errors.Is(err, repo.ErrNotFound) {
		writeError(w, http.StatusNotFound, "map not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) handleDeleteMap(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	err := s.repo.DeleteMap(r.Context(), id)
	if errors.Is(err, repo.ErrNotFound) {
		writeError(w, http.StatusNotFound, "map not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleMutations(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req model.MutationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid mutation payload")
		return
	}
	resp, err := s.repo.ApplyMutations(r.Context(), id, req)
	if errors.Is(err, repo.ErrNotFound) {
		writeError(w, http.StatusNotFound, "map not found")
		return
	}
	if errors.Is(err, repo.ErrRevisionConflict) {
		writeError(w, http.StatusConflict, "revision conflict: map was modified elsewhere")
		return
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleExportMap(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	format := r.URL.Query().Get("format")
	if format == "md" {
		md, err := s.repo.ExportMarkdown(r.Context(), id)
		if errors.Is(err, repo.ErrNotFound) {
			writeError(w, http.StatusNotFound, "map not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(md))
		return
	}
	snap, err := s.repo.GetMapSnapshot(r.Context(), id)
	if errors.Is(err, repo.ErrNotFound) {
		writeError(w, http.StatusNotFound, "map not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleImportMap(w http.ResponseWriter, r *http.Request) {
	var snap model.MapSnapshot
	if err := json.NewDecoder(r.Body).Decode(&snap); err != nil {
		writeError(w, http.StatusBadRequest, "invalid snapshot json")
		return
	}
	m, err := s.repo.ImportSnapshot(r.Context(), snap)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func (s *Server) handleSeedBenchmark(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title string `json:"title"`
		Count int    `json:"count"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Count <= 0 {
		body.Count = 3000
	}
	if body.Count > 10000 {
		body.Count = 10000
	}
	m, err := s.repo.SeedBenchmarkMap(r.Context(), body.Title, body.Count)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func (s *Server) handleSRSQueue(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	newLimit := 30
	if raw := r.URL.Query().Get("new_limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			newLimit = n
		}
	}
	var scopeIDs []string
	if rawScope := r.URL.Query().Get("scope_node_ids"); rawScope != "" {
		for _, part := range strings.Split(rawScope, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				scopeIDs = append(scopeIDs, trimmed)
			}
		}
	}
	q, err := s.srs.GetQueue(r.Context(), id, newLimit, scopeIDs...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, q)
}

func (s *Server) handleSRSReview(w http.ResponseWriter, r *http.Request) {
	nodeID := r.PathValue("nodeId")
	var req model.SRSReviewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	resp, err := s.srs.ReviewCard(r.Context(), nodeID, req.Rating)
	if errors.Is(err, srs.ErrInvalidRating) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, srs.ErrCardNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSRSUndo(w http.ResponseWriter, r *http.Request) {
	nodeID := r.PathValue("nodeId")
	resp, err := s.srs.UndoReview(r.Context(), nodeID)
	if errors.Is(err, srs.ErrNoRevlogToUndo) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleBackup(w http.ResponseWriter, r *http.Request) {
	path, err := s.db.Backup(r.Context(), s.backupDir, 10)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"backup_path": path})
}

func (s *Server) handleAdminSyncStatus(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	st, err := s.syncMgr.AdminStatus(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminSyncEnable(w http.ResponseWriter, _ *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	st, err := s.syncMgr.Enable()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminSyncDisable(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	if err := s.syncMgr.Disable(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	st, err := s.syncMgr.AdminStatus(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminSyncPairCode(w http.ResponseWriter, _ *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	st, err := s.syncMgr.RefreshPairCode()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminSyncDeleteDevice(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	id := r.PathValue("id")
	if err := s.syncMgr.DeleteDevice(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleAdminUSBStatus(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	st, err := s.syncMgr.GetUSBStatus(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminUSBConnect(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	usbSt, adminSt, err := s.syncMgr.ConnectUSB(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"usb":  usbSt,
		"sync": adminSt,
	})
}

func (s *Server) handleAdminSyncFileExport(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	bundle, err := s.syncMgr.ExportOfflineSyncBundle(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, bundle)
}

func (s *Server) handleAdminSyncFileImport(w http.ResponseWriter, r *http.Request) {
	if s.syncMgr == nil {
		writeError(w, http.StatusServiceUnavailable, "sync manager not configured")
		return
	}
	var req lansync.ExchangeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid mobile sync file json")
		return
	}
	resp, err := s.syncMgr.ImportOfflineClientBundle(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resp)
}
