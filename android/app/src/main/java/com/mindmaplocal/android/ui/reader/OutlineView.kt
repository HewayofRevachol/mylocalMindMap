package com.mindmaplocal.android.ui.reader

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.index.OutlineRow
import com.mindmaplocal.android.core.index.ParsedNodeText
import com.mindmaplocal.android.ui.components.ReadMaskMode
import com.mindmaplocal.android.ui.components.buildRichAnnotatedString
import com.mindmaplocal.android.ui.theme.AppColors

@Immutable
data class OutlineRowsHolder(val items: List<OutlineRow>)

@Immutable
class OutlineRichCache(
    private val parsedById: Map<String, ParsedNodeText>,
    private val isDark: Boolean,
    private val baseColor: Color
) {
    private val normalCache = HashMap<String, AnnotatedString>()
    private val clozeCache = HashMap<String, AnnotatedString>()

    fun getRich(nodeId: String, clozeBold: Boolean): AnnotatedString? {
        val cache = if (clozeBold) clozeCache else normalCache
        cache[nodeId]?.let { return it }
        val parsed = parsedById[nodeId] ?: return null
        val built = buildRichAnnotatedString(parsed.paragraphs, clozeBold, false, isDark, baseColor)
        cache[nodeId] = built
        return built
    }
}

@Composable
fun OutlineTreeView(
    rowsHolder: OutlineRowsHolder,
    parsedById: Map<String, ParsedNodeText>,
    listState: LazyListState,
    highlightedNodeId: String?,
    maskMode: ReadMaskMode,
    revealedIds: Set<String>,
    onToggleCollapse: (String) -> Unit,
    onTapNode: (OutlineRow) -> Unit,
    onOpenNodeSheet: (String) -> Unit
) {
    val isDark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val onSurface = MaterialTheme.colorScheme.onSurface
    val richCache = remember(parsedById, isDark, onSurface) {
        OutlineRichCache(parsedById, isDark, onSurface)
    }
    val rootStyle = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
    val depth1Style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)
    val bodyStyle = MaterialTheme.typography.bodyMedium
    val guideColor = MaterialTheme.colorScheme.outlineVariant

    Column(Modifier.fillMaxSize()) {
        // Isolated breadcrumb scope: scrolling NEVER recomposes OutlineTreeView or LazyColumn!
        StickyBreadcrumbBar(rowsHolder = rowsHolder, listState = listState)

        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            items(
                items = rowsHolder.items,
                key = { it.node.id },
                contentType = { row ->
                    (if (row.boundaryStartLabels.isNotEmpty()) 4 else 0) +
                        (if (row.hasBadges) 2 else 0) +
                        (if (row.hasChildren) 1 else 0)
                }
            ) { row ->
                val isRoot = row.depth == 0 && !row.isSummaryRoot
                val textStyle = if (isRoot) rootStyle else if (row.depth == 1) depth1Style else bodyStyle
                OutlineNodeRowItem(
                    row = row,
                    isDark = isDark,
                    richCache = richCache,
                    textStyle = textStyle,
                    guideColor = guideColor,
                    isHighlighted = row.node.id == highlightedNodeId,
                    maskMode = maskMode,
                    isRevealed = row.node.id in revealedIds,
                    onToggleCollapse = onToggleCollapse,
                    onTap = onTapNode,
                    onOpenSheet = onOpenNodeSheet
                )
            }
        }
    }
}

@Composable
private fun StickyBreadcrumbBar(rowsHolder: OutlineRowsHolder, listState: LazyListState) {
    val crumb by remember(rowsHolder) {
        derivedStateOf {
            val items = rowsHolder.items
            if (items.isEmpty()) ""
            else items[listState.firstVisibleItemIndex.coerceIn(0, items.lastIndex)].breadcrumbText
        }
    }
    Surface(
        color = MaterialTheme.colorScheme.surfaceVariant,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().height(26.dp)
    ) {
        Box(contentAlignment = Alignment.CenterStart, modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp)) {
            Text(
                text = crumb.ifEmpty { "根主题 · 向下滑动自动显示当前路径" },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OutlineNodeRowItem(
    row: OutlineRow,
    isDark: Boolean,
    richCache: OutlineRichCache,
    textStyle: TextStyle,
    guideColor: Color,
    isHighlighted: Boolean,
    maskMode: ReadMaskMode,
    isRevealed: Boolean,
    onToggleCollapse: (String) -> Unit,
    onTap: (OutlineRow) -> Unit,
    onOpenSheet: (String) -> Unit
) {
    val indentDp = (row.depth.coerceAtMost(8) * 14).dp
    val isRoot = row.depth == 0 && !row.isSummaryRoot
    val isMasked = maskMode != ReadMaskMode.OFF && row.node.isRecall == 1 && !isRevealed
    val cardBg = when {
        isHighlighted -> MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.65f)
        row.isSummaryRoot -> AppColors.SummaryTeal.copy(alpha = 0.12f)
        isRoot -> MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f)
        else -> MaterialTheme.colorScheme.surface
    }
    val borderColor = when {
        row.insideBoundaryCount > 0 -> AppColors.BoundaryIndigo.copy(alpha = 0.45f)
        row.isSummaryRoot -> AppColors.SummaryTeal.copy(alpha = 0.6f)
        else -> Color.Transparent
    }
    val onSurfaceColor = MaterialTheme.colorScheme.onSurface
    val subtleColor = MaterialTheme.colorScheme.onSurfaceVariant

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .drawBehind {
                if (row.depth > 0) {
                    val x = (row.depth.coerceAtMost(8) * 14 - 8).dp.toPx()
                    drawLine(guideColor, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1.dp.toPx())
                }
            }
            .padding(start = indentDp)
    ) {
        if (row.boundaryStartLabels.isNotEmpty()) {
            for (bLabel in row.boundaryStartLabels) {
                Text(
                    text = "▍ $bLabel",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = AppColors.BoundaryIndigo,
                    modifier = Modifier.padding(start = 6.dp, top = 4.dp, bottom = 2.dp)
                )
            }
        }

        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .drawBehind {
                    val rad = CornerRadius(10.dp.toPx())
                    drawRoundRect(color = cardBg, cornerRadius = rad)
                    if (borderColor != Color.Transparent) {
                        drawRoundRect(color = borderColor, cornerRadius = rad, style = Stroke(1.dp.toPx()))
                    }
                }
                .combinedClickable(
                    onClick = { onTap(row) },
                    onLongClick = { onOpenSheet(row.node.id) }
                )
                .padding(horizontal = 6.dp, vertical = 7.dp)
        ) {
            if (row.hasChildren && !isRoot) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.size(28.dp).clickable { onToggleCollapse(row.node.id) }
                ) {
                    Icon(
                        if (row.isCollapsed) Icons.Outlined.ChevronRight else Icons.Outlined.ExpandMore,
                        contentDescription = "折叠展开",
                        modifier = Modifier.size(18.dp),
                        tint = subtleColor
                    )
                }
            } else {
                Spacer(Modifier.width(8.dp))
            }

            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (row.hasBadges) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val mColor = when (row.node.mastery) {
                            1 -> AppColors.MasteryRed; 2 -> AppColors.MasteryAmber; 3 -> AppColors.MasteryGreen; else -> null
                        }
                        if (mColor != null) Box(Modifier.size(8.dp).clip(CircleShape).background(mColor))
                        if (row.node.isRecall == 1) Box(Modifier.size(7.dp).clip(CircleShape).background(AppColors.RecallPurple))
                        if (row.isSummaryRoot) Text("[概要]", color = AppColors.SummaryTeal, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                        if (row.linkCount > 0) Text("⇄ ${row.linkCount}", color = AppColors.LinkCyan, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                        if (row.isCollapsed && row.hiddenDescendantCount > 0) {
                            Text("+${row.hiddenDescendantCount}", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }

                if (isMasked && !(maskMode == ReadMaskMode.CLOZE_BOLD && row.hasBold)) {
                    Box(
                        modifier = Modifier
                            .background(if (isDark) Color(0xFF2E1065).copy(alpha = 0.55f) else Color(0xFFEDE9FE), RoundedCornerShape(8.dp))
                            .border(1.dp, if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    ) {
                        Text(
                            text = "轻点揭示答案",
                            style = textStyle,
                            color = if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                } else if (!isMasked && row.isPlainOnly) {
                    Text(text = row.plainText, style = textStyle, color = onSurfaceColor)
                } else {
                    val ann = richCache.getRich(row.node.id, clozeBold = isMasked)
                    if (ann != null) {
                        Text(text = ann, style = textStyle, color = onSurfaceColor)
                    } else {
                        Text(text = row.plainText, style = textStyle, color = onSurfaceColor)
                    }
                }
            }

            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(30.dp).clickable { onOpenSheet(row.node.id) }
            ) {
                Icon(Icons.Outlined.MoreVert, contentDescription = "节点操作", modifier = Modifier.size(18.dp), tint = subtleColor)
            }
        }
    }
}
