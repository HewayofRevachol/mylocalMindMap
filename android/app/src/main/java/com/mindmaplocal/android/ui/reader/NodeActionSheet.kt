package com.mindmaplocal.android.ui.reader

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.richtext.RichTextParser
import com.mindmaplocal.android.ui.components.RichNodeText

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun NodeActionBottomSheet(
    index: MapDocumentIndex,
    node: NodeModel,
    onDismiss: () -> Unit,
    onSetMastery: (Int) -> Unit,
    onToggleRecall: () -> Unit,
    onToggleCollapsed: () -> Unit,
    onStartBranchCram: () -> Unit,
    onStartBranchReview: () -> Unit,
    onLocateInCanvas: () -> Unit,
    onJumpToLinkedNode: (String) -> Unit
) {
    val outgoing = index.outgoingLinks[node.id].orEmpty()
    val incoming = index.incomingLinks[node.id].orEmpty()
    val hasChildren = index.childrenByParent[node.id].orEmpty().isNotEmpty()
    val isRoot = node.id == index.map.rootId

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            RichNodeText(contentJson = node.contentJson, style = MaterialTheme.typography.titleMedium)

            Text("掌握度标记", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(0 to "未标记", 1 to "🔴 未掌握", 2 to "🟡 模糊", 3 to "🟢 已掌握").forEach { (lvl, lbl) ->
                    FilterChip(
                        selected = node.mastery == lvl,
                        onClick = { onSetMastery(lvl) },
                        label = { Text(lbl) }
                    )
                }
            }

            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("回忆节点 (is_recall)", fontWeight = FontWeight.SemiBold)
                    Text("开启后参与遮罩阅读、短期速背与 FSRS 复习", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(checked = node.isRecall == 1, onCheckedChange = { onToggleRecall() })
            }

            if (!isRoot && hasChildren) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("折叠此分支（同步至 PC）", modifier = Modifier.weight(1f))
                    Switch(checked = node.collapsed == 1, onCheckedChange = { onToggleCollapsed() })
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { onDismiss(); onStartBranchCram() }, modifier = Modifier.weight(1f)) {
                    Text("⚡ 速背此分支")
                }
                FilledTonalButton(onClick = { onDismiss(); onStartBranchReview() }, modifier = Modifier.weight(1f)) {
                    Text("▶ FSRS 此分支")
                }
            }
            OutlinedButton(onClick = { onDismiss(); onLocateInCanvas() }, modifier = Modifier.fillMaxWidth()) {
                Text("🗺️ 在导图画布中定位")
            }

            if (outgoing.isNotEmpty() || incoming.isNotEmpty()) {
                HorizontalDivider()
                Text("⇄ 外挂双向链接（${outgoing.size + incoming.size}）", style = MaterialTheme.typography.labelMedium)
                outgoing.forEach { lk ->
                    val targetText = index.nodesById[lk.targetNodeId]?.let { RichTextParser.toSingleLinePreview(it.contentJson, 26) } ?: "(已删除)"
                    OutlinedButton(
                        onClick = { onDismiss(); onJumpToLinkedNode(lk.targetNodeId) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("→ $targetText${if (lk.label.isNotBlank()) " (${lk.label})" else ""}")
                    }
                }
                incoming.forEach { lk ->
                    val srcText = index.nodesById[lk.sourceNodeId]?.let { RichTextParser.toSingleLinePreview(it.contentJson, 26) } ?: "(已删除)"
                    OutlinedButton(
                        onClick = { onDismiss(); onJumpToLinkedNode(lk.sourceNodeId) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("← $srcText${if (lk.label.isNotBlank()) " (${lk.label})" else ""}")
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}
