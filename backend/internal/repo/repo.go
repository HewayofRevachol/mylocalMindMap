package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"mindmap-local/backend/internal/model"
)

var (
	ErrNotFound         = errors.New("not found")
	ErrRevisionConflict = errors.New("revision conflict")
)

type Repository struct {
	db *sql.DB
}

func New(db *sql.DB) *Repository {
	return &Repository{db: db}
}

func newID() string {
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.NewString()
	}
	return id.String()
}

func nowMs() int64 {
	return time.Now().UnixMilli()
}

func defaultContentJSON(text string) string {
	b, _ := json.Marshal([]model.Paragraph{{Runs: []model.TextRun{{Text: text}}}})
	return string(b)
}

func (r *Repository) ListMaps(ctx context.Context) ([]model.Map, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, title, root_id, layout_type, revision, created_at, updated_at
		FROM maps
		ORDER BY updated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	maps := make([]model.Map, 0)
	for rows.Next() {
		var m model.Map
		if err := rows.Scan(&m.ID, &m.Title, &m.RootID, &m.LayoutType, &m.Revision, &m.CreatedAt, &m.UpdatedAt); err != nil {
			return nil, err
		}
		maps = append(maps, m)
	}
	return maps, rows.Err()
}

func (r *Repository) CreateMap(ctx context.Context, title, layoutType string) (*model.Map, error) {
	if title == "" {
		title = "未命名思维导图"
	}
	if layoutType != "mindmap_balanced" {
		layoutType = "logic_right"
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
		VALUES (?, ?, ?, ?, 1, ?, ?)`,
		mapID, title, rootID, layoutType, now, now,
	)
	if err != nil {
		return nil, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO nodes (id, map_id, parent_id, node_role, side, sort_order, content_json, collapsed, is_recall, mastery, style_json, updated_at, deleted_at)
		VALUES (?, ?, NULL, 'normal', NULL, 0, ?, 0, 0, 0, '{}', ?, NULL)`,
		rootID, mapID, defaultContentJSON(title), now,
	)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &model.Map{
		ID:         mapID,
		Title:      title,
		RootID:     rootID,
		LayoutType: layoutType,
		Revision:   1,
		CreatedAt:  now,
		UpdatedAt:  now,
	}, nil
}

func (r *Repository) UpdateMap(ctx context.Context, id string, title, layoutType *string) (*model.Map, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var m model.Map
	err = tx.QueryRowContext(ctx, `
		SELECT id, title, root_id, layout_type, revision, created_at, updated_at
		FROM maps WHERE id = ?`, id,
	).Scan(&m.ID, &m.Title, &m.RootID, &m.LayoutType, &m.Revision, &m.CreatedAt, &m.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	if title != nil && *title != "" {
		m.Title = *title
	}
	if layoutType != nil && (*layoutType == "logic_right" || *layoutType == "mindmap_balanced") {
		m.LayoutType = *layoutType
	}
	m.Revision++
	m.UpdatedAt = nowMs()

	_, err = tx.ExecContext(ctx, `
		UPDATE maps SET title = ?, layout_type = ?, revision = ?, updated_at = ?
		WHERE id = ?`,
		m.Title, m.LayoutType, m.Revision, m.UpdatedAt, m.ID,
	)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *Repository) DeleteMap(ctx context.Context, id string) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM maps WHERE id = ?`, id)
	if err != nil {
		return err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) CleanupSoftDeleted(ctx context.Context, retention time.Duration) (int64, error) {
	cutoff := nowMs() - retention.Milliseconds()
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	tables := []string{"node_links", "relationships", "summaries", "boundaries", "nodes"}
	var total int64
	for _, tbl := range tables {
		res, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE deleted_at IS NOT NULL AND deleted_at < ?`, tbl), cutoff)
		if err != nil {
			return total, fmt.Errorf("gc %s: %w", tbl, err)
		}
		n, _ := res.RowsAffected()
		total += n
	}
	if err := tx.Commit(); err != nil {
		return total, err
	}
	return total, nil
}
