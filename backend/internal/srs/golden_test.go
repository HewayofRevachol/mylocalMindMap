package srs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	fsrs "github.com/open-spaced-repetition/go-fsrs"
)

type GoldenStep struct {
	Rating        int     `json:"rating"`
	OffsetSec     int64   `json:"offset_sec"`
	State         int     `json:"state"`
	DueMs         int64   `json:"due_ms"`
	Stability     float64 `json:"stability"`
	Difficulty    float64 `json:"difficulty"`
	ElapsedDays   int64   `json:"elapsed_days"`
	ScheduledDays int64   `json:"scheduled_days"`
	Reps          int64   `json:"reps"`
	Lapses        int64   `json:"lapses"`
}

type GoldenSequence struct {
	Name   string       `json:"name"`
	BaseMs int64        `json:"base_ms"`
	Steps  []GoldenStep `json:"steps"`
}

func TestFSRSGoldenSequences(t *testing.T) {
	params := fsrs.DefaultParam()
	base := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	specs := []struct {
		name  string
		steps [][2]int64 // [rating, deltaSecondsFromPrev]
	}{
		{"all_good", [][2]int64{{3, 0}, {3, 600}, {3, 4 * 86400}, {3, 12 * 86400}, {3, 30 * 86400}}},
		{"easy_start", [][2]int64{{4, 0}, {4, 11 * 86400}, {3, 40 * 86400}, {2, 90 * 86400}}},
		{"again_and_recover", [][2]int64{{1, 0}, {2, 60}, {3, 600}, {1, 2 * 86400}, {3, 300}, {3, 3 * 86400}}},
		{"hard_then_lapse", [][2]int64{{2, 0}, {3, 300}, {2, 2 * 86400}, {1, 5 * 86400}, {4, 300}}},
	}

	out := make([]GoldenSequence, 0, len(specs))
	for _, sp := range specs {
		card := fsrs.NewCard()
		cur := base
		var seq GoldenSequence
		seq.Name = sp.name
		seq.BaseMs = base.UnixMilli()
		var totalOffset int64
		for _, pair := range sp.steps {
			rating := int(pair[0])
			totalOffset += pair[1]
			cur = base.Add(time.Duration(totalOffset) * time.Second)
			sched := params.Repeat(card, cur)
			card = sched[fsrs.Rating(rating)].Card
			seq.Steps = append(seq.Steps, GoldenStep{
				Rating:        rating,
				OffsetSec:     totalOffset,
				State:         int(card.State),
				DueMs:         card.Due.UnixMilli(),
				Stability:     card.Stability,
				Difficulty:    card.Difficulty,
				ElapsedDays:   int64(card.ElapsedDays),
				ScheduledDays: int64(card.ScheduledDays),
				Reps:          int64(card.Reps),
				Lapses:        int64(card.Lapses),
			})
		}
		out = append(out, seq)
	}

	if target := os.Getenv("WRITE_FSRS_GOLDEN"); target != "" {
		_ = os.MkdirAll(filepath.Dir(target), 0o755)
		b, err := json.MarshalIndent(out, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
