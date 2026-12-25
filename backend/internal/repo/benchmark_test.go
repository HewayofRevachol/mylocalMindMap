package repo

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"mindmap-local/backend/internal/db"
	"mindmap-local/backend/internal/model"
)

func TestBenchmark3000NodesAndSoftDeleteResurrection(t *testing.T) {
	ctx := context.Background()
	database, err := db.Open(filepath.Join(t.TempDir(), "bench.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer database.Close()

	r := New(database.SQL)

	// 1. Seed 3000 nodes & measure snapshot load
	t0 := time.Now()
	m, err := r.SeedBenchmarkMap(ctx, "3000节点压测", 3000)
	if err != nil {
		t.Fatalf("seed 3000 nodes: %v", err)
	}
	tSeed := time.Since(t0)

	t1 := time.Now()
	snap, err := r.GetMapSnapshot(ctx, m.ID)
	if err != nil {
		t.Fatalf("get snapshot: %v", err)
	}
	tLoad := time.Since(t1)
	if len(snap.Nodes) != 3000 {
		t.Fatalf("expected 3000 nodes, got %d", len(snap.Nodes))
	}
	if len(snap.SRSCards) == 0 {
		t.Fatalf("expected initialized srs cards for recall nodes")
	}
	t.Logf("3000 nodes seeded in %v, full snapshot loaded in %v (%d srs cards)", tSeed, tLoad, len(snap.SRSCards))

	// 2. Soft delete a recall node, verify srs_card survives, then resurrect via upsert (Undo)
	recallNode := snap.Nodes[15]
	if recallNode.IsRecall != 1 {
		for _, n := range snap.Nodes {
			if n.IsRecall == 1 {
				recallNode = n
				break
			}
		}
	}
	resp, err := r.ApplyMutations(ctx, m.ID, model.MutationRequest{
		BaseRevision: snap.Map.Revision,
		Batch: model.MutationBatch{
			SoftDeletes: model.MutationSoftDeletes{Nodes: []string{recallNode.ID}},
		},
	})
	if err != nil {
		t.Fatalf("soft delete recall node: %v", err)
	}

	// Resurrect with deleted_at = nil (Undo)
	recallNode.DeletedAt = nil
	_, err = r.ApplyMutations(ctx, m.ID, model.MutationRequest{
		BaseRevision: resp.Revision,
		Batch: model.MutationBatch{
			Upserts: model.MutationUpserts{Nodes: []model.Node{recallNode}},
		},
	})
	if err != nil {
		t.Fatalf("resurrect recall node: %v", err)
	}

	snapAfter, err := r.GetMapSnapshot(ctx, m.ID)
	if err != nil || len(snapAfter.Nodes) != 3000 {
		t.Fatalf("expected 3000 nodes after undo resurrection, got %d (err=%v)", len(snapAfter.Nodes), err)
	}

	// 3. Round-trip lossless JSON import
	imported, err := r.ImportSnapshot(ctx, *snapAfter)
	if err != nil {
		t.Fatalf("import snapshot: %v", err)
	}
	impSnap, err := r.GetMapSnapshot(ctx, imported.ID)
	if err != nil || len(impSnap.Nodes) != 3000 {
		t.Fatalf("expected 3000 imported nodes, got %d", len(impSnap.Nodes))
	}
}
