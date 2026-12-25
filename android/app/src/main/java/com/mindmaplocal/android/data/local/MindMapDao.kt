package com.mindmaplocal.android.data.local

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

data class MapLibraryRow(
    val id: String,
    val title: String,
    @ColumnInfo(name = "layout_type") val layoutType: String,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    @ColumnInfo(name = "node_count") val nodeCount: Int,
    @ColumnInfo(name = "recall_count") val recallCount: Int,
    @ColumnInfo(name = "due_count") val dueCount: Int,
    @ColumnInfo(name = "new_count") val newCount: Int
)

data class SearchHitRow(
    @ColumnInfo(name = "node_id") val nodeId: String,
    @ColumnInfo(name = "map_id") val mapId: String,
    @ColumnInfo(name = "map_title") val mapTitle: String,
    @ColumnInfo(name = "plain_text") val plainText: String,
    @ColumnInfo(name = "is_recall") val isRecall: Int,
    val mastery: Int
)

@Dao
interface MindMapDao {
    @Query(
        """
        SELECT m.id, m.title, m.layout_type, m.updated_at,
               (SELECT COUNT(*) FROM nodes n WHERE n.map_id = m.id AND n.deleted_at IS NULL) AS node_count,
               (SELECT COUNT(*) FROM nodes n WHERE n.map_id = m.id AND n.deleted_at IS NULL AND n.is_recall = 1) AS recall_count,
               (SELECT COUNT(*) FROM srs_cards c INNER JOIN nodes n ON n.id = c.node_id
                WHERE c.map_id = m.id AND n.deleted_at IS NULL AND n.is_recall = 1
                  AND c.state != 0 AND (c.due <= :nowMs OR ((c.state = 1 OR c.state = 3) AND c.due <= :windowMs))) AS due_count,
               (SELECT COUNT(*) FROM nodes n LEFT JOIN srs_cards c ON c.node_id = n.id
                WHERE n.map_id = m.id AND n.deleted_at IS NULL AND n.is_recall = 1
                  AND (c.node_id IS NULL OR c.state = 0)) AS new_count
        FROM maps m
        ORDER BY m.updated_at DESC
        """
    )
    fun observeLibrary(nowMs: Long, windowMs: Long): Flow<List<MapLibraryRow>>

    @Query("SELECT * FROM maps")
    suspend fun getAllMaps(): List<MapDbEntity>

    @Query("SELECT * FROM maps WHERE id = :mapId")
    suspend fun getMap(mapId: String): MapDbEntity?

    @Query("SELECT * FROM nodes WHERE map_id = :mapId AND deleted_at IS NULL ORDER BY sort_order ASC")
    suspend fun getActiveNodes(mapId: String): List<NodeDbEntity>

    @Query("SELECT * FROM boundaries WHERE map_id = :mapId AND deleted_at IS NULL")
    suspend fun getActiveBoundaries(mapId: String): List<BoundaryDbEntity>

    @Query("SELECT * FROM summaries WHERE map_id = :mapId AND deleted_at IS NULL")
    suspend fun getActiveSummaries(mapId: String): List<SummaryDbEntity>

    @Query("SELECT * FROM relationships WHERE map_id = :mapId AND deleted_at IS NULL")
    suspend fun getActiveRelationships(mapId: String): List<RelationshipDbEntity>

    @Query("SELECT * FROM node_links WHERE map_id = :mapId AND deleted_at IS NULL")
    suspend fun getActiveNodeLinks(mapId: String): List<NodeLinkDbEntity>

    @Query(
        """
        SELECT c.* FROM srs_cards c
        INNER JOIN nodes n ON n.id = c.node_id
        WHERE c.map_id = :mapId AND n.deleted_at IS NULL
        """
    )
    suspend fun getActiveCards(mapId: String): List<SrsCardDbEntity>

    @Query("SELECT * FROM nodes WHERE id = :nodeId")
    suspend fun getNode(nodeId: String): NodeDbEntity?

    @Query("SELECT * FROM srs_cards WHERE node_id = :nodeId")
    suspend fun getCard(nodeId: String): SrsCardDbEntity?

    @Query("SELECT * FROM srs_revlogs WHERE node_id = :nodeId ORDER BY review_time DESC, id DESC LIMIT 1")
    suspend fun getLatestRevlog(nodeId: String): SrsRevlogDbEntity?

    @Query("SELECT * FROM srs_revlogs WHERE synced = 0 ORDER BY review_time ASC")
    suspend fun getUnsyncedRevlogs(): List<SrsRevlogDbEntity>

    @Query("SELECT * FROM local_learning_patches")
    suspend fun getPendingLearningPatches(): List<LearningPatchDbEntity>

    @Query("SELECT * FROM local_learning_patches WHERE node_id = :nodeId")
    suspend fun getLearningPatch(nodeId: String): LearningPatchDbEntity?

    @Query("SELECT * FROM srs_revlog_tombstones")
    suspend fun getRevlogTombstones(): List<RevlogTombstoneDbEntity>

    @Query(
        """
        SELECT COUNT(*) FROM srs_cards c
        INNER JOIN nodes n ON n.id = c.node_id
        WHERE n.deleted_at IS NULL AND n.is_recall = 1
          AND c.state != 0 AND c.due <= :nowMs
        """
    )
    suspend fun countGlobalDueCards(nowMs: Long): Int

    @Query(
        """
        SELECT n.id AS node_id, n.map_id, m.title AS map_title, n.plain_text, n.is_recall, n.mastery
        FROM nodes n
        INNER JOIN maps m ON m.id = n.map_id
        WHERE n.deleted_at IS NULL
          AND (:mapId IS NULL OR n.map_id = :mapId)
          AND (:recallOnly = 0 OR n.is_recall = 1)
          AND (:masteryFilter < 0 OR n.mastery = :masteryFilter)
          AND (:query = '' OR LOWER(n.plain_text) LIKE '%' || LOWER(:query) || '%')
        ORDER BY n.updated_at DESC
        LIMIT 100
        """
    )
    suspend fun searchNodes(
        mapId: String?,
        query: String,
        recallOnly: Int,
        masteryFilter: Int
    ): List<SearchHitRow>

    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertMap(map: MapDbEntity)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertNodes(nodes: List<NodeDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertBoundaries(items: List<BoundaryDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertSummaries(items: List<SummaryDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertRelationships(items: List<RelationshipDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertNodeLinks(items: List<NodeLinkDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertCards(items: List<SrsCardDbEntity>)
    @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun insertCardIfAbsent(item: SrsCardDbEntity)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertRevlogs(items: List<SrsRevlogDbEntity>)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertLearningPatch(patch: LearningPatchDbEntity)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun upsertTombstones(items: List<RevlogTombstoneDbEntity>)

    @Query("UPDATE nodes SET mastery = :mastery, updated_at = :updatedAt WHERE id = :nodeId")
    suspend fun updateNodeMastery(nodeId: String, mastery: Int, updatedAt: Long)

    @Query("UPDATE nodes SET is_recall = :isRecall, updated_at = :updatedAt WHERE id = :nodeId")
    suspend fun updateNodeRecall(nodeId: String, isRecall: Int, updatedAt: Long)

    @Query("UPDATE nodes SET collapsed = :collapsed, updated_at = :updatedAt WHERE id = :nodeId")
    suspend fun updateNodeCollapsed(nodeId: String, collapsed: Int, updatedAt: Long)

    @Query("DELETE FROM srs_revlogs WHERE id = :revlogId")
    suspend fun deleteRevlogById(revlogId: String)

    @Query("UPDATE srs_revlogs SET synced = 1 WHERE synced = 0")
    suspend fun markAllRevlogsSynced()

    @Query("DELETE FROM local_learning_patches")
    suspend fun clearLearningPatches()

    @Query("DELETE FROM maps WHERE id = :mapId") suspend fun deleteMapRow(mapId: String)
    @Query("DELETE FROM nodes WHERE map_id = :mapId") suspend fun deleteMapNodes(mapId: String)
    @Query("DELETE FROM boundaries WHERE map_id = :mapId") suspend fun deleteMapBoundaries(mapId: String)
    @Query("DELETE FROM summaries WHERE map_id = :mapId") suspend fun deleteMapSummaries(mapId: String)
    @Query("DELETE FROM relationships WHERE map_id = :mapId") suspend fun deleteMapRelationships(mapId: String)
    @Query("DELETE FROM node_links WHERE map_id = :mapId") suspend fun deleteMapNodeLinks(mapId: String)
    @Query("DELETE FROM srs_cards WHERE map_id = :mapId") suspend fun deleteMapCards(mapId: String)
    @Query("DELETE FROM srs_revlogs WHERE map_id = :mapId") suspend fun deleteMapRevlogs(mapId: String)
    @Query("DELETE FROM srs_revlog_tombstones WHERE map_id = :mapId") suspend fun deleteMapTombstones(mapId: String)

    @Transaction
    suspend fun deleteMapCascade(mapId: String) {
        deleteMapTombstones(mapId)
        deleteMapRevlogs(mapId)
        deleteMapCards(mapId)
        deleteMapNodeLinks(mapId)
        deleteMapRelationships(mapId)
        deleteMapSummaries(mapId)
        deleteMapBoundaries(mapId)
        deleteMapNodes(mapId)
        deleteMapRow(mapId)
    }

    @Transaction
    suspend fun replaceMapData(
        map: MapDbEntity,
        nodes: List<NodeDbEntity>,
        boundaries: List<BoundaryDbEntity>,
        summaries: List<SummaryDbEntity>,
        relationships: List<RelationshipDbEntity>,
        nodeLinks: List<NodeLinkDbEntity>,
        cards: List<SrsCardDbEntity>,
        revlogs: List<SrsRevlogDbEntity>,
        tombstones: List<RevlogTombstoneDbEntity>
    ) {
        deleteMapCascade(map.id)
        upsertMap(map)
        upsertNodes(nodes)
        upsertBoundaries(boundaries)
        upsertSummaries(summaries)
        upsertRelationships(relationships)
        upsertNodeLinks(nodeLinks)
        upsertCards(cards)
        upsertRevlogs(revlogs)
        upsertTombstones(tombstones)
    }
}
