package model

type Map struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	RootID     string `json:"root_id"`
	LayoutType string `json:"layout_type"`
	Revision   int64  `json:"revision"`
	CreatedAt  int64  `json:"created_at"`
	UpdatedAt  int64  `json:"updated_at"`
}

type Node struct {
	ID          string  `json:"id"`
	MapID       string  `json:"map_id"`
	ParentID    *string `json:"parent_id"`
	NodeRole    string  `json:"node_role"`
	Side        *string `json:"side"`
	SortOrder   float64 `json:"sort_order"`
	ContentJSON string  `json:"content_json"`
	Collapsed   int     `json:"collapsed"`
	IsRecall    int     `json:"is_recall"`
	Mastery     int     `json:"mastery"`
	StyleJSON   string  `json:"style_json"`
	UpdatedAt   int64   `json:"updated_at"`
	DeletedAt   *int64  `json:"deleted_at"`
}

type Boundary struct {
	ID          string `json:"id"`
	MapID       string `json:"map_id"`
	ParentID    string `json:"parent_id"`
	StartNodeID string `json:"start_node_id"`
	EndNodeID   string `json:"end_node_id"`
	Label       string `json:"label"`
	StyleJSON   string `json:"style_json"`
	DeletedAt   *int64 `json:"deleted_at"`
}

type Summary struct {
	ID            string `json:"id"`
	MapID         string `json:"map_id"`
	ParentID      string `json:"parent_id"`
	StartNodeID   string `json:"start_node_id"`
	EndNodeID     string `json:"end_node_id"`
	SummaryRootID string `json:"summary_root_id"`
	StyleJSON     string `json:"style_json"`
	DeletedAt     *int64 `json:"deleted_at"`
}

type Relationship struct {
	ID           string `json:"id"`
	MapID        string `json:"map_id"`
	SourceNodeID string `json:"source_node_id"`
	TargetNodeID string `json:"target_node_id"`
	Label        string `json:"label"`
	CtrlJSON     string `json:"ctrl_json"`
	StyleJSON    string `json:"style_json"`
	DeletedAt    *int64 `json:"deleted_at"`
}

type NodeLink struct {
	ID           string `json:"id"`
	MapID        string `json:"map_id"`
	SourceNodeID string `json:"source_node_id"`
	TargetNodeID string `json:"target_node_id"`
	Label        string `json:"label"`
	CreatedAt    int64  `json:"created_at"`
	DeletedAt    *int64 `json:"deleted_at"`
}

type SRSCard struct {
	NodeID        string  `json:"node_id"`
	MapID         string  `json:"map_id"`
	State         int     `json:"state"`
	Step          int     `json:"step"`
	Due           int64   `json:"due"`
	Stability     float64 `json:"stability"`
	Difficulty    float64 `json:"difficulty"`
	ElapsedDays   int64   `json:"elapsed_days"`
	ScheduledDays int64   `json:"scheduled_days"`
	Reps          int64   `json:"reps"`
	Lapses        int64   `json:"lapses"`
	LastReview    *int64  `json:"last_review"`
}

type SRSRevlog struct {
	ID            string  `json:"id"`
	NodeID        string  `json:"node_id"`
	MapID         string  `json:"map_id"`
	Rating        int     `json:"rating"`
	State         int     `json:"state"`
	Due           int64   `json:"due"`
	Stability     float64 `json:"stability"`
	Difficulty    float64 `json:"difficulty"`
	ElapsedDays   int64   `json:"elapsed_days"`
	ScheduledDays int64   `json:"scheduled_days"`
	PrevCardJSON  string  `json:"prev_card_json"`
	ReviewTime    int64   `json:"review_time"`
}

type MapSnapshot struct {
	Map           Map            `json:"map"`
	Nodes         []Node         `json:"nodes"`
	Boundaries    []Boundary     `json:"boundaries"`
	Summaries     []Summary      `json:"summaries"`
	Relationships []Relationship `json:"relationships"`
	NodeLinks     []NodeLink     `json:"node_links"`
	SRSCards      []SRSCard      `json:"srs_cards"`
}

type MutationUpserts struct {
	Nodes         []Node         `json:"nodes,omitempty"`
	Boundaries    []Boundary     `json:"boundaries,omitempty"`
	Summaries     []Summary      `json:"summaries,omitempty"`
	Relationships []Relationship `json:"relationships,omitempty"`
	NodeLinks     []NodeLink     `json:"node_links,omitempty"`
}

type MutationSoftDeletes struct {
	Nodes         []string `json:"nodes,omitempty"`
	Boundaries    []string `json:"boundaries,omitempty"`
	Summaries     []string `json:"summaries,omitempty"`
	Relationships []string `json:"relationships,omitempty"`
	NodeLinks     []string `json:"node_links,omitempty"`
}

type MutationBatch struct {
	Upserts     MutationUpserts     `json:"upserts"`
	SoftDeletes MutationSoftDeletes `json:"soft_deletes"`
}

type MutationRequest struct {
	BaseRevision int64         `json:"base_revision"`
	Batch        MutationBatch `json:"batch"`
}

type MutationResponse struct {
	Revision int64     `json:"revision"`
	SRSCards []SRSCard `json:"srs_cards,omitempty"`
}

type RatingPreview struct {
	Rating        int    `json:"rating"`
	Label         string `json:"label"`
	Due           int64  `json:"due"`
	IntervalLabel string `json:"interval_label"`
}

type SRSQueueItem struct {
	Card     SRSCard         `json:"card"`
	Previews []RatingPreview `json:"previews"`
}

type SRSQueueResponse struct {
	MapID      string         `json:"map_id"`
	Now        int64          `json:"now"`
	DueCount   int            `json:"due_count"`
	NewCount   int            `json:"new_count"`
	TotalCount int            `json:"total_count"`
	Items      []SRSQueueItem `json:"items"`
}

type SRSReviewRequest struct {
	Rating int `json:"rating"`
}

type SRSReviewResponse struct {
	Card     SRSCard         `json:"card"`
	RevlogID string          `json:"revlog_id"`
	Previews []RatingPreview `json:"previews"`
}

type SRSUndoResponse struct {
	Card           SRSCard         `json:"card"`
	UndoneRevlogID string          `json:"undone_revlog_id"`
	Previews       []RatingPreview `json:"previews"`
}

type TextRun struct {
	Text      string `json:"text"`
	Bold      bool   `json:"bold,omitempty"`
	Italic    bool   `json:"italic,omitempty"`
	Underline bool   `json:"underline,omitempty"`
	Strike    bool   `json:"strike,omitempty"`
	Code      bool   `json:"code,omitempty"`
	Highlight string `json:"highlight,omitempty"`
}

type Paragraph struct {
	Runs []TextRun `json:"runs"`
}
