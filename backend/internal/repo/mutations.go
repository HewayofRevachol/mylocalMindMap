package repo

import (
	"context"
	"database/sql"
	"fmt"

	"mindmap-local/backend/internal/model"
)

func (r *Repository) ApplyMutations(ctx context.Context, mapID string, req model.MutationRequest) (*model.MutationResponse, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
		return nil, fmt.Errorf("defer foreign keys: %w", err)
	}

	var currentRev int64
	err = tx.QueryRowContext(ctx, `SELECT revision FROM maps WHERE id = ?`, mapID).Scan(&currentRev)
	if errorsIsNoRows(err) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if currentRev != req.BaseRevision {
		return nil, ErrRevisionConflict
	}

	now := nowMs()
	recallNodeIDs := make([]string, 0)

	// 1. Node upserts
	for _, n := range req.Batch.Upserts.Nodes {
		if n.NodeRole == "" {
			n.NodeRole = "normal"
		}
		if n.StyleJSON == "" {
			n.StyleJSON = "{}"
		}
		if n.UpdatedAt == 0 {
			n.UpdatedAt = now
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO nodes (
				id, map_id, parent_id, node_role, side, sort_order,
				content_json, collapsed, is_recall, mastery, style_json, updated_at, learning_updated_at, deleted_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				parent_id = excluded.parent_id,
				node_role = excluded.node_role,
				side = excluded.side,
				sort_order = excluded.sort_order,
				content_json = excluded.content_json,
				collapsed = excluded.collapsed,
				is_recall = excluded.is_recall,
				mastery = excluded.mastery,
				style_json = excluded.style_json,
				updated_at = excluded.updated_at,
				learning_updated_at = CASE
					WHEN nodes.collapsed != excluded.collapsed
					  OR nodes.is_recall != excluded.is_recall
					  OR nodes.mastery != excluded.mastery
					THEN excluded.updated_at
					ELSE nodes.learning_updated_at
				END,
				deleted_at = excluded.deleted_at
			WHERE nodes.map_id = excluded.map_id`,
			n.ID, mapID, n.ParentID, n.NodeRole, n.Side, n.SortOrder,
			n.ContentJSON, n.Collapsed, n.IsRecall, n.Mastery, n.StyleJSON, n.UpdatedAt, n.UpdatedAt, n.DeletedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert node %s: %w", n.ID, err)
		}
		if n.IsRecall == 1 && n.DeletedAt == nil {
			recallNodeIDs = append(recallNodeIDs, n.ID)
		}
	}

	// 2. Boundaries, Summaries, Relationships, NodeLinks upserts
	for _, b := range req.Batch.Upserts.Boundaries {
		if b.StyleJSON == "" {
			b.StyleJSON = "{}"
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO boundaries (id, map_id, parent_id, start_node_id, end_node_id, label, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				parent_id = excluded.parent_id,
				start_node_id = excluded.start_node_id,
				end_node_id = excluded.end_node_id,
				label = excluded.label,
				style_json = excluded.style_json,
				deleted_at = excluded.deleted_at
			WHERE boundaries.map_id = excluded.map_id`,
			b.ID, mapID, b.ParentID, b.StartNodeID, b.EndNodeID, b.Label, b.StyleJSON, b.DeletedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert boundary %s: %w", b.ID, err)
		}
	}

	for _, s := range req.Batch.Upserts.Summaries {
		if s.StyleJSON == "" {
			s.StyleJSON = "{}"
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO summaries (id, map_id, parent_id, start_node_id, end_node_id, summary_root_id, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				parent_id = excluded.parent_id,
				start_node_id = excluded.start_node_id,
				end_node_id = excluded.end_node_id,
				summary_root_id = excluded.summary_root_id,
				style_json = excluded.style_json,
				deleted_at = excluded.deleted_at
			WHERE summaries.map_id = excluded.map_id`,
			s.ID, mapID, s.ParentID, s.StartNodeID, s.EndNodeID, s.SummaryRootID, s.StyleJSON, s.DeletedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert summary %s: %w", s.ID, err)
		}
	}

	for _, rel := range req.Batch.Upserts.Relationships {
		if rel.CtrlJSON == "" {
			rel.CtrlJSON = "{}"
		}
		if rel.StyleJSON == "" {
			rel.StyleJSON = "{}"
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO relationships (id, map_id, source_node_id, target_node_id, label, ctrl_json, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				source_node_id = excluded.source_node_id,
				target_node_id = excluded.target_node_id,
				label = excluded.label,
				ctrl_json = excluded.ctrl_json,
				style_json = excluded.style_json,
				deleted_at = excluded.deleted_at
			WHERE relationships.map_id = excluded.map_id`,
			rel.ID, mapID, rel.SourceNodeID, rel.TargetNodeID, rel.Label, rel.CtrlJSON, rel.StyleJSON, rel.DeletedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert relationship %s: %w", rel.ID, err)
		}
	}

	for _, lk := range req.Batch.Upserts.NodeLinks {
		if lk.SourceNodeID == lk.TargetNodeID {
			return nil, fmt.Errorf("self-link forbidden for node %s", lk.SourceNodeID)
		}
		if lk.CreatedAt == 0 {
			lk.CreatedAt = now
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO node_links (id, map_id, source_node_id, target_node_id, label, created_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				source_node_id = excluded.source_node_id,
				target_node_id = excluded.target_node_id,
				label = excluded.label,
				deleted_at = excluded.deleted_at
			WHERE node_links.map_id = excluded.map_id`,
			lk.ID, mapID, lk.SourceNodeID, lk.TargetNodeID, lk.Label, lk.CreatedAt, lk.DeletedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert node_link %s: %w", lk.ID, err)
		}
	}

	// 3. Soft deletes
	softDelete := func(table string, ids []string) error {
		for _, id := range ids {
			_, err := tx.ExecContext(ctx,
				fmt.Sprintf(`UPDATE %s SET deleted_at = ? WHERE id = ? AND map_id = ?`, table),
				now, id, mapID,
			)
			if err != nil {
				return fmt.Errorf("soft delete %s %s: %w", table, id, err)
			}
		}
		return nil
	}
	if err := softDelete("node_links", req.Batch.SoftDeletes.NodeLinks); err != nil {
		return nil, err
	}
	if err := softDelete("relationships", req.Batch.SoftDeletes.Relationships); err != nil {
		return nil, err
	}
	if err := softDelete("summaries", req.Batch.SoftDeletes.Summaries); err != nil {
		return nil, err
	}
	if err := softDelete("boundaries", req.Batch.SoftDeletes.Boundaries); err != nil {
		return nil, err
	}
	if err := softDelete("nodes", req.Batch.SoftDeletes.Nodes); err != nil {
		return nil, err
	}

	// 4. Auto-init srs_cards for newly recalled nodes
	initCards := make([]model.SRSCard, 0)
	for _, nodeID := range recallNodeIDs {
		res, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO srs_cards (
				node_id, map_id, state, step, due, stability, difficulty,
				elapsed_days, scheduled_days, reps, lapses, last_review
			) VALUES (?, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, NULL)`,
			nodeID, mapID, now,
		)
		if err != nil {
			return nil, fmt.Errorf("init srs_card %s: %w", nodeID, err)
		}
		if affected, _ := res.RowsAffected(); affected > 0 {
			initCards = append(initCards, model.SRSCard{
				NodeID: nodeID, MapID: mapID, State: 0, Step: 0, Due: now,
			})
		}
	}

	newRev := currentRev + 1
	if _, err := tx.ExecContext(ctx, `UPDATE maps SET revision = ?, updated_at = ? WHERE id = ?`, newRev, now, mapID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &model.MutationResponse{Revision: newRev, SRSCards: initCards}, nil
}

func errorsIsNoRows(err error) bool {
	return err == sql.ErrNoRows
}
