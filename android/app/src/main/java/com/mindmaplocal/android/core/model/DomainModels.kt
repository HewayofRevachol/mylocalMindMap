package com.mindmaplocal.android.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class TextRun(
    val text: String = "",
    val bold: Boolean = false,
    val italic: Boolean = false,
    val underline: Boolean = false,
    val strike: Boolean = false,
    val code: Boolean = false,
    val highlight: String = ""
)

@Serializable
data class Paragraph(
    val runs: List<TextRun> = emptyList()
)

@Serializable
data class MapMeta(
    val id: String,
    val title: String,
    @SerialName("root_id") val rootId: String,
    @SerialName("layout_type") val layoutType: String = "logic_right",
    val revision: Long = 1L,
    @SerialName("created_at") val createdAt: Long = 0L,
    @SerialName("updated_at") val updatedAt: Long = 0L
)

@Serializable
data class NodeModel(
    val id: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("parent_id") val parentId: String? = null,
    @SerialName("node_role") val nodeRole: String = "normal",
    val side: String? = null,
    @SerialName("sort_order") val sortOrder: Double = 0.0,
    @SerialName("content_json") val contentJson: String = "[]",
    val collapsed: Int = 0,
    @SerialName("is_recall") val isRecall: Int = 0,
    val mastery: Int = 0,
    @SerialName("style_json") val styleJson: String = "{}",
    @SerialName("updated_at") val updatedAt: Long = 0L,
    @SerialName("deleted_at") val deletedAt: Long? = null
)

@Serializable
data class BoundaryModel(
    val id: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("parent_id") val parentId: String,
    @SerialName("start_node_id") val startNodeId: String,
    @SerialName("end_node_id") val endNodeId: String,
    val label: String = "",
    @SerialName("style_json") val styleJson: String = "{}",
    @SerialName("deleted_at") val deletedAt: Long? = null
)

@Serializable
data class SummaryModel(
    val id: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("parent_id") val parentId: String,
    @SerialName("start_node_id") val startNodeId: String,
    @SerialName("end_node_id") val endNodeId: String,
    @SerialName("summary_root_id") val summaryRootId: String,
    @SerialName("style_json") val styleJson: String = "{}",
    @SerialName("deleted_at") val deletedAt: Long? = null
)

@Serializable
data class RelationshipModel(
    val id: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("source_node_id") val sourceNodeId: String,
    @SerialName("target_node_id") val targetNodeId: String,
    val label: String = "",
    @SerialName("ctrl_json") val ctrlJson: String = "{}",
    @SerialName("style_json") val styleJson: String = "{}",
    @SerialName("deleted_at") val deletedAt: Long? = null
)

@Serializable
data class NodeLinkModel(
    val id: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("source_node_id") val sourceNodeId: String,
    @SerialName("target_node_id") val targetNodeId: String,
    val label: String = "",
    @SerialName("created_at") val createdAt: Long = 0L,
    @SerialName("deleted_at") val deletedAt: Long? = null
)

@Serializable
data class SRSCardModel(
    @SerialName("node_id") val nodeId: String,
    @SerialName("map_id") val mapId: String,
    val state: Int = 0,
    val step: Int = 0,
    val due: Long = 0L,
    val stability: Double = 0.0,
    val difficulty: Double = 0.0,
    @SerialName("elapsed_days") val elapsedDays: Long = 0L,
    @SerialName("scheduled_days") val scheduledDays: Long = 0L,
    val reps: Long = 0L,
    val lapses: Long = 0L,
    @SerialName("last_review") val lastReview: Long? = null
)

@Serializable
data class SRSRevlogModel(
    val id: String,
    @SerialName("node_id") val nodeId: String,
    @SerialName("map_id") val mapId: String,
    val rating: Int,
    val state: Int = 0,
    val due: Long = 0L,
    val stability: Double = 0.0,
    val difficulty: Double = 0.0,
    @SerialName("elapsed_days") val elapsedDays: Long = 0L,
    @SerialName("scheduled_days") val scheduledDays: Long = 0L,
    @SerialName("prev_card_json") val prevCardJson: String = "{}",
    @SerialName("review_time") val reviewTime: Long
)

@Serializable
data class MapSnapshot(
    val map: MapMeta,
    val nodes: List<NodeModel> = emptyList(),
    val boundaries: List<BoundaryModel> = emptyList(),
    val summaries: List<SummaryModel> = emptyList(),
    val relationships: List<RelationshipModel> = emptyList(),
    @SerialName("node_links") val nodeLinks: List<NodeLinkModel> = emptyList(),
    @SerialName("srs_cards") val srsCards: List<SRSCardModel> = emptyList()
)
