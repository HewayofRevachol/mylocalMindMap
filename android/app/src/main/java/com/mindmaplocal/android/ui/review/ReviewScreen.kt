package com.mindmaplocal.android.ui.review

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.fsrs.FsrsRating
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.richtext.RichTextParser
import com.mindmaplocal.android.data.repository.LocalSrsQueueItem
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.ui.components.ReadMaskMode
import com.mindmaplocal.android.ui.components.RichNodeText
import com.mindmaplocal.android.ui.theme.AppColors
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReviewScreen(
    repository: MindMapRepository,
    mapId: String,
    scopeNodeId: String?,
    onBack: () -> Unit,
    onLocateInCanvas: (mapId: String, nodeId: String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var index by remember { mutableStateOf<MapDocumentIndex?>(null) }
    var queue by remember { mutableStateOf<List<LocalSrsQueueItem>>(emptyList()) }
    var currentIdx by remember { mutableIntStateOf(0) }
    var completedCount by remember { mutableIntStateOf(0) }
    var revealed by remember { mutableStateOf(false) }
    var hintActive by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var history by remember { mutableStateOf<List<String>>(emptyList()) }

    LaunchedEffect(mapId, scopeNodeId) {
        loading = true
        val idx = repository.loadMapIndex(mapId)
        index = idx
        val scopeIds = if (scopeNodeId.isNullOrBlank()) emptyList() else listOf(scopeNodeId)
        queue = repository.buildSrsQueue(mapId, scopeIds)
        currentIdx = 0
        completedCount = 0
        revealed = false
        hintActive = false
        loading = false
    }

    val currentItem = queue.getOrNull(currentIdx)
    val currentNode = currentItem?.let { index?.nodesById?.get(it.card.nodeId) }
    val remaining = (queue.size - currentIdx).coerceAtLeast(0)
    val scopeLabel = remember(index, scopeNodeId) {
        if (scopeNodeId.isNullOrBlank()) "全图"
        else index?.nodesById?.get(scopeNodeId)?.let { "分支：" + RichTextParser.toSingleLinePreview(it.contentJson, 12) } ?: "分支"
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("FSRS 复习 · $scopeLabel", maxLines = 1) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
                    }
                },
                actions = {
                    if (currentNode != null) {
                        IconButton(onClick = { onLocateInCanvas(mapId, currentNode.id) }) {
                            Icon(Icons.Outlined.AccountTree, contentDescription = "导图定位")
                        }
                    }
                    IconButton(
                        enabled = history.isNotEmpty(),
                        onClick = {
                            val lastId = history.lastOrNull() ?: return@IconButton
                            scope.launch {
                                val undone = repository.undoLastReview(lastId) ?: return@launch
                                history = history.dropLast(1)
                                val nextQueue = queue.toMutableList()
                                if (nextQueue.isNotEmpty() && nextQueue.last().card.nodeId == lastId && nextQueue.lastIndex >= currentIdx) {
                                    nextQueue.removeAt(nextQueue.lastIndex)
                                }
                                currentIdx = (currentIdx - 1).coerceAtLeast(0)
                                completedCount = (completedCount - 1).coerceAtLeast(0)
                                if (currentIdx < nextQueue.size) nextQueue[currentIdx] = undone
                                queue = nextQueue
                                revealed = false
                                hintActive = false
                            }
                        }
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Undo, contentDescription = "撤回评分")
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
        if (currentItem == null || currentNode == null || index == null) {
            Column(
                modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    if (completedCount > 0) "🎉 本轮 FSRS 复习已完成！（共 $completedCount 张）" else "当前范围暂无待复习的回忆卡片",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(16.dp))
                Button(onClick = onBack) { Text("返回") }
            }
            return@Scaffold
        }

        val ancestors = remember(index, currentNode.id) { index!!.getAncestorChainRootToParent(currentNode.id) }
        var curMastery by remember(currentNode.id) { mutableIntStateOf(currentNode.mastery) }

        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("剩余 $remaining 张", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                Text("本轮已完成 $completedCount 张", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }

            Column(
                modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (ancestors.isNotEmpty()) {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant), modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("所在脉络（已自动展开上下文）", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            ancestors.forEachIndexed { idx, anc ->
                                Text(
                                    text = "${"  ".repeat(idx.coerceAtMost(4))}${if (idx > 0) "└ " else ""}${RichTextParser.toSingleLinePreview(anc.contentJson, 60)}",
                                    style = if (idx == ancestors.lastIndex) MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold) else MaterialTheme.typography.bodySmall
                                )
                            }
                        }
                    }
                }

                Card(
                    onClick = { if (!revealed) revealed = true },
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(if (revealed) "答案内容" else "请先在脑中回忆", style = MaterialTheme.typography.labelMedium, color = AppColors.RecallPurple)
                        RichNodeText(
                            contentJson = currentNode.contentJson,
                            style = MaterialTheme.typography.bodyLarge,
                            masked = !revealed,
                            maskMode = ReadMaskMode.FULL,
                            hintActive = hintActive,
                            maskLabel = "轻点卡片或底部按钮揭示答案"
                        )
                        if (revealed) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(1 to "🔴 未掌握", 2 to "🟡 模糊", 3 to "🟢 已掌握").forEach { (lvl, lbl) ->
                                    FilterChip(
                                        selected = curMastery == lvl,
                                        onClick = {
                                            curMastery = lvl
                                            scope.launch { repository.setNodeMastery(currentNode.id, lvl) }
                                        },
                                        label = { Text(lbl) }
                                    )
                                }
                            }
                        }
                    }
                }
            }

            Surface(tonalElevation = 4.dp, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.navigationBarsPadding().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!revealed) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedButton(onClick = { hintActive = !hintActive }, modifier = Modifier.height(52.dp)) {
                                Text(if (hintActive) "藏提示" else "提示")
                            }
                            Button(onClick = { revealed = true }, modifier = Modifier.weight(1f).height(52.dp)) {
                                Text("揭示答案", style = MaterialTheme.typography.titleSmall)
                            }
                        }
                    } else {
                        val colors = mapOf(
                            FsrsRating.AGAIN to Color(0xFFDC2626), FsrsRating.HARD to Color(0xFFD97706),
                            FsrsRating.GOOD to Color(0xFF16A34A), FsrsRating.EASY to Color(0xFF2563EB)
                        )
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            currentItem.previews.forEach { p ->
                                Button(
                                    onClick = {
                                        scope.launch {
                                            val updated = repository.reviewCard(currentNode.id, mapId, p.rating)
                                            val nextQueue = queue.toMutableList()
                                            if (updated.card.due <= System.currentTimeMillis() + 20 * 60_000L) nextQueue.add(updated)
                                            history = history + currentNode.id
                                            queue = nextQueue; completedCount++; currentIdx++; revealed = false; hintActive = false
                                        }
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = colors.getValue(p.rating), contentColor = Color.White),
                                    contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 8.dp, horizontal = 4.dp),
                                    modifier = Modifier.weight(1f).height(58.dp)
                                ) {
                                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                        Text(p.rating.label, fontWeight = FontWeight.Bold)
                                        Text(p.intervalLabel, style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
