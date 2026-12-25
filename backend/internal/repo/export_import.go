package repo

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"mindmap-local/backend/internal/model"
)

func (r *Repository) ExportMarkdown(ctx context.Context, mapID string) (string, error) {
	snap, err := r.GetMapSnapshot(ctx, mapID)
	if err != nil {
		return "", err
	}

	nodeMap := make(map[string]model.Node, len(snap.Nodes))
	children := make(map[string][]model.Node)
	for _, n := range snap.Nodes {
		nodeMap[n.ID] = n
		if n.ParentID != nil {
			children[*n.ParentID] = append(children[*n.ParentID], n)
		}
	}
	for pid := range children {
		sort.Slice(children[pid], func(i, j int) bool {
			return children[pid][i].SortOrder < children[pid][j].SortOrder
		})
	}

	summariesByParent := make(map[string][]model.Summary)
	for _, s := range snap.Summaries {
		summariesByParent[s.ParentID] = append(summariesByParent[s.ParentID], s)
	}

	var sb strings.Builder
	var walk func(nodeID string, depth int)
	walk = func(nodeID string, depth int) {
		n, ok := nodeMap[nodeID]
		if !ok {
			return
		}
		text := contentJSONToMarkdown(n.ContentJSON)
		if depth == 0 {
			sb.WriteString("# " + text + "\n\n")
		} else {
			indent := strings.Repeat("  ", depth-1)
			lines := strings.Split(text, "\n")
			sb.WriteString(indent + "- " + lines[0] + "\n")
			for _, ln := range lines[1:] {
				sb.WriteString(indent + "  " + ln + "\n")
			}
		}

		for _, child := range children[nodeID] {
			walk(child.ID, depth+1)
		}

		for _, sum := range summariesByParent[nodeID] {
			if sr, exists := nodeMap[sum.SummaryRootID]; exists {
				indent := strings.Repeat("  ", depth)
				sb.WriteString(indent + "- [概要] " + contentJSONToMarkdown(sr.ContentJSON) + "\n")
				for _, sc := range children[sr.ID] {
					walk(sc.ID, depth+2)
				}
			}
		}
	}

	walk(snap.Map.RootID, 0)
	return sb.String(), nil
}

func contentJSONToMarkdown(raw string) string {
	var paras []model.Paragraph
	if err := json.Unmarshal([]byte(raw), &paras); err != nil || len(paras) == 0 {
		return ""
	}
	lines := make([]string, 0, len(paras))
	for _, p := range paras {
		var sb strings.Builder
		for _, r := range p.Runs {
			t := r.Text
			if t == "" {
				continue
			}
			if r.Code {
				t = "`" + t + "`"
			} else {
				if r.Bold {
					t = "**" + t + "**"
				}
				if r.Italic {
					t = "*" + t + "*"
				}
				if r.Strike {
					t = "~~" + t + "~~"
				}
				if r.Highlight != "" {
					t = "==" + t + "=="
				}
			}
			sb.WriteString(t)
		}
		lines = append(lines, sb.String())
	}
	return strings.Join(lines, "\n")
}

func (r *Repository) ImportSnapshot(ctx context.Context, snap model.MapSnapshot) (*model.Map, error) {
	if len(snap.Nodes) == 0 {
		return nil, fmt.Errorf("import snapshot has no nodes")
	}
	now := nowMs()
	newMapID := newID()

	// Remap all IDs to prevent collisions with existing maps
	nodeIDMap := make(map[string]string, len(snap.Nodes))
	for _, n := range snap.Nodes {
		nodeIDMap[n.ID] = newID()
	}
	newRootID, ok := nodeIDMap[snap.Map.RootID]
	if !ok {
		newRootID = nodeIDMap[snap.Nodes[0].ID]
	}

	title := snap.Map.Title
	if title == "" {
		title = "导入的思维导图"
	}
	layoutType := snap.Map.LayoutType
	if layoutType != "mindmap_balanced" {
		layoutType = "logic_right"
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
		return nil, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO maps (id, title, root_id, layout_type, revision, created_at, updated_at)
		VALUES (?, ?, ?, ?, 1, ?, ?)`,
		newMapID, title, newRootID, layoutType, now, now,
	)
	if err != nil {
		return nil, err
	}

	for _, n := range snap.Nodes {
		newNID := nodeIDMap[n.ID]
		var newPID *string
		if n.ParentID != nil {
			if mapped, exists := nodeIDMap[*n.ParentID]; exists {
				newPID = &mapped
			}
		}
		role := n.NodeRole
		if role == "" {
			role = "normal"
		}
		style := n.StyleJSON
		if style == "" {
			style = "{}"
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO nodes (id, map_id, parent_id, node_role, side, sort_order, content_json, collapsed, is_recall, mastery, style_json, updated_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
			newNID, newMapID, newPID, role, n.Side, n.SortOrder, n.ContentJSON, n.Collapsed, n.IsRecall, n.Mastery, style, now,
		)
		if err != nil {
			return nil, err
		}
	}

	for _, b := range snap.Boundaries {
		pid, ok1 := nodeIDMap[b.ParentID]
		sid, ok2 := nodeIDMap[b.StartNodeID]
		eid, ok3 := nodeIDMap[b.EndNodeID]
		if !ok1 || !ok2 || !ok3 {
			continue
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO boundaries (id, map_id, parent_id, start_node_id, end_node_id, label, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
			newID(), newMapID, pid, sid, eid, b.Label, b.StyleJSON,
		)
		if err != nil {
			return nil, err
		}
	}

	for _, s := range snap.Summaries {
		pid, ok1 := nodeIDMap[s.ParentID]
		sid, ok2 := nodeIDMap[s.StartNodeID]
		eid, ok3 := nodeIDMap[s.EndNodeID]
		rid, ok4 := nodeIDMap[s.SummaryRootID]
		if !ok1 || !ok2 || !ok3 || !ok4 {
			continue
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO summaries (id, map_id, parent_id, start_node_id, end_node_id, summary_root_id, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
			newID(), newMapID, pid, sid, eid, rid, s.StyleJSON,
		)
		if err != nil {
			return nil, err
		}
	}

	for _, rel := range snap.Relationships {
		sid, ok1 := nodeIDMap[rel.SourceNodeID]
		tid, ok2 := nodeIDMap[rel.TargetNodeID]
		if !ok1 || !ok2 {
			continue
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO relationships (id, map_id, source_node_id, target_node_id, label, ctrl_json, style_json, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
			newID(), newMapID, sid, tid, rel.Label, rel.CtrlJSON, rel.StyleJSON,
		)
		if err != nil {
			return nil, err
		}
	}

	for _, lk := range snap.NodeLinks {
		sid, ok1 := nodeIDMap[lk.SourceNodeID]
		tid, ok2 := nodeIDMap[lk.TargetNodeID]
		if !ok1 || !ok2 || sid == tid {
			continue
		}
		_, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO node_links (id, map_id, source_node_id, target_node_id, label, created_at, deleted_at)
			VALUES (?, ?, ?, ?, ?, ?, NULL)`,
			newID(), newMapID, sid, tid, lk.Label, now,
		)
		if err != nil {
			return nil, err
		}
	}

	srsInserted := make(map[string]bool)
	for _, c := range snap.SRSCards {
		nid, ok := nodeIDMap[c.NodeID]
		if !ok {
			continue
		}
		_, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO srs_cards (
				node_id, map_id, state, step, due, stability, difficulty,
				elapsed_days, scheduled_days, reps, lapses, last_review
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			nid, newMapID, c.State, c.Step, c.Due, c.Stability, c.Difficulty,
			c.ElapsedDays, c.ScheduledDays, c.Reps, c.Lapses, c.LastReview,
		)
		if err != nil {
			return nil, err
		}
		srsInserted[nid] = true
	}

	for _, n := range snap.Nodes {
		if n.IsRecall == 1 {
			nid := nodeIDMap[n.ID]
			if !srsInserted[nid] {
				_, _ = tx.ExecContext(ctx, `
					INSERT OR IGNORE INTO srs_cards (node_id, map_id, state, step, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, last_review)
					VALUES (?, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, NULL)`,
					nid, newMapID, now,
				)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &model.Map{
		ID:         newMapID,
		Title:      title,
		RootID:     newRootID,
		LayoutType: layoutType,
		Revision:   1,
		CreatedAt:  now,
		UpdatedAt:  now,
	}, nil
}
