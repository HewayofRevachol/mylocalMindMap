package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"mindmap-local/backend/internal/db"
	"mindmap-local/backend/internal/model"
	"mindmap-local/backend/internal/repo"
	"mindmap-local/backend/internal/srs"
)

func setupTestHandler(t *testing.T) (http.Handler, *db.Database) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	backupDir := filepath.Join(t.TempDir(), "backups")
	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	mux := http.NewServeMux()
	srv := NewServer(database, repo.New(database.SQL), srs.New(database.SQL), backupDir)
	srv.RegisterRoutes(mux)
	return LocalSecurityMiddleware(mux), database
}

func doReq(t *testing.T, h http.Handler, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, "http://127.0.0.1:8080"+path, &buf)
	req.Host = "127.0.0.1:8080"
	req.Header.Set("Origin", "http://127.0.0.1:8080")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestSecurityMiddlewareRejectsBadHostAndOrigin(t *testing.T) {
	h, _ := setupTestHandler(t)
	req := httptest.NewRequest("GET", "http://evil.com/api/maps", nil)
	req.Host = "evil.com"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil host, got %d", rec.Code)
	}

	req2 := httptest.NewRequest("POST", "http://127.0.0.1:8080/api/maps", bytes.NewBufferString(`{}`))
	req2.Host = "127.0.0.1:8080"
	req2.Header.Set("Origin", "https://attacker.example")
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin post, got %d", rec2.Code)
	}
}

func TestFullLifecycleMutationsFSRSAndBackup(t *testing.T) {
	h, _ := setupTestHandler(t)

	// 1. Create map
	rec := doReq(t, h, "POST", "/api/maps", map[string]string{"title": "测试导图", "layout_type": "logic_right"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create map status %d: %s", rec.Code, rec.Body.String())
	}
	var m model.Map
	_ = json.Unmarshal(rec.Body.Bytes(), &m)

	// 2. Mutate: add recall node + normal node + link
	child1 := "node-c1"
	child2 := "node-c2"
	pid := m.RootID
	mutReq := model.MutationRequest{
		BaseRevision: 1,
		Batch: model.MutationBatch{
			Upserts: model.MutationUpserts{
				Nodes: []model.Node{
					{ID: child1, MapID: m.ID, ParentID: &pid, NodeRole: "normal", SortOrder: 1024, ContentJSON: `[{"runs":[{"text":"概念A"}]}]`, IsRecall: 1},
					{ID: child2, MapID: m.ID, ParentID: &pid, NodeRole: "normal", SortOrder: 2048, ContentJSON: `[{"runs":[{"text":"概念B"}]}]`, IsRecall: 0},
				},
				NodeLinks: []model.NodeLink{
					{ID: "link-1", MapID: m.ID, SourceNodeID: child1, TargetNodeID: child2, Label: "参见"},
				},
			},
		},
	}
	rec = doReq(t, h, "POST", "/api/maps/"+m.ID+"/mutations", mutReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("mutations status %d: %s", rec.Code, rec.Body.String())
	}
	var mutResp model.MutationResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &mutResp)
	if mutResp.Revision != 2 || len(mutResp.SRSCards) != 1 {
		t.Fatalf("unexpected mutResp: %+v", mutResp)
	}

	// 3. Stale revision returns 409 Conflict
	rec = doReq(t, h, "POST", "/api/maps/"+m.ID+"/mutations", mutReq)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 conflict, got %d", rec.Code)
	}

	// 4. SRS Queue (full + branch-scoped), Review, and Undo
	rec = doReq(t, h, "GET", "/api/maps/"+m.ID+"/srs/queue?new_limit=30&scope_node_ids="+child2, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("scoped srs queue status %d", rec.Code)
	}
	var scopedQ model.SRSQueueResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &scopedQ)
	if scopedQ.TotalCount != 0 {
		t.Fatalf("expected 0 cards in child2 scope, got %d", scopedQ.TotalCount)
	}

	rec = doReq(t, h, "GET", "/api/maps/"+m.ID+"/srs/queue?new_limit=30&scope_node_ids="+child1, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("srs queue status %d", rec.Code)
	}
	var q model.SRSQueueResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &q)
	if q.TotalCount != 1 || q.Items[0].Card.NodeID != child1 {
		t.Fatalf("unexpected queue: %+v", q)
	}

	rec = doReq(t, h, "POST", "/api/srs/"+child1+"/review", model.SRSReviewRequest{Rating: 3})
	if rec.Code != http.StatusOK {
		t.Fatalf("srs review status %d: %s", rec.Code, rec.Body.String())
	}
	var revResp model.SRSReviewResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &revResp)
	if revResp.Card.Reps != 1 {
		t.Fatalf("expected reps=1, got %d", revResp.Card.Reps)
	}

	rec = doReq(t, h, "POST", "/api/srs/"+child1+"/undo", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("srs undo status %d: %s", rec.Code, rec.Body.String())
	}
	var undoResp model.SRSUndoResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &undoResp)
	if undoResp.Card.Reps != 0 || undoResp.Card.State != 0 {
		t.Fatalf("expected restored card reps=0 state=0, got %+v", undoResp.Card)
	}

	// 5. Export MD & JSON + Backup
	rec = doReq(t, h, "GET", "/api/maps/"+m.ID+"/export?format=md", nil)
	if rec.Code != http.StatusOK || !bytes.Contains(rec.Body.Bytes(), []byte("概念A")) {
		t.Fatalf("unexpected md export: %d %s", rec.Code, rec.Body.String())
	}
	rec = doReq(t, h, "POST", "/api/admin/backup", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("backup failed: %d %s", rec.Code, rec.Body.String())
	}
}
