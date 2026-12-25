package com.mindmaplocal.android.ui.home

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.data.local.MapLibraryRow
import com.mindmaplocal.android.data.local.ThemeMode
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.data.sync.DailyReviewReminderWorker
import com.mindmaplocal.android.ui.sync.SyncBottomSheet
import com.mindmaplocal.android.ui.theme.AppColors
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    repository: MindMapRepository,
    onOpenReader: (String) -> Unit,
    onOpenReview: (String) -> Unit,
    onOpenCram: (String) -> Unit,
    onOpenSearch: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val maps by remember { repository.observeLibrary() }.collectAsState(initial = emptyList())
    val peer by repository.prefs.peer.collectAsState()
    val themeMode by repository.prefs.themeMode.collectAsState()
    val reminderEnabled by repository.prefs.reminderEnabled.collectAsState()
    var showSyncSheet by remember { mutableStateOf(false) }

    val notifPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            repository.prefs.setReminderEnabled(true)
            DailyReviewReminderWorker.setEnabled(context, true)
            scope.launch { snackbar.showSnackbar("已开启每日到期复习本地提醒") }
        }
    }

    val totalDue = maps.sumOf { it.dueCount }
    val totalNew = maps.sumOf { it.newCount }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text("MindMap Local", fontWeight = FontWeight.Bold) },
                actions = {
                    IconButton(onClick = onOpenSearch) {
                        Icon(Icons.Outlined.Search, contentDescription = "全局搜索")
                    }
                    IconButton(onClick = {
                        if (reminderEnabled) {
                            repository.prefs.setReminderEnabled(false)
                            DailyReviewReminderWorker.setEnabled(context, false)
                            scope.launch { snackbar.showSnackbar("已关闭每日复习提醒") }
                        } else if (Build.VERSION.SDK_INT >= 33) {
                            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        } else {
                            repository.prefs.setReminderEnabled(true)
                            DailyReviewReminderWorker.setEnabled(context, true)
                            scope.launch { snackbar.showSnackbar("已开启每日到期复习本地提醒") }
                        }
                    }) {
                        Icon(
                            if (reminderEnabled) Icons.Outlined.NotificationsActive else Icons.Outlined.NotificationsNone,
                            contentDescription = "复习提醒"
                        )
                    }
                    IconButton(onClick = {
                        val next = when (themeMode) {
                            ThemeMode.SYSTEM -> ThemeMode.DARK
                            ThemeMode.DARK -> ThemeMode.LIGHT
                            ThemeMode.LIGHT -> ThemeMode.SYSTEM
                        }
                        repository.prefs.setThemeMode(next)
                    }) {
                        Icon(
                            if (themeMode == ThemeMode.DARK) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                            contentDescription = "切换主题"
                        )
                    }
                    IconButton(onClick = { showSyncSheet = true }) {
                        Icon(Icons.Outlined.Sync, contentDescription = "局域网同步")
                    }
                }
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("今日记忆总览", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onPrimaryContainer)
                        Text(
                            text = "待复习 $totalDue 张 · 新卡 $totalNew 张",
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { showSyncSheet = true }) {
                                Text(if (peer.isPaired) "同步 (USB/Wi-Fi)" else "配对 PC 同步")
                            }
                            if (maps.isNotEmpty() && (totalDue + totalNew > 0)) {
                                val firstDueMap = maps.firstOrNull { it.dueCount + it.newCount > 0 } ?: maps.first()
                                FilledTonalButton(onClick = { onOpenReview(firstDueMap.id) }) {
                                    Text("开始 FSRS")
                                }
                            }
                        }
                    }
                }
            }

            if (maps.isEmpty()) {
                item {
                    Card(modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("还没有离线导图", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text(
                                "在 PC 端 MindMap Local 点击顶栏「📱 手机同步 → 开启同步」，然后点击上方按钮即可通过局域网 Wi-Fi 一键拉取全部导图与 FSRS 记录。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        repository.seedDemoMap()
                                        snackbar.showSnackbar("已加载离线演示导图，可立即体验大纲/速背/FSRS/画布")
                                    }
                                }
                            ) { Text("加载离线演示导图先体验") }
                        }
                    }
                }
            } else {
                items(maps, key = { it.id }) { row ->
                    MapLibraryCard(
                        row = row,
                        onRead = { onOpenReader(row.id) },
                        onCram = { onOpenCram(row.id) },
                        onReview = { onOpenReview(row.id) }
                    )
                }
            }
        }
    }

    if (showSyncSheet) {
        SyncBottomSheet(
            repository = repository,
            onDismiss = { showSyncSheet = false },
            onSynced = { msg -> scope.launch { snackbar.showSnackbar(msg) } }
        )
    }
}

@Composable
private fun MapLibraryCard(
    row: MapLibraryRow,
    onRead: () -> Unit,
    onCram: () -> Unit,
    onReview: () -> Unit
) {
    Card(
        onClick = onRead,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(row.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                if (row.dueCount > 0) {
                    Surface(color = AppColors.RecallPurple, shape = MaterialTheme.shapes.small) {
                        Text(
                            "到期 ${row.dueCount}",
                            color = MaterialTheme.colorScheme.onPrimary,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                }
            }
            Text(
                "${row.nodeCount} 节点 · ${row.recallCount} 回忆点 · 新卡 ${row.newCount}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip(onClick = onRead, label = { Text("📖 阅读") })
                AssistChip(onClick = onCram, label = { Text("⚡ 速背") })
                AssistChip(onClick = onReview, label = { Text("▶ FSRS") })
            }
        }
    }
}
