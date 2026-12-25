package repo

import (
	"context"
	"database/sql"
	"errors"

	"mindmap-local/backend/internal/model"
)

func (r *Repository) GetMapSnapshot(ctx context.Context, mapID string) (*model.MapSnapshot, error) {
	var m model.Map
	err := r.db.QueryRowContext(ctx, `
		SELECT id, title, root_id, layout_type, revision, created_at, updated_at
		FROM maps WHERE id = ?`, mapID,
	).Scan(&m.ID, &m.Title, &m.RootID, &m.LayoutType, &m.Revision, &m.CreatedAt, &m.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	snap := &model.MapSnapshot{
		Map:           m,
		Nodes:         make([]model.Node, 0),
		Boundaries:    make([]model.Boundary, 0),
		Summaries:     make([]model.Summary, 0),
		Relationships: make([]model.Relationship, 0),
		NodeLinks:     make([]model.NodeLink, 0),
		SRSCards:      make([]model.SRSCard, 0),
	}

	// Nodes
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, map_id, parent_id, node_role, side, sort_order, content_json,
		       collapsed, is_recall, mastery, style_json, updated_at, deleted_at
		FROM nodes WHERE map_id = ? AND deleted_at IS NULL
		ORDER BY sort_order ASC`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var n model.Node
		if err := rows.Scan(
			&n.ID, &n.MapID, &n.ParentID, &n.NodeRole, &n.Side, &n.SortOrder,
			&n.ContentJSON, &n.Collapsed, &n.IsRecall, &n.Mastery, &n.StyleJSON,
			&n.UpdatedAt, &n.DeletedAt,
		); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Nodes = append(snap.Nodes, n)
	}
	rows.Close()

	// Boundaries
	rows, err = r.db.QueryContext(ctx, `
		SELECT id, map_id, parent_id, start_node_id, end_node_id, label, style_json, deleted_at
		FROM boundaries WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var b model.Boundary
		if err := rows.Scan(&b.ID, &b.MapID, &b.ParentID, &b.StartNodeID, &b.EndNodeID, &b.Label, &b.StyleJSON, &b.DeletedAt); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Boundaries = append(snap.Boundaries, b)
	}
	rows.Close()

	// Summaries
	rows, err = r.db.QueryContext(ctx, `
		SELECT id, map_id, parent_id, start_node_id, end_node_id, summary_root_id, style_json, deleted_at
		FROM summaries WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var s model.Summary
		if err := rows.Scan(&s.ID, &s.MapID, &s.ParentID, &s.StartNodeID, &s.EndNodeID, &s.SummaryRootID, &s.StyleJSON, &s.DeletedAt); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Summaries = append(snap.Summaries, s)
	}
	rows.Close()

	// Relationships
	rows, err = r.db.QueryContext(ctx, `
		SELECT id, map_id, source_node_id, target_node_id, label, ctrl_json, style_json, deleted_at
		FROM relationships WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var rel model.Relationship
		if err := rows.Scan(&rel.ID, &rel.MapID, &rel.SourceNodeID, &rel.TargetNodeID, &rel.Label, &rel.CtrlJSON, &rel.StyleJSON, &rel.DeletedAt); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Relationships = append(snap.Relationships, rel)
	}
	rows.Close()

	// NodeLinks
	rows, err = r.db.QueryContext(ctx, `
		SELECT id, map_id, source_node_id, target_node_id, label, created_at, deleted_at
		FROM node_links WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var lk model.NodeLink
		if err := rows.Scan(&lk.ID, &lk.MapID, &lk.SourceNodeID, &lk.TargetNodeID, &lk.Label, &lk.CreatedAt, &lk.DeletedAt); err != nil {
			rows.Close()
			return nil, err
		}
		snap.NodeLinks = append(snap.NodeLinks, lk)
	}
	rows.Close()

	// SRS Cards for active nodes
	rows, err = r.db.QueryContext(ctx, `
		SELECT c.node_id, c.map_id, c.state, c.step, c.due, c.stability, c.difficulty,
		       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.last_review
		FROM srs_cards c
		INNER JOIN nodes n ON n.id = c.node_id
		WHERE c.map_id = ? AND n.deleted_at IS NULL`, mapID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var c model.SRSCard
		if err := rows.Scan(
			&c.NodeID, &c.MapID, &c.State, &c.Step, &c.Due, &c.Stability, &c.Difficulty,
			&c.ElapsedDays, &c.ScheduledDays, &c.Reps, &c.Lapses, &c.LastReview,
		); err != nil {
			rows.Close()
			return nil, err
		}
		snap.SRSCards = append(snap.SRSCards, c)
	}
	rows.Close()

	return snap, nil
}
