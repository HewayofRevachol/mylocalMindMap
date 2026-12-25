package com.mindmaplocal.android.data.local

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "maps")
data class MapDbEntity(
    @PrimaryKey val id: String,
    val title: String,
    @ColumnInfo(name = "root_id") val rootId: String,
    @ColumnInfo(name = "layout_type") val layoutType: String,
    val revision: Long,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    @ColumnInfo(name = "sync_version") val syncVersion: String = ""
)

@Entity(
    tableName = "nodes",
    indices = [
        Index(value = ["map_id", "parent_id", "sort_order"]),
        Index(value = ["map_id", "is_recall"])
    ]
)
data class NodeDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "parent_id") val parentId: String?,
    @ColumnInfo(name = "node_role") val nodeRole: String,
    val side: String?,
    @ColumnInfo(name = "sort_order") val sortOrder: Double,
    @ColumnInfo(name = "content_json") val contentJson: String,
    @ColumnInfo(name = "plain_text") val plainText: String,
    val collapsed: Int,
    @ColumnInfo(name = "is_recall") val isRecall: Int,
    val mastery: Int,
    @ColumnInfo(name = "style_json") val styleJson: String,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long?
)

@Entity(tableName = "boundaries", indices = [Index(value = ["map_id"])])
data class BoundaryDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "parent_id") val parentId: String,
    @ColumnInfo(name = "start_node_id") val startNodeId: String,
    @ColumnInfo(name = "end_node_id") val endNodeId: String,
    val label: String,
    @ColumnInfo(name = "style_json") val styleJson: String,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long?
)

@Entity(tableName = "summaries", indices = [Index(value = ["map_id"])])
data class SummaryDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "parent_id") val parentId: String,
    @ColumnInfo(name = "start_node_id") val startNodeId: String,
    @ColumnInfo(name = "end_node_id") val endNodeId: String,
    @ColumnInfo(name = "summary_root_id") val summaryRootId: String,
    @ColumnInfo(name = "style_json") val styleJson: String,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long?
)

@Entity(tableName = "relationships", indices = [Index(value = ["map_id"])])
data class RelationshipDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "source_node_id") val sourceNodeId: String,
    @ColumnInfo(name = "target_node_id") val targetNodeId: String,
    val label: String,
    @ColumnInfo(name = "ctrl_json") val ctrlJson: String,
    @ColumnInfo(name = "style_json") val styleJson: String,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long?
)

@Entity(
    tableName = "node_links",
    indices = [Index(value = ["map_id"]), Index(value = ["source_node_id"]), Index(value = ["target_node_id"])]
)
data class NodeLinkDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "source_node_id") val sourceNodeId: String,
    @ColumnInfo(name = "target_node_id") val targetNodeId: String,
    val label: String,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long?
)

@Entity(tableName = "srs_cards", indices = [Index(value = ["map_id", "due"])])
data class SrsCardDbEntity(
    @PrimaryKey @ColumnInfo(name = "node_id") val nodeId: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    val state: Int,
    val step: Int,
    val due: Long,
    val stability: Double,
    val difficulty: Double,
    @ColumnInfo(name = "elapsed_days") val elapsedDays: Long,
    @ColumnInfo(name = "scheduled_days") val scheduledDays: Long,
    val reps: Long,
    val lapses: Long,
    @ColumnInfo(name = "last_review") val lastReview: Long?
)

@Entity(tableName = "srs_revlogs", indices = [Index(value = ["node_id", "review_time"]), Index(value = ["map_id"])])
data class SrsRevlogDbEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "node_id") val nodeId: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    val rating: Int,
    val state: Int,
    val due: Long,
    val stability: Double,
    val difficulty: Double,
    @ColumnInfo(name = "elapsed_days") val elapsedDays: Long,
    @ColumnInfo(name = "scheduled_days") val scheduledDays: Long,
    @ColumnInfo(name = "prev_card_json") val prevCardJson: String,
    @ColumnInfo(name = "review_time") val reviewTime: Long,
    val synced: Int = 0
)

@Entity(tableName = "local_learning_patches")
data class LearningPatchDbEntity(
    @PrimaryKey @ColumnInfo(name = "node_id") val nodeId: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    val mastery: Int?,
    @ColumnInfo(name = "is_recall") val isRecall: Int?,
    val collapsed: Int?,
    @ColumnInfo(name = "updated_at") val updatedAt: Long
)

@Entity(tableName = "srs_revlog_tombstones")
data class RevlogTombstoneDbEntity(
    @PrimaryKey @ColumnInfo(name = "revlog_id") val revlogId: String,
    @ColumnInfo(name = "node_id") val nodeId: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "deleted_at") val deletedAt: Long
)
