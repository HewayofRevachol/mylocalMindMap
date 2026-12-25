package com.mindmaplocal.android.ui.cram

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.cram.CramEngine
import com.mindmaplocal.android.core.cram.CramMaskStyle
import com.mindmaplocal.android.core.cram.CramSessionState
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.richtext.RichTextParser
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.ui.components.ReadMaskMode
import com.mindmaplocal.android.ui.components.RichNodeText
import com.mindmaplocal.android.ui.theme.AppColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CramScreen(
    repository: MindMapRepository,
    mapId: String,
    scopeNodeId: String?,
    onBack: () -> Unit,
    onLocateInCanvas: (mapId: String, nodeId: String) -> Unit
) {
    var index by remember { mutableStateOf<MapDocumentIndex?>(null) }
    var cram by remember { mutableStateOf(CramSessionState()) }
    var loading by remember { mutableStateOf(true) }

    LaunchedEffect(mapId, scopeNodeId) {
        loading = true
        val idx = repository.loadMapIndex(mapId)
        index = idx
        if (idx != null) {
            val scopeIds = if (scopeNodeId.isNullOrBlank()) emptyList() else listOf(scopeNodeId)
            val label = if (scopeIds.isEmpty()) "全图"
            else "分支：" + RichTextParser.toSingleLinePreview(idx.nodesById[scopeIds.first()]?.contentJson.orEmpty(), 12)
            val groups = CramEngine.buildGroups(idx, scopeIds)
            cram = if (groups.isEmpty()) CramSessionState(active = false, scopeLabel = label)
            else CramEngine.startSession(groups, label)
        }
        loading = false
    }

    val curGroup = cram.currentGroup
    val progress = cram.progressSummary()

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("⚡ 短期速背 · ${cram.scopeLabel}", maxLines = 1) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
                    }
                },
                actions = {
                    if (curGroup != null) {
                        IconButton(onClick = { onLocateInCanvas(mapId, curGroup.parentId) }) {
                            Icon(Icons.Outlined.AccountTree, contentDescription = "导图定位")
                        }
                    }
                    IconButton(enabled = cram.undoStack.isNotEmpty(), onClick = { cram = CramEngine.undo(cram) }) {
                        Icon(Icons.AutoMirrored.Outlined.Undo, contentDescription = "撤回")
                    }
                }
            )
        }
    ) { padding ->
        if (loading) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            return@Scaffold
        }
        if (index == null || !cram.active) {
            Column(
                modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text("当前范围暂无回忆节点（可在大纲长按节点开启回忆标记）", style = MaterialTheme.typography.titleSmall)
                Spacer(Modifier.height(16.dp))
                Button(onClick = onBack) { Text("返回") }
            }
            return@Scaffold
        }
        if (curGroup == null) {
            val sec = ((System.currentTimeMillis() - cram.startedAtMs) / 1000L).coerceAtLeast(1L)
            val weakCount = cram.mastered.count { it.lapses > 0 }
            Column(
                modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text("🎉 全部知识点达标通关！", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Text("${progress.totalItems} 条 / ${cram.mastered.size} 组 · 用时 ${sec / 60}分${sec % 60}秒")
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (weakCount > 0) {
                        OutlinedButton(onClick = { cram = CramEngine.restartWeakGroups(cram) }) {
                            Text("重刷易错组 ($weakCount)")
                        }
                    }
                    Button(onClick = onBack) { Text("完成返回") }
                }
            }
            return@Scaffold
        }

        val docIdx = index!!
        val stemNode = docIdx.nodesById[curGroup.parentId]
        val ancestors = remember(docIdx, curGroup.parentId) {
            docIdx.getAncestorChainRootToParent(curGroup.parentId).map { RichTextParser.toSingleLinePreview(it.contentJson, 16) }
        }
        val activeIds = cram.getActiveTestItemIds(curGroup)
        val allRevealed = cram.isCurrentGroupFullyRevealed()
        val wrongCount = activeIds.count { it in cram.markedWrongIds }
        val okCount = activeIds.size - wrongCount
        val readMaskMode = if (cram.maskStyle == CramMaskStyle.CLOZE_BOLD) ReadMaskMode.CLOZE_BOLD else ReadMaskMode.FULL

        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("达标 ${progress.masteredItems}/${progress.totalItems}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                if (progress.weakItems > 0) {
                    Text("🔥 加强 ${progress.weakItems}", color = AppColors.CramOrange, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.weight(1f))
                FilterChip(
                    selected = cram.maskStyle == CramMaskStyle.CLOZE_BOLD,
                    onClick = {
                        cram = cram.copy(maskStyle = if (cram.maskStyle == CramMaskStyle.FULL) CramMaskStyle.CLOZE_BOLD else CramMaskStyle.FULL)
                    },
                    label = { Text(if (cram.maskStyle == CramMaskStyle.FULL) "整条遮罩" else "加粗挖空") }
                )
                FilterChip(
                    selected = false,
                    onClick = {
                        val next = when (cram.targetStreak) { 2 -> 3; 3 -> 1; else -> 2 }
                        cram = cram.copy(targetStreak = next)
                    },
                    label = { Text("连对${cram.targetStreak}次") }
                )
            }

            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f)),
                border = BorderStroke(1.5.dp, AppColors.MasteryAmber),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp)
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (ancestors.isNotEmpty()) {
                        Text(ancestors.joinToString(" › "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (stemNode != null) {
                        RichNodeText(contentJson = stemNode.contentJson, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold))
                    }
                }
            }

            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                itemsIndexed(curGroup.itemNodeIds, key = { _, id -> id }) { idx, itemId ->
                    val node = docIdx.nodesById[itemId] ?: return@itemsIndexed
                    val mastered = cram.isItemMastered(itemId)
                    val revealed = mastered || itemId in cram.revealedItemIds
                    val markedWrong = !mastered && itemId in cram.markedWrongIds
                    val stat = cram.itemStats[itemId]
                    val weak = !mastered && (stat?.missed ?: 0) > 0
                    val borderColor = when {
                        markedWrong -> AppColors.MasteryRed
                        mastered -> AppColors.MasteryGreen
                        weak -> AppColors.CramOrange
                        revealed -> AppColors.MasteryGreen.copy(alpha = 0.7f)
                        else -> AppColors.RecallPurple.copy(alpha = 0.6f)
                    }
                    Card(
                        onClick = { if (!mastered) cram = CramEngine.toggleItemWrong(cram, itemId) },
                        border = BorderStroke(1.5.dp, borderColor),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            val badge = when {
                                mastered -> "✓ 已达标"
                                markedWrong -> "✗ 没记住 · 下轮加强（轻点取消）"
                                revealed -> "${stat?.streak ?: 0}/${cram.targetStreak} · 轻点标错"
                                weak -> "#${idx + 1} 🔥 易错加强"
                                else -> "#${idx + 1} · 轻点揭晓"
                            }
                            Text(badge, style = MaterialTheme.typography.labelSmall, color = borderColor, fontWeight = FontWeight.Bold)
                            RichNodeText(
                                contentJson = node.contentJson,
                                style = MaterialTheme.typography.bodyLarge,
                                masked = !revealed,
                                maskMode = readMaskMode,
                                hintActive = cram.hintActive,
                                maskLabel = "#${idx + 1} 轻点或按底部按钮揭晓"
                            )
                        }
                    }
                }
            }

            Surface(tonalElevation = 4.dp, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.navigationBarsPadding().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!allRevealed) {
                        Button(onClick = { cram = CramEngine.revealNext(cram) }, modifier = Modifier.fillMaxWidth().height(50.dp)) {
                            val revCnt = activeIds.count { it in cram.revealedItemIds }
                            Text("逐条揭开 ($revCnt/${activeIds.size})", style = MaterialTheme.typography.titleSmall)
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { cram = CramEngine.revealAll(cram) }, modifier = Modifier.weight(1f)) { Text("全部揭开") }
                            OutlinedButton(onClick = { cram = cram.copy(hintActive = !cram.hintActive) }, modifier = Modifier.weight(1f)) {
                                Text(if (cram.hintActive) "关提示" else "提示")
                            }
                            OutlinedButton(
                                enabled = cram.lastRevealedItemId != null,
                                onClick = { cram = CramEngine.toggleItemWrong(cram, cram.lastRevealedItemId) },
                                modifier = Modifier.weight(1f)
                            ) { Text("标错上条") }
                        }
                    } else {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { cram = CramEngine.rateCurrentGroup(cram, 1) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDC2626), contentColor = Color.White),
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) { Text("没背出") }
                            Button(
                                onClick = { cram = CramEngine.rateCurrentGroup(cram, 2) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706), contentColor = Color.White),
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) { Text("模糊") }
                            Button(
                                onClick = { cram = CramEngine.rateCurrentGroup(cram, 3) },
                                colors = ButtonDefaults.buttonColors(containerColor = if (wrongCount > 0) Color(0xFF2563EB) else Color(0xFF16A34A), contentColor = Color.White),
                                modifier = Modifier.weight(1.4f).height(52.dp)
                            ) { Text(if (wrongCount > 0) "结算(错$wrongCount/对$okCount)" else "全部记住") }
                        }
                    }
                }
            }
        }
    }
}
