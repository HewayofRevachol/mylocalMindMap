package com.mindmaplocal.android.ui.search

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.data.local.SearchHitRow
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.ui.theme.AppColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(
    repository: MindMapRepository,
    mapId: String?,
    onBack: () -> Unit,
    onSelectNode: (mapId: String, nodeId: String) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var recallOnly by remember { mutableStateOf(false) }
    var masteryFilter by remember { mutableIntStateOf(-1) }
    var results by remember { mutableStateOf<List<SearchHitRow>>(emptyList()) }

    LaunchedEffect(mapId, query, recallOnly, masteryFilter) {
        results = repository.searchNodes(mapId, query, recallOnly, masteryFilter)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (mapId == null) "全局搜索" else "搜索当前导图") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
                    }
                }
            )
        }
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("输入关键词（支持中文子串检索）…") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FilterChip(selected = recallOnly, onClick = { recallOnly = !recallOnly }, label = { Text("仅回忆节点") })
                FilterChip(selected = masteryFilter == 1, onClick = { masteryFilter = if (masteryFilter == 1) -1 else 1 }, label = { Text("🔴 未掌握") })
                FilterChip(selected = masteryFilter == 2, onClick = { masteryFilter = if (masteryFilter == 2) -1 else 2 }, label = { Text("🟡 模糊") })
                FilterChip(selected = masteryFilter == 3, onClick = { masteryFilter = if (masteryFilter == 3) -1 else 3 }, label = { Text("🟢 已掌握") })
            }
            HorizontalDivider()
            if (results.isEmpty()) {
                Text(
                    "未找到匹配节点",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(24.dp)
                )
            } else {
                LazyColumn(modifier = Modifier.fillMaxSize()) {
                    items(results, key = { it.nodeId }) { hit ->
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onSelectNode(hit.mapId, hit.nodeId) }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (hit.isRecall == 1) {
                                    Text("[回忆]", color = AppColors.RecallPurple, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelSmall)
                                }
                                Text(hit.mapTitle, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                            }
                            Text(
                                text = hit.plainText.replace('\n', ' ').ifBlank { "(空节点)" },
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.bodyMedium
                            )
                        }
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}
