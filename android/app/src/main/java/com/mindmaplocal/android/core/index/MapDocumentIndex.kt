package com.mindmaplocal.android.core.index

import com.mindmaplocal.android.core.model.BoundaryModel
import com.mindmaplocal.android.core.model.MapSnapshot
import com.mindmaplocal.android.core.model.NodeLinkModel
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.model.Paragraph
import com.mindmaplocal.android.core.model.RelationshipModel
import com.mindmaplocal.android.core.model.SRSCardModel
import com.mindmaplocal.android.core.model.SummaryModel
import com.mindmaplocal.android.core.richtext.RichTextParser

data class ParsedNodeText(
    val paragraphs: List<Paragraph>,
    val plainText: String,
    val preview18: String,
    val hasBold: Boolean,
    val isPlainOnly: Boolean
)

data class OutlineRow(
    val node: NodeModel,
    val depth: Int,
    val isSummaryRoot: Boolean,
    val hasChildren: Boolean,
    val isCollapsed: Boolean,
    val hiddenDescendantCount: Int,
    val linkCount: Int,
    val boundaryStartLabels: List<String>,
    val insideBoundaryCount: Int,
    val breadcrumbText: String,
    val plainText: String,
    val hasBold: Boolean,
    val isPlainOnly: Boolean,
    val hasBadges: Boolean
)

class MapDocumentIndex(
    val snapshot: MapSnapshot,
    preParsed: Map<String, ParsedNodeText>? = null
) {
    val map = snapshot.map
    val nodesById: Map<String, NodeModel>
    val childrenByParent: Map<String, List<NodeModel>>
    val boundariesByParent: Map<String, List<BoundaryModel>>
    val summariesByParent: Map<String, List<SummaryModel>>
    val summaryByRootId: Map<String, SummaryModel>
    val outgoingLinks: Map<String, List<NodeLinkModel>>
    val incomingLinks: Map<String, List<NodeLinkModel>>
    val relationships: List<RelationshipModel>
    val srsCardsByNodeId: Map<String, SRSCardModel>
    val parsedTextById: Map<String, ParsedNodeText>
    private val descendantCountMemo = HashMap<String, Int>()

    init {
        val activeNodes = snapshot.nodes.filter { it.deletedAt == null }
        nodesById = activeNodes.associateBy { it.id }

        val childMap = HashMap<String, MutableList<NodeModel>>()
        for (n in activeNodes) {
            val pid = n.parentId ?: continue
            childMap.getOrPut(pid) { mutableListOf() }.add(n)
        }
        for (list in childMap.values) {
            list.sortWith(compareBy<NodeModel> { it.sortOrder }.thenBy { it.id })
        }
        childrenByParent = childMap

        boundariesByParent = snapshot.boundaries
            .filter { it.deletedAt == null }
            .groupBy { it.parentId }

        val activeSummaries = snapshot.summaries.filter { it.deletedAt == null }
        summariesByParent = activeSummaries.groupBy { it.parentId }
        summaryByRootId = activeSummaries.associateBy { it.summaryRootId }

        val activeLinks = snapshot.nodeLinks.filter { it.deletedAt == null }
        outgoingLinks = activeLinks.groupBy { it.sourceNodeId }
        incomingLinks = activeLinks.groupBy { it.targetNodeId }
        relationships = snapshot.relationships.filter { it.deletedAt == null }
        srsCardsByNodeId = snapshot.srsCards.associateBy { it.nodeId }

        parsedTextById = preParsed ?: HashMap<String, ParsedNodeText>(activeNodes.size).apply {
            for (n in activeNodes) {
                val paras = RichTextParser.parse(n.contentJson)
                val plain = paras.joinToString("\n") { p -> p.runs.joinToString("") { it.text } }
                val single = plain.replace('\n', ' ').trim()
                val prev18 = if (single.length <= 18) single else single.take(18) + "…"
                var hasBold = false
                var plainOnly = true
                for (p in paras) {
                    for (r in p.runs) {
                        if (r.bold && r.text.isNotBlank()) hasBold = true
                        if (r.bold || r.italic || r.underline || r.strike || r.code || r.highlight.isNotEmpty()) {
                            plainOnly = false
                        }
                    }
                }
                put(n.id, ParsedNodeText(paras, plain, prev18, hasBold, plainOnly))
            }
        }
    }

    fun withNodePatched(nodeId: String, transform: (NodeModel) -> NodeModel): MapDocumentIndex {
        var changed = false
        val nextNodes = snapshot.nodes.map { n ->
            if (n.id == nodeId) {
                changed = true
                transform(n)
            } else n
        }
        if (!changed) return this
        return MapDocumentIndex(snapshot.copy(nodes = nextNodes), preParsed = parsedTextById)
    }

    fun getOrderedChildren(parentId: String): List<NodeModel> {
        val children = childrenByParent[parentId].orEmpty()
        if (map.layoutType == "mindmap_balanced" && parentId == map.rootId) {
            return children.filter { it.side != "left" } + children.filter { it.side == "left" }
        }
        return children
    }

    fun getAncestorIds(nodeId: String): List<String> {
        val out = mutableListOf<String>()
        var cur = nodesById[nodeId]?.parentId
        if (cur == null && nodesById[nodeId]?.nodeRole == "summary_root") {
            cur = summaryByRootId[nodeId]?.parentId
        }
        var guard = 0
        while (cur != null && guard < 10_000) {
            out.add(cur)
            val parent = nodesById[cur] ?: break
            cur = if (parent.nodeRole == "summary_root") {
                summaryByRootId[parent.id]?.parentId
            } else {
                parent.parentId
            }
            guard++
        }
        return out
    }

    fun getAncestorChainRootToParent(nodeId: String): List<NodeModel> {
        return getAncestorIds(nodeId).asReversed().mapNotNull { nodesById[it] }
    }

    fun countDescendants(nodeId: String): Int {
        descendantCountMemo[nodeId]?.let { return it }
        var total = 0
        for (ch in childrenByParent[nodeId].orEmpty()) {
            total += 1 + countDescendants(ch.id)
        }
        descendantCountMemo[nodeId] = total
        return total
    }

    fun collectSubtreeIds(rootIds: Collection<String>): Set<String> {
        val out = LinkedHashSet<String>()
        fun walk(id: String) {
            if (!out.add(id)) return
            for (ch in childrenByParent[id].orEmpty()) walk(ch.id)
            for (sum in summariesByParent[id].orEmpty()) walk(sum.summaryRootId)
        }
        for (r in rootIds) walk(r)
        return out
    }

    fun computeDfsOrder(): Map<String, Int> {
        val order = HashMap<String, Int>(nodesById.size)
        var idx = 0
        fun walk(id: String) {
            if (order.containsKey(id) || !nodesById.containsKey(id)) return
            order[id] = idx++
            val children = getOrderedChildren(id)
            val (afterChild, trailing) = getSummariesByEndIndex(id, children)
            children.forEachIndexed { i, ch ->
                walk(ch.id)
                afterChild[i]?.forEach { srid -> walk(srid) }
            }
            trailing.forEach { srid -> walk(srid) }
        }
        walk(map.rootId)
        return order
    }

    fun getSummariesByEndIndex(parentId: String, children: List<NodeModel>): Pair<Map<Int, List<String>>, List<String>> {
        val idxMap = HashMap<String, Int>(children.size)
        children.forEachIndexed { i, c -> idxMap[c.id] = i }
        val byEnd = HashMap<Int, MutableList<Pair<String, Int>>>()
        val trailing = mutableListOf<String>()
        for (sum in summariesByParent[parentId].orEmpty()) {
            val s = idxMap[sum.startNodeId]
            val e = idxMap[sum.endNodeId]
            if (s == null || e == null) {
                trailing.add(sum.summaryRootId)
            } else {
                val endIdx = maxOf(s, e)
                val span = kotlin.math.abs(e - s)
                byEnd.getOrPut(endIdx) { mutableListOf() }.add(sum.summaryRootId to span)
            }
        }
        val afterChild = byEnd.mapValues { (_, list) -> list.sortedBy { it.second }.map { it.first } }
        return afterChild to trailing
    }

    fun buildOutlineRows(
        tempExpandedIds: Set<String> = emptySet(),
        focusRootId: String = map.rootId
    ): List<OutlineRow> {
        val rows = ArrayList<OutlineRow>(nodesById.size)
        val visited = HashSet<String>(nodesById.size)

        fun walk(
            nodeId: String,
            depth: Int,
            breadcrumbText: String,
            boundaryStartLabels: List<String>,
            insideBoundaryCount: Int
        ) {
            if (!visited.add(nodeId)) return
            val node = nodesById[nodeId] ?: return
            val parsed = parsedTextById[nodeId]
            val children = getOrderedChildren(nodeId)
            val isRoot = node.id == map.rootId && node.nodeRole != "summary_root"
            val effectivelyCollapsed = !isRoot && node.collapsed == 1 && !tempExpandedIds.contains(node.id)
            val linkCount = (outgoingLinks[node.id]?.size ?: 0) + (incomingLinks[node.id]?.size ?: 0)
            val hiddenCount = if (effectivelyCollapsed) countDescendants(node.id) else 0
            val isSummary = node.nodeRole == "summary_root"
            val hasBadges = node.mastery > 0 || node.isRecall == 1 || isSummary || linkCount > 0 || (effectivelyCollapsed && hiddenCount > 0)

            rows.add(
                OutlineRow(
                    node = node,
                    depth = depth,
                    isSummaryRoot = isSummary,
                    hasChildren = children.isNotEmpty(),
                    isCollapsed = effectivelyCollapsed,
                    hiddenDescendantCount = hiddenCount,
                    linkCount = linkCount,
                    boundaryStartLabels = boundaryStartLabels,
                    insideBoundaryCount = insideBoundaryCount,
                    breadcrumbText = breadcrumbText,
                    plainText = parsed?.plainText.orEmpty(),
                    hasBold = parsed?.hasBold ?: false,
                    isPlainOnly = parsed?.isPlainOnly ?: true,
                    hasBadges = hasBadges
                )
            )
            if (effectivelyCollapsed || children.isEmpty()) return

            val preview = parsed?.preview18.orEmpty()
            val nextCrumb = if (breadcrumbText.isEmpty()) preview else "$breadcrumbText › $preview"
            val idxMap = HashMap<String, Int>(children.size)
            children.forEachIndexed { i, c -> idxMap[c.id] = i }

            val startLabelsByIdx = HashMap<Int, MutableList<String>>()
            val boundaryDepthByIdx = IntArray(children.size)
            for (b in boundariesByParent[nodeId].orEmpty()) {
                val s = idxMap[b.startNodeId] ?: continue
                val e = idxMap[b.endNodeId] ?: continue
                val lo = minOf(s, e)
                val hi = maxOf(s, e)
                val lbl = b.label.ifBlank { "分组" }
                startLabelsByIdx.getOrPut(lo) { mutableListOf() }.add(lbl)
                for (i in lo..hi) boundaryDepthByIdx[i]++
            }

            val (afterChild, trailing) = getSummariesByEndIndex(nodeId, children)
            children.forEachIndexed { idx, ch ->
                walk(
                    nodeId = ch.id,
                    depth = depth + 1,
                    breadcrumbText = nextCrumb,
                    boundaryStartLabels = startLabelsByIdx[idx].orEmpty(),
                    insideBoundaryCount = insideBoundaryCount + boundaryDepthByIdx[idx]
                )
                afterChild[idx]?.forEach { srid ->
                    walk(srid, depth + 1, nextCrumb, emptyList(), insideBoundaryCount)
                }
            }
            trailing.forEach { srid ->
                walk(srid, depth + 1, nextCrumb, emptyList(), insideBoundaryCount)
            }
        }

        val initialCrumb = if (focusRootId != map.rootId) {
            getAncestorChainRootToParent(focusRootId).joinToString(" › ") { parsedTextById[it.id]?.preview18.orEmpty() }
        } else {
            ""
        }
        walk(focusRootId, 0, initialCrumb, emptyList(), 0)
        return rows
    }
}
