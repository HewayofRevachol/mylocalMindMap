package com.mindmaplocal.android.data.repository

import android.os.Build
import com.mindmaplocal.android.core.fsrs.FsrsEngine
import com.mindmaplocal.android.core.fsrs.FsrsRating
import com.mindmaplocal.android.core.fsrs.FsrsState
import com.mindmaplocal.android.core.fsrs.RatingPreview
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.model.MapSnapshot
import com.mindmaplocal.android.core.model.SRSCardModel
import com.mindmaplocal.android.core.model.SRSRevlogModel
import com.mindmaplocal.android.data.local.LearningPatchDbEntity
import com.mindmaplocal.android.data.local.MapLibraryRow
import com.mindmaplocal.android.data.local.MindMapDao
import com.mindmaplocal.android.data.local.RevlogTombstoneDbEntity
import com.mindmaplocal.android.data.local.SearchHitRow
import com.mindmaplocal.android.data.local.SrsCardDbEntity
import com.mindmaplocal.android.data.local.SyncPeerConfig
import com.mindmaplocal.android.data.local.SyncPrefs
import com.mindmaplocal.android.data.local.toDb
import com.mindmaplocal.android.data.local.toModel
import com.mindmaplocal.android.data.sync.DiscoveredServer
import com.mindmaplocal.android.data.sync.ExchangeRequestDto
import com.mindmaplocal.android.data.sync.ExchangeResponseDto
import com.mindmaplocal.android.data.sync.LanSyncClient
import com.mindmaplocal.android.data.sync.LearningPatchDto
import com.mindmaplocal.android.data.sync.RevlogTombstoneDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.util.UUID

data class LocalSrsQueueItem(
    val card: SRSCardModel,
    val previews: List<RatingPreview>
)

data class SyncSummary(
    val updatedMapCount: Int,
    val appliedPatches: Int,
    val appliedRevlogs: Int,
    val totalMaps: Int,
    val transport: String = "Wi-Fi 局域网"
)

class MindMapRepository(
    private val dao: MindMapDao,
    val prefs: SyncPrefs,
    private val syncClient: LanSyncClient,
    val fsrs: FsrsEngine = FsrsEngine()
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    fun observeLibrary(): Flow<List<MapLibraryRow>> {
        val now = System.currentTimeMillis()
        return dao.observeLibrary(now, now + 20 * 60_000L)
    }

    suspend fun loadMapIndex(mapId: String): MapDocumentIndex? = withContext(Dispatchers.Default) {
        val map = dao.getMap(mapId) ?: return@withContext null
        val snap = MapSnapshot(
            map = map.toModel(),
            nodes = dao.getActiveNodes(mapId).map { it.toModel() },
            boundaries = dao.getActiveBoundaries(mapId).map { it.toModel() },
            summaries = dao.getActiveSummaries(mapId).map { it.toModel() },
            relationships = dao.getActiveRelationships(mapId).map { it.toModel() },
            nodeLinks = dao.getActiveNodeLinks(mapId).map { it.toModel() },
            srsCards = dao.getActiveCards(mapId).map { it.toModel() }
        )
        MapDocumentIndex(snap)
    }

    suspend fun searchNodes(mapId: String?, query: String, recallOnly: Boolean, masteryFilter: Int): List<SearchHitRow> {
        return dao.searchNodes(mapId, query.trim(), if (recallOnly) 1 else 0, masteryFilter)
    }

    suspend fun seedDemoMap() {
        seedOfflineDemoMap(dao)
    }

    suspend fun setNodeMastery(nodeId: String, mastery: Int) {
        val node = dao.getNode(nodeId) ?: return
        val now = System.currentTimeMillis()
        dao.updateNodeMastery(nodeId, mastery.coerceIn(0, 3), now)
        val existing = dao.getLearningPatch(nodeId)
        dao.upsertLearningPatch(
            LearningPatchDbEntity(
                nodeId = nodeId,
                mapId = node.mapId,
                mastery = mastery.coerceIn(0, 3),
                isRecall = existing?.isRecall,
                collapsed = existing?.collapsed,
                updatedAt = now
            )
        )
    }

    suspend fun toggleNodeRecall(nodeId: String): Int? {
        val node = dao.getNode(nodeId) ?: return null
        val next = if (node.isRecall == 1) 0 else 1
        val now = System.currentTimeMillis()
        dao.updateNodeRecall(nodeId, next, now)
        if (next == 1) {
            dao.insertCardIfAbsent(
                SrsCardDbEntity(nodeId, node.mapId, 0, 0, now, 0.0, 0.0, 0L, 0L, 0L, 0L, null)
            )
        }
        val existing = dao.getLearningPatch(nodeId)
        dao.upsertLearningPatch(
            LearningPatchDbEntity(
                nodeId = nodeId,
                mapId = node.mapId,
                mastery = existing?.mastery,
                isRecall = next,
                collapsed = existing?.collapsed,
                updatedAt = now
            )
        )
        return next
    }

    suspend fun toggleNodeCollapsed(nodeId: String): Int? {
        val node = dao.getNode(nodeId) ?: return null
        val next = if (node.collapsed == 1) 0 else 1
        val now = System.currentTimeMillis()
        dao.updateNodeCollapsed(nodeId, next, now)
        val existing = dao.getLearningPatch(nodeId)
        dao.upsertLearningPatch(
            LearningPatchDbEntity(
                nodeId = nodeId,
                mapId = node.mapId,
                mastery = existing?.mastery,
                isRecall = existing?.isRecall,
                collapsed = next,
                updatedAt = now
            )
        )
        return next
    }

    suspend fun buildSrsQueue(
        mapId: String,
        scopeNodeIds: List<String> = emptyList(),
        newLimit: Int = 30
    ): List<LocalSrsQueueItem> {
        val index = loadMapIndex(mapId) ?: return emptyList()
        val now = System.currentTimeMillis()
        val windowMs = now + 20 * 60_000L
        val allowed = if (scopeNodeIds.isEmpty()) null else index.collectSubtreeIds(scopeNodeIds)
        val dfsOrder = index.computeDfsOrder()

        val dueCards = mutableListOf<SRSCardModel>()
        val newCards = mutableListOf<SRSCardModel>()
        for (n in index.nodesById.values) {
            if (n.isRecall != 1) continue
            if (allowed != null && n.id !in allowed) continue
            val card = index.srsCardsByNodeId[n.id] ?: SRSCardModel(n.id, mapId, FsrsState.NEW.code, 0, now).also {
                dao.insertCardIfAbsent(it.toDb())
            }
            if (card.state == FsrsState.NEW.code) {
                newCards.add(card)
            } else if (card.due <= now || ((card.state == FsrsState.LEARNING.code || card.state == FsrsState.RELEARNING.code) && card.due <= windowMs)) {
                dueCards.add(card)
            }
        }
        dueCards.sortBy { it.due }
        newCards.sortWith(compareBy<SRSCardModel> { dfsOrder[it.nodeId] ?: Int.MAX_VALUE }.thenBy { it.nodeId })
        val merged = dueCards + newCards.take(newLimit)
        return merged.map { c -> LocalSrsQueueItem(c, fsrs.buildPreviews(c, now)) }
    }

    suspend fun reviewCard(nodeId: String, mapId: String, rating: FsrsRating): LocalSrsQueueItem {
        val now = System.currentTimeMillis()
        val existing = dao.getCard(nodeId)?.toModel() ?: SRSCardModel(nodeId, mapId, FsrsState.NEW.code, 0, now)
        val prevJson = json.encodeToString(SRSCardModel.serializer(), existing)
        val outcome = fsrs.repeat(existing, now).getValue(rating)
        val updated = outcome.card
        val revlog = SRSRevlogModel(
            id = UUID.randomUUID().toString(),
            nodeId = nodeId,
            mapId = mapId,
            rating = rating.code,
            state = outcome.logState,
            due = updated.due,
            stability = updated.stability,
            difficulty = updated.difficulty,
            elapsedDays = outcome.logElapsedDays,
            scheduledDays = outcome.logScheduledDays,
            prevCardJson = prevJson,
            reviewTime = now
        )
        dao.upsertCards(listOf(updated.toDb()))
        dao.upsertRevlogs(listOf(revlog.toDb(synced = 0)))
        return LocalSrsQueueItem(updated, fsrs.buildPreviews(updated, now))
    }

    suspend fun undoLastReview(nodeId: String): LocalSrsQueueItem? {
        val latest = dao.getLatestRevlog(nodeId) ?: return null
        val prevCard = try {
            json.decodeFromString<SRSCardModel>(latest.prevCardJson)
        } catch (_: Exception) {
            SRSCardModel(nodeId, latest.mapId, FsrsState.NEW.code, 0, System.currentTimeMillis())
        }
        dao.upsertCards(listOf(prevCard.toDb()))
        dao.deleteRevlogById(latest.id)
        dao.upsertTombstones(
            listOf(RevlogTombstoneDbEntity(latest.id, nodeId, latest.mapId, System.currentTimeMillis()))
        )
        return LocalSrsQueueItem(prevCard, fsrs.buildPreviews(prevCard, System.currentTimeMillis()))
    }

    suspend fun discoverServers(): List<DiscoveredServer> = syncClient.discoverServers()

    suspend fun probeUsbServer(port: Int = DEFAULT_SYNC_PORT): DiscoveredServer? {
        val url = "http://127.0.0.1:$port"
        return runCatching {
            val ann = syncClient.pingFast(url)
            DiscoveredServer("127.0.0.1", port, ann.serverId, "${ann.name} (USB)")
        }.getOrNull()
    }

    suspend fun pairWithPc(rawBaseUrl: String, pairCode: String): SyncPeerConfig {
        val baseUrl = normalizeUrl(rawBaseUrl)
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android 手机" }
        val resp = syncClient.pair(baseUrl, pairCode, deviceName)
        val cfg = SyncPeerConfig(
            serverId = resp.serverId,
            baseUrl = baseUrl,
            deviceId = resp.deviceId,
            deviceToken = resp.deviceToken,
            lastSyncAt = 0L
        )
        prefs.savePeer(cfg)
        return cfg
    }

    suspend fun syncWithPc(): SyncSummary {
        val peer = prefs.peer.value
        if (!peer.isPaired) error("请先配对 PC 端 MindMap Local")

        var activeBaseUrl: String? = null
        var transport = "Wi-Fi 局域网"

        // 1. Prefer active USB ADB reverse tunnel if connected
        val usb = probeUsbServer()
        if (usb != null && (peer.serverId.isBlank() || usb.serverId == peer.serverId)) {
            activeBaseUrl = usb.baseUrl
            transport = "USB 数据线"
        }

        // 2. Fallback to saved Wi-Fi URL or UDP LAN auto-discovery
        if (activeBaseUrl == null) {
            activeBaseUrl = try {
                if (peer.baseUrl != USB_SYNC_URL) {
                    syncClient.pingFast(peer.baseUrl)
                    peer.baseUrl
                } else null
            } catch (_: Exception) {
                null
            }
            if (activeBaseUrl == null) {
                val found = syncClient.discoverServers()
                val match = found.firstOrNull { it.serverId == peer.serverId } ?: found.firstOrNull()
                    ?: error("未检测到 USB 通道且无法连接 Wi-Fi PC，请检查数据线或同一 Wi-Fi")
                activeBaseUrl = match.baseUrl
            }
        }

        val reqDto = buildLocalExchangeRequest()
        val resp = syncClient.exchange(activeBaseUrl, peer.deviceToken, reqDto)
        val summary = applyExchangeResponse(resp, transport)
        val urlToKeep = if (transport == "USB 数据线" && peer.baseUrl.isNotBlank() && peer.baseUrl != USB_SYNC_URL) {
            peer.baseUrl
        } else {
            activeBaseUrl
        }
        prefs.updateLastSync(urlToKeep, System.currentTimeMillis())
        return summary
    }

    suspend fun exportOfflineOutboxJson(): String {
        val req = buildLocalExchangeRequest()
        return json.encodeToString(ExchangeRequestDto.serializer(), req)
    }

    suspend fun importOfflineSyncBundle(rawJson: String): SyncSummary {
        val resp = json.decodeFromString<ExchangeResponseDto>(rawJson)
        return applyExchangeResponse(resp, "离线同步包")
    }

    private suspend fun buildLocalExchangeRequest(): ExchangeRequestDto {
        val localMaps = dao.getAllMaps()
        val knownVersions = localMaps.associate { it.id to it.syncVersion }
        val patches = dao.getPendingLearningPatches().map {
            LearningPatchDto(it.nodeId, it.mapId, it.mastery, it.isRecall, it.collapsed, it.updatedAt)
        }
        val unsyncedLogs = dao.getUnsyncedRevlogs().map { it.toModel() }
        val tombstones = dao.getRevlogTombstones().map {
            RevlogTombstoneDto(it.revlogId, it.nodeId, it.mapId, it.deletedAt)
        }
        return ExchangeRequestDto(
            clientTime = System.currentTimeMillis(),
            knownMapVersions = knownVersions,
            learningPatches = patches,
            newRevlogs = unsyncedLogs,
            revlogTombstones = tombstones
        )
    }

    private suspend fun applyExchangeResponse(resp: ExchangeResponseDto, transport: String): SyncSummary {
        val localMaps = dao.getAllMaps()
        val activeSet = resp.activeMapIds.toSet()
        for (mp in localMaps) {
            if (mp.id !in activeSet) dao.deleteMapCascade(mp.id)
        }
        for (bundle in resp.updatedMaps) {
            val snap = bundle.snapshot
            dao.replaceMapData(
                map = snap.map.toDb(bundle.syncVersion),
                nodes = snap.nodes.map { it.toDb() },
                boundaries = snap.boundaries.map { it.toDb() },
                summaries = snap.summaries.map { it.toDb() },
                relationships = snap.relationships.map { it.toDb() },
                nodeLinks = snap.nodeLinks.map { it.toDb() },
                cards = snap.srsCards.map { it.toDb() },
                revlogs = bundle.srsRevlogs.map { it.toDb(synced = 1) },
                tombstones = bundle.revlogTombstones.map {
                    RevlogTombstoneDbEntity(it.revlogId, it.nodeId, it.mapId, it.deletedAt)
                }
            )
        }
        dao.clearLearningPatches()
        dao.markAllRevlogsSynced()
        return SyncSummary(
            updatedMapCount = resp.updatedMaps.size,
            appliedPatches = resp.appliedPatches,
            appliedRevlogs = resp.appliedRevlogs,
            totalMaps = resp.activeMapIds.size,
            transport = transport
        )
    }

    private fun normalizeUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "http://$trimmed"
    }

    companion object {
        const val DEFAULT_SYNC_PORT = 18428
        const val USB_SYNC_URL = "http://127.0.0.1:$DEFAULT_SYNC_PORT"
    }
}
