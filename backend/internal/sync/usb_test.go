package lansync

import (
	"context"
	"testing"
	"time"

	"mindmap-local/backend/internal/model"
)

func TestParseADBDevicesOutput(t *testing.T) {
	raw := `List of devices attached
* daemon started successfully
abc12345               device product:xuanyuan model:24129PN74C device:xuanyuan transport_id:1
def67890               unauthorized transport_id:2
ghi11111               offline
`
	devs := parseADBDevicesOutput(raw)
	if len(devs) != 3 {
		t.Fatalf("expected 3 devices, got %d: %+v", len(devs), devs)
	}
	if devs[0].Serial != "abc12345" || devs[0].State != "device" || devs[0].Model != "24129PN74C" {
		t.Fatalf("unexpected dev[0]: %+v", devs[0])
	}
	if devs[1].State != "unauthorized" || devs[2].State != "offline" {
		t.Fatalf("unexpected dev states: %+v", devs)
	}
}

func TestOfflineFileBundleExportAndImport(t *testing.T) {
	ctx := context.Background()
	mgr, r, _ := setupSyncTest(t)

	mp, err := r.CreateMap(ctx, "USB离线导图", "logic_right")
	if err != nil {
		t.Fatal(err)
	}
	pid := mp.RootID
	nodeID := "usb-node-1"
	now := time.Now().UnixMilli()
	_, err = r.ApplyMutations(ctx, mp.ID, model.MutationRequest{
		BaseRevision: 1,
		Batch: model.MutationBatch{
			Upserts: model.MutationUpserts{
				Nodes: []model.Node{{
					ID: nodeID, MapID: mp.ID, ParentID: &pid, NodeRole: "normal",
					SortOrder: 1024, ContentJSON: `[{"runs":[{"text":"USB同步考点"}]}]`,
					IsRecall: 1, Mastery: 0, UpdatedAt: now - 5000,
				}},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	bundle, err := mgr.ExportOfflineSyncBundle(ctx)
	if err != nil || len(bundle.UpdatedMaps) != 1 {
		t.Fatalf("export bundle failed: %v %+v", err, bundle)
	}

	masteryThree := 3
	merged, err := mgr.ImportOfflineClientBundle(ctx, ExchangeRequest{
		ClientTime: now,
		LearningPatches: []LearningPatch{{
			NodeID: nodeID, MapID: mp.ID, Mastery: &masteryThree, UpdatedAt: now,
		}},
		NewRevlogs: []model.SRSRevlog{{
			ID: "usb-rev-1", NodeID: nodeID, MapID: mp.ID, Rating: 3, ReviewTime: now, PrevCardJSON: "{}",
		}},
	})
	if err != nil || merged.AppliedPatches != 1 || merged.AppliedRevlogs != 1 {
		t.Fatalf("import client bundle failed: %v %+v", err, merged)
	}
}
