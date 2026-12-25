package com.mindmaplocal.android.data.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.TimeUnit

class LanSyncClient {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    }
    private val mediaJson = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    suspend fun discoverServers(timeoutMs: Int = 1400): List<DiscoveredServer> = withContext(Dispatchers.IO) {
        val found = LinkedHashMap<String, DiscoveredServer>()
        val probe = "MINDMAP_SYNC_DISCOVER_V1".toByteArray(Charsets.UTF_8)
        val targets = LinkedHashSet<InetAddress>()
        targets.add(InetAddress.getByName("255.255.255.255"))
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces != null && ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                for (ia in nif.interfaceAddresses) {
                    ia.broadcast?.let { targets.add(it) }
                }
            }
        } catch (_: Exception) {
            // fallback to global broadcast
        }

        DatagramSocket().use { sock ->
            sock.broadcast = true
            sock.soTimeout = 350
            for (addr in targets) {
                try {
                    sock.send(DatagramPacket(probe, probe.size, InetSocketAddress(addr, 18429)))
                } catch (_: Exception) {
                    // ignore individual interface failures
                }
            }
            val deadline = System.currentTimeMillis() + timeoutMs
            val buf = ByteArray(512)
            while (System.currentTimeMillis() < deadline) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val text = String(pkt.data, 0, pkt.length, Charsets.UTF_8).trim()
                    val ann = json.decodeFromString<DiscoveryAnnouncementDto>(text)
                    val ip = pkt.address.hostAddress ?: continue
                    found[ann.serverId] = DiscoveredServer(ip, ann.port, ann.serverId, ann.name)
                } catch (_: Exception) {
                    // socket timeout slice
                }
            }
        }
        found.values.toList()
    }

    suspend fun ping(baseUrl: String): DiscoveryAnnouncementDto = withContext(Dispatchers.IO) {
        val url = baseUrl.trimEnd('/') + "/api/sync/ping"
        val req = Request.Builder().url(url).get().build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("连接失败 (HTTP ${res.code})")
            json.decodeFromString<DiscoveryAnnouncementDto>(body)
        }
    }

    suspend fun pingFast(baseUrl: String): DiscoveryAnnouncementDto = withContext(Dispatchers.IO) {
        val fastClient = http.newBuilder()
            .connectTimeout(1200, TimeUnit.MILLISECONDS)
            .readTimeout(1500, TimeUnit.MILLISECONDS)
            .build()
        val url = baseUrl.trimEnd('/') + "/api/sync/ping"
        val req = Request.Builder().url(url).get().build()
        fastClient.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) error("HTTP ${res.code}")
            json.decodeFromString<DiscoveryAnnouncementDto>(body)
        }
    }

    suspend fun pair(baseUrl: String, pairCode: String, deviceName: String): PairResponseDto = withContext(Dispatchers.IO) {
        val url = baseUrl.trimEnd('/') + "/api/sync/pair"
        val payload = json.encodeToString(PairRequestDto.serializer(), PairRequestDto(pairCode.trim(), deviceName))
        val req = Request.Builder().url(url).post(payload.toRequestBody(mediaJson)).build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (res.code == 403) error("配对码无效或已过期，请在 PC 端刷新配对码")
            if (!res.isSuccessful) error("配对失败 (HTTP ${res.code}): $body")
            json.decodeFromString<PairResponseDto>(body)
        }
    }

    suspend fun exchange(baseUrl: String, token: String, reqDto: ExchangeRequestDto): ExchangeResponseDto = withContext(Dispatchers.IO) {
        val url = baseUrl.trimEnd('/') + "/api/sync/exchange"
        val payload = json.encodeToString(ExchangeRequestDto.serializer(), reqDto)
        val req = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $token")
            .post(payload.toRequestBody(mediaJson))
            .build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (res.code == 401) error("设备授权已失效，请在手机同步页重新配对")
            if (!res.isSuccessful) error("同步失败 (HTTP ${res.code}): $body")
            json.decodeFromString<ExchangeResponseDto>(body)
        }
    }
}
