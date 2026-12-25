package com.mindmaplocal.android.ui.sync

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.data.sync.DiscoveredServer
import com.mindmaplocal.android.ui.theme.AppColors
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SyncBottomSheet(
    repository: MindMapRepository,
    onDismiss: () -> Unit,
    onSynced: (String) -> Unit
) {
    val context = LocalContext.current
    val peer by repository.prefs.peer.collectAsState()
    val scope = rememberCoroutineScope()
    var address by remember(peer.baseUrl) { mutableStateOf(peer.baseUrl.ifBlank { MindMapRepository.USB_SYNC_URL }) }
    var pairCode by remember { mutableStateOf("") }
    var discovered by remember { mutableStateOf<List<DiscoveredServer>>(emptyList()) }
    var usbServer by remember { mutableStateOf<DiscoveredServer?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var repairing by remember { mutableStateOf(!peer.isPaired) }

    LaunchedEffect(Unit) {
        val u = repository.probeUsbServer()
        usbServer = u
        if (u != null && !peer.isPaired) address = u.baseUrl
    }

    val importFileLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true; message = null
        scope.launch {
            runCatching {
                val raw = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                    ?: error("无法读取所选文件")
                repository.importOfflineSyncBundle(raw)
            }.onSuccess { res ->
                onSynced("已导入同步包：更新 ${res.updatedMapCount} 张导图（共 ${res.totalMaps} 张）")
                onDismiss()
            }.onFailure { message = "导入失败：${it.message}" }
            busy = false
        }
    }

    val exportFileLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true; message = null
        scope.launch {
            runCatching {
                val payload = repository.exportOfflineOutboxJson()
                context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
                    ?: error("无法写入目标文件")
            }.onSuccess {
                onSynced("已导出手机复习进度，可通过 USB 拷贝至 PC 导入合并")
                onDismiss()
            }.onFailure { message = "导出失败：${it.message}" }
            busy = false
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("双向同步（USB 数据线 / 局域网 Wi-Fi）", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)

            if (usbServer != null) {
                Text(
                    "🟢 已检测到 USB 数据线同步通道（${usbServer!!.baseUrl}）",
                    style = MaterialTheme.typography.labelLarge,
                    color = AppColors.MasteryGreen,
                    fontWeight = FontWeight.SemiBold
                )
            }

            if (peer.isPaired && !repairing) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("已绑定 PC：${peer.baseUrl}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        val timeText = if (peer.lastSyncAt > 0L) {
                            SimpleDateFormat("MM/dd HH:mm", Locale.getDefault()).format(Date(peer.lastSyncAt))
                        } else "尚未同步"
                        Text("上次同步：$timeText · 自动优先走 USB 通道", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Button(
                    onClick = {
                        busy = true; message = null
                        scope.launch {
                            runCatching { repository.syncWithPc() }
                                .onSuccess { res ->
                                    onSynced("[${res.transport}] 同步完成：更新 ${res.updatedMapCount} 张导图，回传 ${res.appliedPatches} 标记 / ${res.appliedRevlogs} 复习")
                                    onDismiss()
                                }
                                .onFailure { message = it.message ?: "同步失败" }
                            busy = false
                        }
                    },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    if (busy) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.height(18.dp).width(18.dp))
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (busy) "正在同步…" else "立即双向同步（优先 USB / Wi-Fi）")
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { repairing = true }) { Text("重新配对 / 更换 PC") }
                    TextButton(onClick = { repository.prefs.clearPeer(); repairing = true }) { Text("解绑设备") }
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            busy = true; message = null
                            scope.launch {
                                val u = repository.probeUsbServer()
                                usbServer = u
                                if (u != null) {
                                    address = u.baseUrl
                                    message = "已连接 USB 隧道，请输入 PC 弹窗上的 6 位配对码"
                                } else {
                                    message = "未检测到 USB 隧道：请先在 PC 同步弹窗点击「一键建立 USB 通道」"
                                }
                                busy = false
                            }
                        },
                        enabled = !busy,
                        modifier = Modifier.weight(1f)
                    ) { Text("🔌 检测 USB 直连") }
                    OutlinedButton(
                        onClick = {
                            busy = true; message = null
                            scope.launch {
                                val list = repository.discoverServers()
                                discovered = list
                                if (list.isNotEmpty()) {
                                    address = list.first().baseUrl
                                    message = "已发现 ${list.size} 台局域网 PC，请输入 6 位配对码"
                                } else {
                                    message = "未自动发现 Wi-Fi PC，可改用 USB 直连或手动填地址"
                                }
                                busy = false
                            }
                        },
                        enabled = !busy,
                        modifier = Modifier.weight(1f)
                    ) { Text("🔍 发现 Wi-Fi PC") }
                }

                discovered.forEach { srv ->
                    OutlinedButton(onClick = { address = srv.baseUrl }, modifier = Modifier.fillMaxWidth()) {
                        Text("${srv.name} (${srv.baseUrl})")
                    }
                }
                OutlinedTextField(
                    value = address,
                    onValueChange = { address = it },
                    label = { Text("同步地址（USB 默认 http://127.0.0.1:18428）") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = pairCode,
                    onValueChange = { pairCode = it.filter { ch -> ch.isDigit() }.take(6) },
                    label = { Text("PC 端 6 位配对码") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = {
                        busy = true; message = null
                        scope.launch {
                            runCatching {
                                repository.pairWithPc(address, pairCode)
                                repository.syncWithPc()
                            }.onSuccess { res ->
                                onSynced("[${res.transport}] 配对并同步成功：共 ${res.totalMaps} 张导图")
                                onDismiss()
                            }.onFailure { message = it.message ?: "配对失败" }
                            busy = false
                        }
                    },
                    enabled = !busy && address.isNotBlank() && pairCode.length == 6,
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) { Text(if (busy) "正在配对并同步…" else "配对并首次同步") }
            }

            HorizontalDivider()
            Text("📁 USB 离线同步包（免开 USB 调试）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { importFileLauncher.launch(arrayOf("application/json", "*/*")) },
                    enabled = !busy,
                    modifier = Modifier.weight(1f)
                ) { Text("导入同步包") }
                OutlinedButton(
                    onClick = { exportFileLauncher.launch("mindmap-mobile-changes.json") },
                    enabled = !busy,
                    modifier = Modifier.weight(1f)
                ) { Text("导出复习进度") }
            }
            if (message != null) {
                Text(message!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}
