package com.mindmaplocal.android.ui.reader

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.FormatListBulleted
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.BottomAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.ui.canvas.MindMapCanvasView
import com.mindmaplocal.android.ui.components.ReadMaskMode
import kotlinx.coroutines.launch

enum class ReaderViewMode { OUTLINE, CANVAS }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReaderScreen(
    repository: MindMapRepository,
    mapId: String,
    initialFocusNodeId: String? = null,
    initialCanvasMode: Boolean = false,
    onBack: () -> Unit,
    onOpenSearch: (String) -> Unit,
    onOpenReview: (mapId: String, scopeNodeId: String?) -> Unit,
    onOpenCram: (mapId: String, scopeNodeId: String?) -> Unit
) {
    val scope = rememberCoroutineScope()
    var docIndex by remember { mutableStateOf<MapDocumentIndex?>(null) }
    var viewMode by remember { mutableStateOf(if (initialCanvasMode) ReaderViewMode.CANVAS else ReaderViewMode.OUTLINE) }
    var maskMode by remember { mutableStateOf(ReadMaskMode.OFF) }
    var revealedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var tempExpandedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var highlightedNodeId by remember { mutableStateOf(initialFocusNodeId) }
    var sheetNodeId by remember { mutableStateOf<String?>(null) }
    val listState = rememberLazyListState()

    LaunchedEffect(mapId) {
        docIndex = repository.loadMapIndex(mapId)
    }

    val index = docIndex
    val rowsHolder = remember(index, tempExpandedIds) {
        OutlineRowsHolder(index?.buildOutlineRows(tempExpandedIds = tempExpandedIds) ?: emptyList())
    }

    fun jumpToNode(targetId: String, switchToCanvas: Boolean = false) {
        val idx = docIndex ?: return
        val ancestors = idx.getAncestorIds(targetId)
        val toExpand = ancestors.filter { idx.nodesById[it]?.collapsed == 1 }
        if (toExpand.isNotEmpty()) tempExpandedIds = tempExpandedIds + toExpand
        highlightedNodeId = targetId
        if (switchToCanvas) {
            viewMode = ReaderViewMode.CANVAS
        } else {
            viewMode = ReaderViewMode.OUTLINE
            scope.launch {
                val updatedRows = idx.buildOutlineRows(tempExpandedIds = tempExpandedIds + toExpand)
                val rowIdx = updatedRows.indexOfFirst { it.node.id == targetId }
                if (rowIdx >= 0) listState.animateScrollToItem(rowIdx)
            }
        }
    }

    LaunchedEffect(docIndex, initialFocusNodeId) {
        if (docIndex != null && initialFocusNodeId != null) {
            jumpToNode(initialFocusNodeId, switchToCanvas = initialCanvasMode)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(index?.map?.title ?: "加载中…", maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
                    }
                },
                actions = {
                    IconButton(onClick = { onOpenSearch(mapId) }) {
                        Icon(Icons.Outlined.Search, contentDescription = "搜索")
                    }
                    IconButton(onClick = {
                        maskMode = when (maskMode) {
                            ReadMaskMode.OFF -> ReadMaskMode.FULL
                            ReadMaskMode.FULL -> ReadMaskMode.CLOZE_BOLD
                            ReadMaskMode.CLOZE_BOLD -> ReadMaskMode.OFF
                        }
                        revealedIds = emptySet()
                    }) {
                        Icon(
                            if (maskMode == ReadMaskMode.OFF) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = "切换遮罩模式"
                        )
                    }
                    IconButton(onClick = {
                        viewMode = if (viewMode == ReaderViewMode.OUTLINE) ReaderViewMode.CANVAS else ReaderViewMode.OUTLINE
                    }) {
                        Icon(
                            if (viewMode == ReaderViewMode.OUTLINE) Icons.Outlined.AccountTree else Icons.AutoMirrored.Outlined.FormatListBulleted,
                            contentDescription = "切换大纲或导图画布"
                        )
                    }
                }
            )
        },
        bottomBar = {
            BottomAppBar(modifier = Modifier.navigationBarsPadding()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (maskMode != ReadMaskMode.OFF) {
                        TextButton(onClick = {
                            val allRecalls = index?.nodesById?.values?.filter { it.isRecall == 1 }?.map { it.id }?.toSet().orEmpty()
                            revealedIds = if (revealedIds.size >= allRecalls.size) emptySet() else allRecalls
                        }) {
                            Text(if (maskMode == ReadMaskMode.FULL) "遮罩:整条" else "遮罩:挖空")
                        }
                    }
                    OutlinedButton(onClick = { onOpenCram(mapId, null) }, modifier = Modifier.weight(1f)) {
                        Text("⚡ 短期速背")
                    }
                    FilledTonalButton(onClick = { onOpenReview(mapId, null) }, modifier = Modifier.weight(1f)) {
                        Text("▶ FSRS复习")
                    }
                }
            }
        }
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            if (index == null) {
                CircularProgressIndicator(Modifier.align(Alignment.Center))
            } else if (viewMode == ReaderViewMode.OUTLINE) {
                OutlineTreeView(
                    rowsHolder = rowsHolder,
                    parsedById = index.parsedTextById,
                    listState = listState,
                    highlightedNodeId = highlightedNodeId,
                    maskMode = maskMode,
                    revealedIds = revealedIds,
                    onToggleCollapse = { nid ->
                        tempExpandedIds = tempExpandedIds - nid
                        docIndex = docIndex?.withNodePatched(nid) { n ->
                            n.copy(collapsed = if (n.collapsed == 1) 0 else 1)
                        }
                        scope.launch { repository.toggleNodeCollapsed(nid) }
                    },
                    onTapNode = { row ->
                        if (maskMode != ReadMaskMode.OFF && row.node.isRecall == 1) {
                            revealedIds = if (row.node.id in revealedIds) revealedIds - row.node.id else revealedIds + row.node.id
                        } else {
                            highlightedNodeId = row.node.id
                        }
                    },
                    onOpenNodeSheet = { nid -> sheetNodeId = nid }
                )
            } else {
                MindMapCanvasView(
                    index = index,
                    tempExpandedIds = tempExpandedIds,
                    focusNodeId = highlightedNodeId,
                    maskMode = maskMode,
                    revealedIds = revealedIds,
                    onTapNode = { nid ->
                        val node = index.nodesById[nid]
                        if (maskMode != ReadMaskMode.OFF && node?.isRecall == 1) {
                            revealedIds = if (nid in revealedIds) revealedIds - nid else revealedIds + nid
                        } else {
                            highlightedNodeId = nid
                            sheetNodeId = nid
                        }
                    },
                    onLocateInOutline = { nid -> jumpToNode(nid, switchToCanvas = false) }
                )
            }
        }
    }

    val sheetNode = sheetNodeId?.let { index?.nodesById?.get(it) }
    if (index != null && sheetNode != null) {
        NodeActionBottomSheet(
            index = index,
            node = sheetNode,
            onDismiss = { sheetNodeId = null },
            onSetMastery = { lvl ->
                docIndex = docIndex?.withNodePatched(sheetNode.id) { it.copy(mastery = lvl) }
                scope.launch { repository.setNodeMastery(sheetNode.id, lvl) }
            },
            onToggleRecall = {
                docIndex = docIndex?.withNodePatched(sheetNode.id) { it.copy(isRecall = if (it.isRecall == 1) 0 else 1) }
                scope.launch { repository.toggleNodeRecall(sheetNode.id) }
            },
            onToggleCollapsed = {
                docIndex = docIndex?.withNodePatched(sheetNode.id) { it.copy(collapsed = if (it.collapsed == 1) 0 else 1) }
                scope.launch { repository.toggleNodeCollapsed(sheetNode.id) }
            },
            onStartBranchCram = { onOpenCram(mapId, sheetNode.id) },
            onStartBranchReview = { onOpenReview(mapId, sheetNode.id) },
            onLocateInCanvas = { jumpToNode(sheetNode.id, switchToCanvas = true) },
            onJumpToLinkedNode = { targetId -> jumpToNode(targetId, switchToCanvas = false) }
        )
    }
}
