package lansync

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"mindmap-local/backend/internal/model"
)

func (m *Manager) GetClientStatus(ctx context.Context) (*ClientStatusResponse, error) {
	rows, err := m.db.QueryContext(ctx, `
		SELECT mp.id, mp.title, mp.revision, mp.updated_at,
		       (SELECT COUNT(*) FROM nodes n WHERE n.map_id = mp.id AND n.deleted_at IS NULL),
		       (SELECT COUNT(*) FROM nodes n WHERE n.map_id = mp.id AND n.deleted_at IS NULL AND n.is_recall = 1)
		FROM maps mp
		ORDER BY mp.updated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	summaries := make([]MapSummary, 0)
	for rows.Next() {
		var s MapSummary
		if err := rows.Scan(&s.ID, &s.Title, &s.Revision, &s.UpdatedAt, &s.NodeCount, &s.RecallCount); err != nil {
			return nil, err
		}
		summaries = append(summaries, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range summaries {
		ver, err := m.computeMapSyncVersion(ctx, summaries[i].ID, summaries[i].Revision)
		if err != nil {
			return nil, err
		}
		summaries[i].SyncVersion = ver
	}
	return &ClientStatusResponse{
		ServerID:   m.serverID,
		ServerTime: time.Now().UnixMilli(),
		Maps:       summaries,
	}, nil
}

func (m *Manager) Exchange(ctx context.Context, deviceID string, req ExchangeRequest) (*ExchangeResponse, error) {
	now := time.Now().UnixMilli()
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	affectedMaps := make(map[string]bool)
	affectedCards := make(map[string]string) // node_id -> map_id
	appliedPatches := 0
	appliedRevlogs := 0

	// 1. Merge learning-state patches (zero text/topology conflict)
	for _, p := range req.LearningPatches {
		var mapID string
		var curMastery, curRecall, curCollapsed int
		var curLearnAt int64
		err := tx.QueryRowContext(ctx, `
			SELECT map_id, mastery, is_recall, collapsed, learning_updated_at
			FROM nodes WHERE id = ? AND deleted_at IS NULL`, p.NodeID,
		).Scan(&mapID, &curMastery, &curRecall, &curCollapsed, &curLearnAt)
		if err != nil {
			continue
		}
		if p.UpdatedAt < curLearnAt {
			continue
		}
		nextMastery, nextRecall, nextCollapsed := curMastery, curRecall, curCollapsed
		if p.Mastery != nil && *p.Mastery >= 0 && *p.Mastery <= 3 {
			nextMastery = *p.Mastery
		}
		if p.IsRecall != nil && (*p.IsRecall == 0 || *p.IsRecall == 1) {
			nextRecall = *p.IsRecall
		}
		if p.Collapsed != nil && (*p.Collapsed == 0 || *p.Collapsed == 1) {
			nextCollapsed = *p.Collapsed
		}
		if nextMastery == curMastery && nextRecall == curRecall && nextCollapsed == curCollapsed {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE nodes
			SET mastery = ?, is_recall = ?, collapsed = ?, learning_updated_at = ?
			WHERE id = ?`,
			nextMastery, nextRecall, nextCollapsed, p.UpdatedAt, p.NodeID,
		); err != nil {
			return nil, fmt.Errorf("apply learning patch %s: %w", p.NodeID, err)
		}
		if nextRecall == 1 {
			_, _ = tx.ExecContext(ctx, `
				INSERT OR IGNORE INTO srs_cards (
					node_id, map_id, state, step, due, stability, difficulty,
					elapsed_days, scheduled_days, reps, lapses, last_review
				) VALUES (?, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, NULL)`,
				p.NodeID, mapID, now,
			)
		}
		affectedMaps[mapID] = true
		appliedPatches++
	}

	// 2. Apply revlog tombstones (undone reviews)
	for _, tb := range req.RevlogTombstones {
		if tb.RevlogID == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO srs_revlog_tombstones (revlog_id, node_id, map_id, deleted_at)
			VALUES (?, ?, ?, ?)`,
			tb.RevlogID, tb.NodeID, tb.MapID, tb.DeletedAt,
		); err != nil {
			return nil, fmt.Errorf("insert tombstone %s: %w", tb.RevlogID, err)
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM srs_revlogs WHERE id = ?`, tb.RevlogID)
		if err != nil {
			return nil, fmt.Errorf("delete tombstoned revlog %s: %w", tb.RevlogID, err)
		}
		if n, _ := res.RowsAffected(); n > 0 {
			affectedCards[tb.NodeID] = tb.MapID
			affectedMaps[tb.MapID] = true
		}
	}

	// 3. Apply new FSRS revlogs (skip tombstoned or already present)
	for _, lg := range req.NewRevlogs {
		if lg.ID == "" || lg.NodeID == "" || lg.Rating < 1 || lg.Rating > 4 {
			continue
		}
		var tombExists int
		_ = tx.QueryRowContext(ctx, `SELECT 1 FROM srs_revlog_tombstones WHERE revlog_id = ?`, lg.ID).Scan(&tombExists)
		if tombExists == 1 {
			continue
		}
		var nodeMapID string
		if err := tx.QueryRowContext(ctx, `SELECT map_id FROM nodes WHERE id = ? AND deleted_at IS NULL`, lg.NodeID).Scan(&nodeMapID); err != nil {
			continue
		}
		prevJSON := lg.PrevCardJSON
		if prevJSON == "" {
			prevJSON = "{}"
		}
		res, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO srs_revlogs (
				id, node_id, map_id, rating, state, due, stability, difficulty,
				elapsed_days, scheduled_days, prev_card_json, review_time
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			lg.ID, lg.NodeID, nodeMapID, lg.Rating, lg.State, lg.Due, lg.Stability, lg.Difficulty,
			lg.ElapsedDays, lg.ScheduledDays, prevJSON, lg.ReviewTime,
		)
		if err != nil {
			return nil, fmt.Errorf("insert revlog %s: %w", lg.ID, err)
		}
		if n, _ := res.RowsAffected(); n > 0 {
			affectedCards[lg.NodeID] = nodeMapID
			affectedMaps[nodeMapID] = true
			appliedRevlogs++
		}
	}

	// 4. Deterministically replay affected SRS cards from chronological revlogs
	replayedCards := 0
	for nodeID, mapID := range affectedCards {
		logs, err := loadNodeRevlogsTx(ctx, tx, nodeID)
		if err != nil {
			return nil, err
		}
		card := m.srs.ReplayCardFromLogs(nodeID, mapID, now, logs)
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO srs_cards (
				node_id, map_id, state, step, due, stability, difficulty,
				elapsed_days, scheduled_days, reps, lapses, last_review
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(node_id) DO UPDATE SET
				state = excluded.state,
				step = excluded.step,
				due = excluded.due,
				stability = excluded.stability,
				difficulty = excluded.difficulty,
				elapsed_days = excluded.elapsed_days,
				scheduled_days = excluded.scheduled_days,
				reps = excluded.reps,
				lapses = excluded.lapses,
				last_review = excluded.last_review`,
			card.NodeID, card.MapID, card.State, card.Step, card.Due, card.Stability, card.Difficulty,
			card.ElapsedDays, card.ScheduledDays, card.Reps, card.Lapses, card.LastReview,
		); err != nil {
			return nil, fmt.Errorf("upsert replayed card %s: %w", nodeID, err)
		}
		replayedCards++
	}

	// 5. Bump revision on maps modified by mobile sync
	for mapID := range affectedMaps {
		if _, err := tx.ExecContext(ctx, `UPDATE maps SET revision = revision + 1, updated_at = ? WHERE id = ?`, now, mapID); err != nil {
			return nil, err
		}
	}
	if deviceID != "" {
		_, _ = tx.ExecContext(ctx, `UPDATE sync_devices SET last_sync_at = ? WHERE id = ?`, now, deviceID)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	// 6. Gather active maps & send full bundles for maps whose revision differs
	allMaps, err := m.repo.ListMaps(ctx)
	if err != nil {
		return nil, err
	}
	activeIDs := make([]string, 0, len(allMaps))
	updatedMaps := make([]MapSyncBundle, 0)
	for _, mp := range allMaps {
		activeIDs = append(activeIDs, mp.ID)
		ver, err := m.computeMapSyncVersion(ctx, mp.ID, mp.Revision)
		if err != nil {
			return nil, err
		}
		knownVer, hasKnown := req.KnownMapVersions[mp.ID]
		if hasKnown && knownVer == ver && !affectedMaps[mp.ID] {
			continue
		}
		bundle, err := m.buildMapSyncBundle(ctx, mp.ID, ver)
		if err != nil {
			return nil, err
		}
		updatedMaps = append(updatedMaps, *bundle)
	}

	return &ExchangeResponse{
		ServerID:       m.serverID,
		ServerTime:     now,
		ActiveMapIDs:   activeIDs,
		UpdatedMaps:    updatedMaps,
		AppliedPatches: appliedPatches,
		AppliedRevlogs: appliedRevlogs,
		ReplayedCards:  replayedCards,
	}, nil
}

func (m *Manager) computeMapSyncVersion(ctx context.Context, mapID string, rev int64) (string, error) {
	var logCount int
	var maxRevTime int64
	if err := m.db.QueryRowContext(ctx, `
		SELECT COUNT(*), COALESCE(MAX(review_time), 0) FROM srs_revlogs WHERE map_id = ?`, mapID,
	).Scan(&logCount, &maxRevTime); err != nil {
		return "", err
	}
	var tombCount int
	if err := m.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM srs_revlog_tombstones WHERE map_id = ?`, mapID,
	).Scan(&tombCount); err != nil {
		return "", err
	}
	return fmt.Sprintf("r%d-l%d-%d-t%d", rev, logCount, maxRevTime, tombCount), nil
}

func loadNodeRevlogsTx(ctx context.Context, tx *sql.Tx, nodeID string) ([]model.SRSRevlog, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, node_id, map_id, rating, state, due, stability, difficulty,
		       elapsed_days, scheduled_days, prev_card_json, review_time
		FROM srs_revlogs WHERE node_id = ? ORDER BY review_time ASC, id ASC`, nodeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.SRSRevlog, 0)
	for rows.Next() {
		var lg model.SRSRevlog
		if err := rows.Scan(
			&lg.ID, &lg.NodeID, &lg.MapID, &lg.Rating, &lg.State, &lg.Due, &lg.Stability,
			&lg.Difficulty, &lg.ElapsedDays, &lg.ScheduledDays, &lg.PrevCardJSON, &lg.ReviewTime,
		); err != nil {
			return nil, err
		}
		out = append(out, lg)
	}
	return out, rows.Err()
}

func (m *Manager) buildMapSyncBundle(ctx context.Context, mapID, syncVersion string) (*MapSyncBundle, error) {
	snap, err := m.repo.GetMapSnapshot(ctx, mapID)
	if err != nil {
		return nil, err
	}
	logs := make([]model.SRSRevlog, 0)
	rows, err := m.db.QueryContext(ctx, `
		SELECT r.id, r.node_id, r.map_id, r.rating, r.state, r.due, r.stability, r.difficulty,
		       r.elapsed_days, r.scheduled_days, r.prev_card_json, r.review_time
		FROM srs_revlogs r
		INNER JOIN nodes n ON n.id = r.node_id
		WHERE r.map_id = ? AND n.deleted_at IS NULL
		ORDER BY r.review_time ASC, r.id ASC`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var lg model.SRSRevlog
		if err := rows.Scan(
			&lg.ID, &lg.NodeID, &lg.MapID, &lg.Rating, &lg.State, &lg.Due, &lg.Stability,
			&lg.Difficulty, &lg.ElapsedDays, &lg.ScheduledDays, &lg.PrevCardJSON, &lg.ReviewTime,
		); err != nil {
			rows.Close()
			return nil, err
		}
		logs = append(logs, lg)
	}
	rows.Close()

	tombs := make([]RevlogTombstone, 0)
	tRows, err := m.db.QueryContext(ctx, `
		SELECT revlog_id, node_id, map_id, deleted_at FROM srs_revlog_tombstones WHERE map_id = ?`, mapID)
	if err == nil {
		for tRows.Next() {
			var tb RevlogTombstone
			if err := tRows.Scan(&tb.RevlogID, &tb.NodeID, &tb.MapID, &tb.DeletedAt); err == nil {
				tombs = append(tombs, tb)
			}
		}
		tRows.Close()
	}
	return &MapSyncBundle{
		SyncVersion:      syncVersion,
		Snapshot:         *snap,
		SRSRevlogs:       logs,
		RevlogTombstones: tombs,
	}, nil
}
