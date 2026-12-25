package srs

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"time"

	"github.com/google/uuid"
	fsrs "github.com/open-spaced-repetition/go-fsrs"
	"mindmap-local/backend/internal/model"
)

var (
	ErrCardNotFound   = errors.New("srs card not found")
	ErrNoRevlogToUndo = errors.New("no review log to undo")
	ErrInvalidRating  = errors.New("rating must be between 1 and 4")
)

type Service struct {
	db     *sql.DB
	params fsrs.Parameters
}

func New(db *sql.DB) *Service {
	return &Service{
		db:     db,
		params: fsrs.DefaultParam(),
	}
}

func toFSRSCard(c model.SRSCard) fsrs.Card {
	card := fsrs.Card{
		Due:           time.UnixMilli(c.Due),
		Stability:     c.Stability,
		Difficulty:    c.Difficulty,
		ElapsedDays:   uint64(max(0, c.ElapsedDays)),
		ScheduledDays: uint64(max(0, c.ScheduledDays)),
		Reps:          uint64(max(0, c.Reps)),
		Lapses:        uint64(max(0, c.Lapses)),
		State:         fsrs.State(c.State),
	}
	if c.LastReview != nil && *c.LastReview > 0 {
		card.LastReview = time.UnixMilli(*c.LastReview)
	}
	return card
}

func fromFSRSCard(nodeID, mapID string, c fsrs.Card) model.SRSCard {
	var lastRev *int64
	if !c.LastReview.IsZero() {
		ms := c.LastReview.UnixMilli()
		lastRev = &ms
	}
	return model.SRSCard{
		NodeID:        nodeID,
		MapID:         mapID,
		State:         int(c.State),
		Step:          0,
		Due:           c.Due.UnixMilli(),
		Stability:     c.Stability,
		Difficulty:    c.Difficulty,
		ElapsedDays:   int64(c.ElapsedDays),
		ScheduledDays: int64(c.ScheduledDays),
		Reps:          int64(c.Reps),
		Lapses:        int64(c.Lapses),
		LastReview:    lastRev,
	}
}

func (s *Service) BuildPreviews(card model.SRSCard, now time.Time) []model.RatingPreview {
	info := s.params.Repeat(toFSRSCard(card), now)
	ratings := []struct {
		r     fsrs.Rating
		label string
	}{
		{fsrs.Again, "重来"},
		{fsrs.Hard, "困难"},
		{fsrs.Good, "良好"},
		{fsrs.Easy, "简单"},
	}
	out := make([]model.RatingPreview, 0, 4)
	for _, item := range ratings {
		sc := info[item.r].Card
		out = append(out, model.RatingPreview{
			Rating:        int(item.r),
			Label:         item.label,
			Due:           sc.Due.UnixMilli(),
			IntervalLabel: formatInterval(sc.Due.Sub(now)),
		})
	}
	return out
}

func formatInterval(d time.Duration) string {
	if d < time.Minute {
		return "<1分钟"
	}
	if d < time.Hour {
		return fmt.Sprintf("%d分钟", int(math.Round(d.Minutes())))
	}
	if d < 24*time.Hour {
		return fmt.Sprintf("%d小时", int(math.Round(d.Hours())))
	}
	days := int(math.Round(d.Hours() / 24.0))
	if days < 30 {
		return fmt.Sprintf("%d天", days)
	}
	if days < 365 {
		return fmt.Sprintf("%.1f个月", float64(days)/30.0)
	}
	return fmt.Sprintf("%.1f年", float64(days)/365.0)
}

func (s *Service) buildTreeMeta(ctx context.Context, mapID string, scopeNodeIDs []string) (map[string]int, map[string]bool) {
	order := make(map[string]int)
	var rootID string
	if err := s.db.QueryRowContext(ctx, `SELECT root_id FROM maps WHERE id = ?`, mapID).Scan(&rootID); err != nil {
		return order, nil
	}
	type nodeRef struct {
		id    string
		order float64
	}
	children := make(map[string][]nodeRef)
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, parent_id, sort_order FROM nodes
		WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err != nil {
		return order, nil
	}
	for rows.Next() {
		var id string
		var pid sql.NullString
		var so float64
		if err := rows.Scan(&id, &pid, &so); err == nil && pid.Valid {
			children[pid.String] = append(children[pid.String], nodeRef{id: id, order: so})
		}
	}
	rows.Close()

	// Include summary_root subtrees under their owning parent node
	sumRows, err := s.db.QueryContext(ctx, `
		SELECT parent_id, summary_root_id FROM summaries
		WHERE map_id = ? AND deleted_at IS NULL`, mapID)
	if err == nil {
		for sumRows.Next() {
			var pid, srid string
			if err := sumRows.Scan(&pid, &srid); err == nil {
				children[pid] = append(children[pid], nodeRef{id: srid, order: math.MaxFloat64})
			}
		}
		sumRows.Close()
	}

	for pid := range children {
		sort.Slice(children[pid], func(i, j int) bool { return children[pid][i].order < children[pid][j].order })
	}

	idx := 0
	var dfs func(id string)
	dfs = func(id string) {
		if _, seen := order[id]; seen {
			return
		}
		order[id] = idx
		idx++
		for _, ch := range children[id] {
			dfs(ch.id)
		}
	}
	dfs(rootID)

	if len(scopeNodeIDs) == 0 {
		return order, nil
	}
	allowed := make(map[string]bool)
	var collect func(id string)
	collect = func(id string) {
		if allowed[id] {
			return
		}
		allowed[id] = true
		for _, ch := range children[id] {
			collect(ch.id)
		}
	}
	for _, sid := range scopeNodeIDs {
		collect(sid)
	}
	return order, allowed
}

func (s *Service) GetQueue(ctx context.Context, mapID string, newLimit int, scopeNodeIDs ...string) (*model.SRSQueueResponse, error) {
	if newLimit <= 0 {
		newLimit = 30
	}
	now := time.Now()
	nowMs := now.UnixMilli()

	dfsOrder, allowedSet := s.buildTreeMeta(ctx, mapID, scopeNodeIDs)

	// Ensure any active is_recall=1 node has a card initialized
	_, _ = s.db.ExecContext(ctx, `
		INSERT OR IGNORE INTO srs_cards (
			node_id, map_id, state, step, due, stability, difficulty,
			elapsed_days, scheduled_days, reps, lapses, last_review
		)
		SELECT id, map_id, 0, 0, ?, 0, 0, 0, 0, 0, 0, NULL
		FROM nodes WHERE map_id = ? AND deleted_at IS NULL AND is_recall = 1`,
		nowMs, mapID,
	)

	rows, err := s.db.QueryContext(ctx, `
		SELECT c.node_id, c.map_id, c.state, c.step, c.due, c.stability, c.difficulty,
		       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.last_review
		FROM srs_cards c
		INNER JOIN nodes n ON n.id = c.node_id
		WHERE c.map_id = ? AND n.deleted_at IS NULL AND n.is_recall = 1`,
		mapID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	dueCards := make([]model.SRSCard, 0)
	newCards := make([]model.SRSCard, 0)
	// Include cards due within next 20 min for active learning/relearning session window
	sessionWindowMs := now.Add(20 * time.Minute).UnixMilli()

	for rows.Next() {
		var c model.SRSCard
		if err := rows.Scan(
			&c.NodeID, &c.MapID, &c.State, &c.Step, &c.Due, &c.Stability, &c.Difficulty,
			&c.ElapsedDays, &c.ScheduledDays, &c.Reps, &c.Lapses, &c.LastReview,
		); err != nil {
			return nil, err
		}
		if allowedSet != nil && !allowedSet[c.NodeID] {
			continue
		}
		if c.State == int(fsrs.New) {
			newCards = append(newCards, c)
		} else if c.Due <= nowMs || ((c.State == int(fsrs.Learning) || c.State == int(fsrs.Relearning)) && c.Due <= sessionWindowMs) {
			dueCards = append(dueCards, c)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	sort.Slice(dueCards, func(i, j int) bool { return dueCards[i].Due < dueCards[j].Due })

	sort.Slice(newCards, func(i, j int) bool {
		oi, ok1 := dfsOrder[newCards[i].NodeID]
		oj, ok2 := dfsOrder[newCards[j].NodeID]
		if !ok1 {
			oi = math.MaxInt
		}
		if !ok2 {
			oj = math.MaxInt
		}
		if oi != oj {
			return oi < oj
		}
		return newCards[i].NodeID < newCards[j].NodeID
	})
	if len(newCards) > newLimit {
		newCards = newCards[:newLimit]
	}

	items := make([]model.SRSQueueItem, 0, len(dueCards)+len(newCards))
	for _, c := range dueCards {
		items = append(items, model.SRSQueueItem{Card: c, Previews: s.BuildPreviews(c, now)})
	}
	for _, c := range newCards {
		items = append(items, model.SRSQueueItem{Card: c, Previews: s.BuildPreviews(c, now)})
	}
	return &model.SRSQueueResponse{
		MapID:      mapID,
		Now:        nowMs,
		DueCount:   len(dueCards),
		NewCount:   len(newCards),
		TotalCount: len(items),
		Items:      items,
	}, nil
}

func (s *Service) ReviewCard(ctx context.Context, nodeID string, rating int) (*model.SRSReviewResponse, error) {
	if rating < 1 || rating > 4 {
		return nil, ErrInvalidRating
	}
	now := time.Now()
	nowMs := now.UnixMilli()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var card model.SRSCard
	err = tx.QueryRowContext(ctx, `
		SELECT c.node_id, c.map_id, c.state, c.step, c.due, c.stability, c.difficulty,
		       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.last_review
		FROM srs_cards c
		INNER JOIN nodes n ON n.id = c.node_id
		WHERE c.node_id = ? AND n.deleted_at IS NULL`, nodeID,
	).Scan(
		&card.NodeID, &card.MapID, &card.State, &card.Step, &card.Due, &card.Stability, &card.Difficulty,
		&card.ElapsedDays, &card.ScheduledDays, &card.Reps, &card.Lapses, &card.LastReview,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrCardNotFound
	}
	if err != nil {
		return nil, err
	}

	prevJSON, err := json.Marshal(card)
	if err != nil {
		return nil, err
	}

	scheduling := s.params.Repeat(toFSRSCard(card), now)
	info := scheduling[fsrs.Rating(rating)]
	updated := fromFSRSCard(card.NodeID, card.MapID, info.Card)

	_, err = tx.ExecContext(ctx, `
		UPDATE srs_cards
		SET state = ?, step = ?, due = ?, stability = ?, difficulty = ?,
		    elapsed_days = ?, scheduled_days = ?, reps = ?, lapses = ?, last_review = ?
		WHERE node_id = ?`,
		updated.State, updated.Step, updated.Due, updated.Stability, updated.Difficulty,
		updated.ElapsedDays, updated.ScheduledDays, updated.Reps, updated.Lapses, updated.LastReview,
		updated.NodeID,
	)
	if err != nil {
		return nil, err
	}

	revlogID := uuid.NewString()
	_, err = tx.ExecContext(ctx, `
		INSERT INTO srs_revlogs (
			id, node_id, map_id, rating, state, due, stability, difficulty,
			elapsed_days, scheduled_days, prev_card_json, review_time
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		revlogID, updated.NodeID, updated.MapID, rating,
		int(info.ReviewLog.State), updated.Due, updated.Stability, updated.Difficulty,
		int64(info.ReviewLog.ElapsedDays), int64(info.ReviewLog.ScheduledDays),
		string(prevJSON), nowMs,
	)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &model.SRSReviewResponse{
		Card:     updated,
		RevlogID: revlogID,
		Previews: s.BuildPreviews(updated, now),
	}, nil
}

func (s *Service) UndoReview(ctx context.Context, nodeID string) (*model.SRSUndoResponse, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var revlogID, prevJSON string
	err = tx.QueryRowContext(ctx, `
		SELECT id, prev_card_json
		FROM srs_revlogs
		WHERE node_id = ?
		ORDER BY review_time DESC
		LIMIT 1`, nodeID,
	).Scan(&revlogID, &prevJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNoRevlogToUndo
	}
	if err != nil {
		return nil, err
	}

	var prevCard model.SRSCard
	if err := json.Unmarshal([]byte(prevJSON), &prevCard); err != nil {
		return nil, fmt.Errorf("unmarshal prev card: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE srs_cards
		SET state = ?, step = ?, due = ?, stability = ?, difficulty = ?,
		    elapsed_days = ?, scheduled_days = ?, reps = ?, lapses = ?, last_review = ?
		WHERE node_id = ?`,
		prevCard.State, prevCard.Step, prevCard.Due, prevCard.Stability, prevCard.Difficulty,
		prevCard.ElapsedDays, prevCard.ScheduledDays, prevCard.Reps, prevCard.Lapses, prevCard.LastReview,
		prevCard.NodeID,
	)
	if err != nil {
		return nil, err
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM srs_revlogs WHERE id = ?`, revlogID); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT OR REPLACE INTO srs_revlog_tombstones (revlog_id, node_id, map_id, deleted_at)
		VALUES (?, ?, ?, ?)`,
		revlogID, prevCard.NodeID, prevCard.MapID, time.Now().UnixMilli(),
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &model.SRSUndoResponse{
		Card:           prevCard,
		UndoneRevlogID: revlogID,
		Previews:       s.BuildPreviews(prevCard, time.Now()),
	}, nil
}

// ReplayCardFromLogs deterministically reconstructs an SRSCard from chronological revlogs.
func (s *Service) ReplayCardFromLogs(nodeID, mapID string, fallbackDueMs int64, logs []model.SRSRevlog) model.SRSCard {
	if len(logs) == 0 {
		return model.SRSCard{
			NodeID: nodeID,
			MapID:  mapID,
			State:  int(fsrs.New),
			Due:    fallbackDueMs,
		}
	}
	sorted := make([]model.SRSRevlog, len(logs))
	copy(sorted, logs)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].ReviewTime != sorted[j].ReviewTime {
			return sorted[i].ReviewTime < sorted[j].ReviewTime
		}
		return sorted[i].ID < sorted[j].ID
	})
	card := fsrs.NewCard()
	card.Due = time.UnixMilli(sorted[0].ReviewTime)
	for _, lg := range sorted {
		if lg.Rating < 1 || lg.Rating > 4 {
			continue
		}
		revTime := time.UnixMilli(lg.ReviewTime)
		sched := s.params.Repeat(card, revTime)
		card = sched[fsrs.Rating(lg.Rating)].Card
	}
	return fromFSRSCard(nodeID, mapID, card)
}
