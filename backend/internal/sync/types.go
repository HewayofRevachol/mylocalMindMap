package lansync

import "mindmap-local/backend/internal/model"

const (
	ProtocolVersion  = 1
	DiscoveryUDPPort = 18429
	DiscoveryMagic   = "MINDMAP_SYNC_DISCOVER_V1"
)

type DeviceInfo struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	CreatedAt  int64  `json:"created_at"`
	LastSyncAt int64  `json:"last_sync_at"`
}

type AdminSyncStatus struct {
	Enabled       bool         `json:"enabled"`
	Port          int          `json:"port"`
	ServerID      string       `json:"server_id"`
	URLs          []string     `json:"urls"`
	PairCode      string       `json:"pair_code,omitempty"`
	PairExpiresAt int64        `json:"pair_expires_at,omitempty"`
	QRPayload     string       `json:"qr_payload,omitempty"`
	Devices       []DeviceInfo `json:"devices"`
}

type PairRequest struct {
	PairCode   string `json:"pair_code"`
	DeviceName string `json:"device_name"`
}

type PairResponse struct {
	ServerID    string `json:"server_id"`
	DeviceID    string `json:"device_id"`
	DeviceToken string `json:"device_token"`
}

type MapSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Revision    int64  `json:"revision"`
	SyncVersion string `json:"sync_version"`
	UpdatedAt   int64  `json:"updated_at"`
	NodeCount   int    `json:"node_count"`
	RecallCount int    `json:"recall_count"`
}

type ClientStatusResponse struct {
	ServerID   string       `json:"server_id"`
	ServerTime int64        `json:"server_time"`
	Maps       []MapSummary `json:"maps"`
}

type LearningPatch struct {
	NodeID    string `json:"node_id"`
	MapID     string `json:"map_id"`
	Mastery   *int   `json:"mastery,omitempty"`
	IsRecall  *int   `json:"is_recall,omitempty"`
	Collapsed *int   `json:"collapsed,omitempty"`
	UpdatedAt int64  `json:"updated_at"`
}

type RevlogTombstone struct {
	RevlogID  string `json:"revlog_id"`
	NodeID    string `json:"node_id"`
	MapID     string `json:"map_id"`
	DeletedAt int64  `json:"deleted_at"`
}

type ExchangeRequest struct {
	ClientTime       int64             `json:"client_time"`
	KnownMapVersions map[string]string `json:"known_map_versions"`
	LearningPatches  []LearningPatch   `json:"learning_patches"`
	NewRevlogs       []model.SRSRevlog `json:"new_revlogs"`
	RevlogTombstones []RevlogTombstone `json:"revlog_tombstones"`
}

type MapSyncBundle struct {
	SyncVersion      string            `json:"sync_version"`
	Snapshot         model.MapSnapshot `json:"snapshot"`
	SRSRevlogs       []model.SRSRevlog `json:"srs_revlogs"`
	RevlogTombstones []RevlogTombstone `json:"revlog_tombstones"`
}

type ExchangeResponse struct {
	ServerID        string          `json:"server_id"`
	ServerTime      int64           `json:"server_time"`
	ActiveMapIDs    []string        `json:"active_map_ids"`
	UpdatedMaps     []MapSyncBundle `json:"updated_maps"`
	AppliedPatches  int             `json:"applied_patches"`
	AppliedRevlogs  int             `json:"applied_revlogs"`
	ReplayedCards   int             `json:"replayed_cards"`
}

type DiscoveryAnnouncement struct {
	ServerID string `json:"server_id"`
	Port     int    `json:"port"`
	Name     string `json:"name"`
	Protocol int    `json:"protocol"`
}
