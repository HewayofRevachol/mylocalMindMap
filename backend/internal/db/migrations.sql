-- 1. 导图元数据表
CREATE TABLE IF NOT EXISTS maps (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    root_id TEXT NOT NULL,
    layout_type TEXT NOT NULL DEFAULT 'logic_right',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 2. 节点表
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    parent_id TEXT,
    node_role TEXT NOT NULL DEFAULT 'normal',
    side TEXT DEFAULT NULL,
    sort_order REAL NOT NULL DEFAULT 0,
    content_json TEXT NOT NULL,
    collapsed INTEGER NOT NULL DEFAULT 0,
    is_recall INTEGER NOT NULL DEFAULT 0,
    mastery INTEGER NOT NULL DEFAULT 0,
    style_json TEXT DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_nodes_map_parent_order
    ON nodes(map_id, parent_id, sort_order) WHERE deleted_at IS NULL;

-- 3. 外框表
CREATE TABLE IF NOT EXISTS boundaries (
    id TEXT PRIMARY KEY,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    parent_id TEXT NOT NULL REFERENCES nodes(id),
    start_node_id TEXT NOT NULL REFERENCES nodes(id),
    end_node_id TEXT NOT NULL REFERENCES nodes(id),
    label TEXT DEFAULT '',
    style_json TEXT DEFAULT '{}',
    deleted_at INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_boundaries_map
    ON boundaries(map_id) WHERE deleted_at IS NULL;

-- 4. 概要表
CREATE TABLE IF NOT EXISTS summaries (
    id TEXT PRIMARY KEY,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    parent_id TEXT NOT NULL REFERENCES nodes(id),
    start_node_id TEXT NOT NULL REFERENCES nodes(id),
    end_node_id TEXT NOT NULL REFERENCES nodes(id),
    summary_root_id TEXT NOT NULL REFERENCES nodes(id),
    style_json TEXT DEFAULT '{}',
    deleted_at INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_summaries_map
    ON summaries(map_id) WHERE deleted_at IS NULL;

-- 5. 跨节点联系线表
CREATE TABLE IF NOT EXISTS relationships (
    id TEXT PRIMARY KEY,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    source_node_id TEXT NOT NULL REFERENCES nodes(id),
    target_node_id TEXT NOT NULL REFERENCES nodes(id),
    label TEXT DEFAULT '',
    ctrl_json TEXT DEFAULT '{}',
    style_json TEXT DEFAULT '{}',
    deleted_at INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_relationships_map
    ON relationships(map_id) WHERE deleted_at IS NULL;

-- 6. 外挂双向链接表
CREATE TABLE IF NOT EXISTS node_links (
    id TEXT PRIMARY KEY,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    source_node_id TEXT NOT NULL REFERENCES nodes(id),
    target_node_id TEXT NOT NULL REFERENCES nodes(id),
    label TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    deleted_at INTEGER DEFAULT NULL,
    CHECK (source_node_id != target_node_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_node_links_active_pair
    ON node_links(source_node_id, target_node_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_node_links_source
    ON node_links(source_node_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_node_links_target
    ON node_links(target_node_id) WHERE deleted_at IS NULL;

-- 7. FSRS 复习卡片状态表
CREATE TABLE IF NOT EXISTS srs_cards (
    node_id TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    state INTEGER NOT NULL DEFAULT 0,
    step INTEGER NOT NULL DEFAULT 0,
    due INTEGER NOT NULL,
    stability REAL NOT NULL DEFAULT 0,
    difficulty REAL NOT NULL DEFAULT 0,
    elapsed_days INTEGER NOT NULL DEFAULT 0,
    scheduled_days INTEGER NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_review INTEGER
);
CREATE INDEX IF NOT EXISTS idx_srs_cards_map_due ON srs_cards(map_id, due);

-- 8. FSRS 复习日志表
CREATE TABLE IF NOT EXISTS srs_revlogs (
    id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL,
    state INTEGER NOT NULL,
    due INTEGER NOT NULL,
    stability REAL NOT NULL,
    difficulty REAL NOT NULL,
    elapsed_days INTEGER NOT NULL,
    scheduled_days INTEGER NOT NULL,
    prev_card_json TEXT NOT NULL,
    review_time INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_srs_revlogs_node_time ON srs_revlogs(node_id, review_time DESC);

-- 9. 局域网同步元数据与设备表
CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_sync_at INTEGER NOT NULL
);

-- 10. FSRS 撤回墓碑表（防止双端同步时已撤回日志复活）
CREATE TABLE IF NOT EXISTS srs_revlog_tombstones (
    revlog_id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL,
    map_id TEXT NOT NULL,
    deleted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_srs_tombstones_map ON srs_revlog_tombstones(map_id);
