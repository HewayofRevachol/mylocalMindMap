package com.mindmaplocal.android.data.local

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class SyncPeerConfig(
    val serverId: String = "",
    val baseUrl: String = "",
    val deviceId: String = "",
    val deviceToken: String = "",
    val lastSyncAt: Long = 0L
) {
    val isPaired: Boolean get() = baseUrl.isNotBlank() && deviceToken.isNotBlank()
}

enum class ThemeMode { SYSTEM, LIGHT, DARK }

class SyncPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("mindmap_local_prefs", Context.MODE_PRIVATE)

    private val _peer = MutableStateFlow(readPeer())
    val peer: StateFlow<SyncPeerConfig> = _peer.asStateFlow()

    private val _themeMode = MutableStateFlow(readTheme())
    val themeMode: StateFlow<ThemeMode> = _themeMode.asStateFlow()

    private val _reminderEnabled = MutableStateFlow(prefs.getBoolean("reminder_enabled", false))
    val reminderEnabled: StateFlow<Boolean> = _reminderEnabled.asStateFlow()

    private fun readPeer(): SyncPeerConfig = SyncPeerConfig(
        serverId = prefs.getString("server_id", "").orEmpty(),
        baseUrl = prefs.getString("base_url", "").orEmpty(),
        deviceId = prefs.getString("device_id", "").orEmpty(),
        deviceToken = prefs.getString("device_token", "").orEmpty(),
        lastSyncAt = prefs.getLong("last_sync_at", 0L)
    )

    private fun readTheme(): ThemeMode {
        val raw = prefs.getString("theme_mode", ThemeMode.SYSTEM.name)
        return ThemeMode.entries.firstOrNull { it.name == raw } ?: ThemeMode.SYSTEM
    }

    fun savePeer(cfg: SyncPeerConfig) {
        prefs.edit()
            .putString("server_id", cfg.serverId)
            .putString("base_url", cfg.baseUrl)
            .putString("device_id", cfg.deviceId)
            .putString("device_token", cfg.deviceToken)
            .putLong("last_sync_at", cfg.lastSyncAt)
            .apply()
        _peer.value = cfg
    }

    fun updateLastSync(baseUrl: String, ts: Long) {
        savePeer(_peer.value.copy(baseUrl = baseUrl, lastSyncAt = ts))
    }

    fun clearPeer() {
        savePeer(SyncPeerConfig())
    }

    fun setThemeMode(mode: ThemeMode) {
        prefs.edit().putString("theme_mode", mode.name).apply()
        _themeMode.value = mode
    }

    fun setReminderEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("reminder_enabled", enabled).apply()
        _reminderEnabled.value = enabled
    }
}
