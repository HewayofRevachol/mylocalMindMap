package com.mindmaplocal.android.data.local

import com.mindmaplocal.android.core.model.BoundaryModel
import com.mindmaplocal.android.core.model.MapMeta
import com.mindmaplocal.android.core.model.NodeLinkModel
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.model.RelationshipModel
import com.mindmaplocal.android.core.model.SRSCardModel
import com.mindmaplocal.android.core.model.SRSRevlogModel
import com.mindmaplocal.android.core.model.SummaryModel
import com.mindmaplocal.android.core.richtext.RichTextParser

fun MapDbEntity.toModel() = MapMeta(id, title, rootId, layoutType, revision, createdAt, updatedAt)
fun MapMeta.toDb(syncVersion: String) = MapDbEntity(id, title, rootId, layoutType, revision, createdAt, updatedAt, syncVersion)

fun NodeDbEntity.toModel() = NodeModel(
    id, mapId, parentId, nodeRole, side, sortOrder, contentJson, collapsed, isRecall, mastery, styleJson, updatedAt, deletedAt
)
fun NodeModel.toDb() = NodeDbEntity(
    id, mapId, parentId, nodeRole, side, sortOrder, contentJson, RichTextParser.toPlainText(contentJson),
    collapsed, isRecall, mastery, styleJson, updatedAt, deletedAt
)

fun BoundaryDbEntity.toModel() = BoundaryModel(id, mapId, parentId, startNodeId, endNodeId, label, styleJson, deletedAt)
fun BoundaryModel.toDb() = BoundaryDbEntity(id, mapId, parentId, startNodeId, endNodeId, label, styleJson, deletedAt)

fun SummaryDbEntity.toModel() = SummaryModel(id, mapId, parentId, startNodeId, endNodeId, summaryRootId, styleJson, deletedAt)
fun SummaryModel.toDb() = SummaryDbEntity(id, mapId, parentId, startNodeId, endNodeId, summaryRootId, styleJson, deletedAt)

fun RelationshipDbEntity.toModel() = RelationshipModel(id, mapId, sourceNodeId, targetNodeId, label, ctrlJson, styleJson, deletedAt)
fun RelationshipModel.toDb() = RelationshipDbEntity(id, mapId, sourceNodeId, targetNodeId, label, ctrlJson, styleJson, deletedAt)

fun NodeLinkDbEntity.toModel() = NodeLinkModel(id, mapId, sourceNodeId, targetNodeId, label, createdAt, deletedAt)
fun NodeLinkModel.toDb() = NodeLinkDbEntity(id, mapId, sourceNodeId, targetNodeId, label, createdAt, deletedAt)

fun SrsCardDbEntity.toModel() = SRSCardModel(
    nodeId, mapId, state, step, due, stability, difficulty, elapsedDays, scheduledDays, reps, lapses, lastReview
)
fun SRSCardModel.toDb() = SrsCardDbEntity(
    nodeId, mapId, state, step, due, stability, difficulty, elapsedDays, scheduledDays, reps, lapses, lastReview
)

fun SrsRevlogDbEntity.toModel() = SRSRevlogModel(
    id, nodeId, mapId, rating, state, due, stability, difficulty, elapsedDays, scheduledDays, prevCardJson, reviewTime
)
fun SRSRevlogModel.toDb(synced: Int) = SrsRevlogDbEntity(
    id, nodeId, mapId, rating, state, due, stability, difficulty, elapsedDays, scheduledDays, prevCardJson, reviewTime, synced
)
