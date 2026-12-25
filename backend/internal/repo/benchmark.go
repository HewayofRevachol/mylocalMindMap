package repo

import (
	"context"
	"fmt"
	"math/rand"

	"mindmap-local/backend/internal/model"
)

// SeedBenchmarkMap generates a random tree map with targetCount nodes (e.g. 3000) for performance testing.
func (r *Repository) SeedBenchmarkMap(ctx context.Context, title string, targetCount int) (*model.Map, error) {
	if targetCount < 10 {
		targetCount = 3000
	}
	if title == "" {
		title = fmt.Sprintf("压测导图 (%d 节点)", targetCount)
	}
	now := nowMs()
	mapID := newID()
	rootID := newID()

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO maps (id, title, root_id, layout_type, revision, created_at, updated_at)
		VALUES (?, ?, ?, 'logic_right', 1, ?, ?)`,
		mapID, title, rootID, now, now,
	)
	if err != nil {
		return nil, err
	}

	stmt, err := tx.PrepareContext(ctx, `
		INSERT INTO nodes (id, map_id, parent_id, node_role, side, sort_order, content_json, collapsed, is_recall, mastery, style_json, updated_at, deleted_at)
		VALUES (?, ?, ?, 'normal', ?, ?, ?, 0, ?, ?, '{}', ?, NULL)`)
	if err != nil {
		return nil, err
	}
	defer stmt.Close()

	if _, err := stmt.ExecContext(ctx, rootID, mapID, nil, nil, 0.0, defaultContentJSON(title), 0, 0, now); err != nil {
		return nil, err
	}

	rng := rand.New(rand.NewSource(42))
	parents := []string{rootID}
	childCounts := map[string]int{rootID: 0}
	depths := map[string]int{rootID: 0}

	for i := 1; i < targetCount; i++ {
		var pid string
		if i <= 12 {
			pid = rootID
		} else {
			pid = parents[rng.Intn(len(parents))]
			if depths[pid] >= 6 {
				pid = parents[rng.Intn(min(len(parents), 120))]
			}
		}
		nid := newID()
		childCounts[pid]++
		order := float64(childCounts[pid]) * 1024.0
		depths[nid] = depths[pid] + 1
		var side *string
		if pid == rootID {
			s := "right"
			if childCounts[pid]%2 == 0 {
				s = "left"
			}
			side = &s
		}
		isRecall := 0
		if i%15 == 0 {
			isRecall = 1
		}
		mastery := i % 4
		label := fmt.Sprintf("知识点 #%d - 深度 %d", i, depths[nid])
		if _, err := stmt.ExecContext(ctx, nid, mapID, pid, side, order, defaultContentJSON(label), isRecall, mastery, now); err != nil {
			return nil, err
		}
		if isRecall == 1 {
			_, _ = tx.ExecContext(ctx, `
				INSERT OR IGNORE INTO srs_cards (node_id, map_id, state, step, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, last_review)
				VALUES (?, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, NULL)`, nid, mapID, now)
		}
		parents = append(parents, nid)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &model.Map{
		ID: mapID, Title: title, RootID: rootID, LayoutType: "logic_right",
		Revision: 1, CreatedAt: now, UpdatedAt: now,
	}, nil
}
