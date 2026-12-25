package com.mindmaplocal.android.data.sync

import com.mindmaplocal.android.core.model.MapSnapshot
import com.mindmaplocal.android.core.model.SRSRevlogModel
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class DiscoveryAnnouncementDto(
    @SerialName("server_id") val serverId: String,
    val port: Int,
    val name: String = "MindMap Local PC",
    val protocol: Int = 1
)

data class DiscoveredServer(
    val ip: String,
    val port: Int,
    val serverId: String,
    val name: String
) {
    val baseUrl: String get() = "http://$ip:$port"
}

@Serializable
data class PairRequestDto(
    @SerialName("pair_code") val pairCode: String,
    @SerialName("device_name") val deviceName: String
)

@Serializable
data class PairResponseDto(
    @SerialName("server_id") val serverId: String,
    @SerialName("device_id") val deviceId: String,
    @SerialName("device_token") val deviceToken: String
)

@Serializable
data class LearningPatchDto(
    @SerialName("node_id") val nodeId: String,
    @SerialName("map_id") val mapId: String,
    val mastery: Int? = null,
    @SerialName("is_recall") val isRecall: Int? = null,
    val collapsed: Int? = null,
    @SerialName("updated_at") val updatedAt: Long
)

@Serializable
data class RevlogTombstoneDto(
    @SerialName("revlog_id") val revlogId: String,
    @SerialName("node_id") val nodeId: String,
    @SerialName("map_id") val mapId: String,
    @SerialName("deleted_at") val deletedAt: Long
)

@Serializable
data class ExchangeRequestDto(
    @SerialName("client_time") val clientTime: Long,
    @SerialName("known_map_versions") val knownMapVersions: Map<String, String>,
    @SerialName("learning_patches") val learningPatches: List<LearningPatchDto>,
    @SerialName("new_revlogs") val newRevlogs: List<SRSRevlogModel>,
    @SerialName("revlog_tombstones") val revlogTombstones: List<RevlogTombstoneDto>
)

@Serializable
data class MapSyncBundleDto(
    @SerialName("sync_version") val syncVersion: String,
    val snapshot: MapSnapshot,
    @SerialName("srs_revlogs") val srsRevlogs: List<SRSRevlogModel> = emptyList(),
    @SerialName("revlog_tombstones") val revlogTombstones: List<RevlogTombstoneDto> = emptyList()
)

@Serializable
data class ExchangeResponseDto(
    @SerialName("server_id") val serverId: String,
    @SerialName("server_time") val serverTime: Long,
    @SerialName("active_map_ids") val activeMapIds: List<String> = emptyList(),
    @SerialName("updated_maps") val updatedMaps: List<MapSyncBundleDto> = emptyList(),
    @SerialName("applied_patches") val appliedPatches: Int = 0,
    @SerialName("applied_revlogs") val appliedRevlogs: Int = 0,
    @SerialName("replayed_cards") val replayedCards: Int = 0
)
