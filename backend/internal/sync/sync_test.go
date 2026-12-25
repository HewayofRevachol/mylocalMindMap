package lansync

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"mindmap-local/backend/internal/db"
	"mindmap-local/backend/internal/model"
	"mindmap-local/backend/internal/repo"
	"mindmap-local/backend/internal/srs"
)

func setupSyncTest(t *testing.T) (*Manager, *repo.Repository, *srs.Service) {
	t.Helper()
	database, err := db.Open(filepath.Join(t.TempDir(), "sync.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	r := repo.New(database.SQL)
	s := srs.New(database.SQL)
	m, err := NewManager(database.SQL, r, s, 19428)
	if err != nil {
		t.Fatalf("new manager: %v", err)
	}
	return m, r, s
}

func TestPairingAuthAndRevocation(t *testing.T) {
	mgr, _, _ := setupSyncTest(t)
	st, err := mgr.RefreshPairCode()
	if err != nil || len(st.PairCode) != 6 {
		t.Fatalf("expected 6-digit pair code, got %+v err=%v", st, err)
	}
	h := mgr.Handler()

	// Wrong pair code -> 403
	body, _ := json.Marshal(PairRequest{PairCode: "000000", DeviceName: "Xiaomi"})
	req := httptest.NewRequest("POST", "/api/sync/pair", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for bad code, got %d", rec.Code)
	}

	// Correct pair code -> 200 + token
	body, _ = json.Marshal(PairRequest{PairCode: st.PairCode, DeviceName: "Xiaomi 15"})
	req = httptest.NewRequest("POST", "/api/sync/pair", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 pair, got %d: %s", rec.Code, rec.Body.String())
	}
	var pr PairResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &pr)
	if pr.DeviceToken == "" || pr.ServerID == "" {
		t.Fatalf("invalid pair response: %+v", pr)
	}

	// Authorized status -> 200
	req = httptest.NewRequest("GET", "/api/sync/status", nil)
	req.Header.Set("Authorization", "Bearer "+pr.DeviceToken)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 status, got %d", rec.Code)
	}

	// Revoke device -> 401
	_ = mgr.DeleteDevice(context.Background(), pr.DeviceID)
	req = httptest.NewRequest("GET", "/api/sync/status", nil)
	req.Header.Set("Authorization", "Bearer "+pr.DeviceToken)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after revocation, got %d", rec.Code)
	}
}

func TestZeroConflictLearningMergeAndFSRSReplay(t *testing.T) {
	ctx := context.Background()
	mgr, r, srsSvc := setupSyncTest(t)

	mp, err := r.CreateMap(ctx, "考研政治", "logic_right")
	if err != nil {
		t.Fatal(err)
	}
	pid := mp.RootID
	nodeID := "node-recall-1"
	t0 := time.Now().Add(-2 * time.Hour).UnixMilli()
	_, err = r.ApplyMutations(ctx, mp.ID, model.MutationRequest{
		BaseRevision: 1,
		Batch: model.MutationBatch{
			Upserts: model.MutationUpserts{
				Nodes: []model.Node{{
					ID: nodeID, MapID: mp.ID, ParentID: &pid, NodeRole: "normal",
					SortOrder: 1024, ContentJSON: `[{"runs":[{"text":"原内容"}]}]`,
					IsRecall: 1, Mastery: 0, UpdatedAt: t0,
				}},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	// PC edits text later (t2), Android edits mastery earlier (t1: t0 < t1 < t2)
	t1 := t0 + 10_000
	t2 := t0 + 20_000
	_, err = r.ApplyMutations(ctx, mp.ID, model.MutationRequest{
		BaseRevision: 2,
		Batch: model.MutationBatch{
			Upserts: model.MutationUpserts{
				Nodes: []model.Node{{
					ID: nodeID, MapID: mp.ID, ParentID: &pid, NodeRole: "normal",
					SortOrder: 1024, ContentJSON: `[{"runs":[{"text":"PC更新后内容"}]}]`,
					IsRecall: 1, Mastery: 0, UpdatedAt: t2,
				}},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	// PC also performs a review, while Android performed another review offline
	pcRev, err := srsSvc.ReviewCard(ctx, nodeID, 3)
	if err != nil {
		t.Fatal(err)
	}
	mobileRevTime := time.Now().Add(-30 * time.Minute).UnixMilli()
	masteryTwo := 2
	resp, err := mgr.Exchange(ctx, "", ExchangeRequest{
		ClientTime:       time.Now().UnixMilli(),
		KnownMapVersions: map[string]string{},
		LearningPatches: []LearningPatch{{
			NodeID: nodeID, MapID: mp.ID, Mastery: &masteryTwo, UpdatedAt: t1,
		}},
		NewRevlogs: []model.SRSRevlog{{
			ID: "mobile-log-1", NodeID: nodeID, MapID: mp.ID, Rating: 4,
			ReviewTime: mobileRevTime, PrevCardJSON: "{}",
		}},
	})
	if err != nil {
		t.Fatalf("exchange failed: %v", err)
	}
	if resp.AppliedPatches != 1 || resp.AppliedRevlogs != 1 || resp.ReplayedCards != 1 {
		t.Fatalf("unexpected counts: %+v", resp)
	}

	// Verify PC text preserved AND Android mastery merged AND both revlogs replayed (reps == 2)
	snap, err := r.GetMapSnapshot(ctx, mp.ID)
	if err != nil {
		t.Fatal(err)
	}
	var gotNode *model.Node
	for i := range snap.Nodes {
		if snap.Nodes[i].ID == nodeID {
			gotNode = &snap.Nodes[i]
		}
	}
	if gotNode == nil || gotNode.Mastery != 2 || gotNode.ContentJSON != `[{"runs":[{"text":"PC更新后内容"}]}]` {
		t.Fatalf("merge mismatch: %+v", gotNode)
	}
	if len(snap.SRSCards) != 1 || snap.SRSCards[0].Reps != 2 {
		t.Fatalf("expected replayed reps=2, got %+v", snap.SRSCards)
	}

	// Android undoes PC's review via tombstone -> card replays back to reps == 1
	resp2, err := mgr.Exchange(ctx, "", ExchangeRequest{
		ClientTime:       time.Now().UnixMilli(),
		KnownMapVersions: map[string]string{mp.ID: resp.UpdatedMaps[0].SyncVersion},
		RevlogTombstones: []RevlogTombstone{{
			RevlogID: pcRev.RevlogID, NodeID: nodeID, MapID: mp.ID, DeletedAt: time.Now().UnixMilli(),
		}},
	})
	if err != nil || resp2.ReplayedCards != 1 {
		t.Fatalf("tombstone sync failed: %v %+v", err, resp2)
	}
	snap2, _ := r.GetMapSnapshot(ctx, mp.ID)
	if len(snap2.SRSCards) != 1 || snap2.SRSCards[0].Reps != 1 {
		t.Fatalf("expected reps=1 after tombstone, got %+v", snap2.SRSCards)
	}
}
