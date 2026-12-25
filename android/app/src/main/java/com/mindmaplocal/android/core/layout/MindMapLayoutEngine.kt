package com.mindmaplocal.android.core.layout

import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.model.BoundaryModel
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.model.RelationshipModel
import com.mindmaplocal.android.core.model.SummaryModel
import com.mindmaplocal.android.core.richtext.RichTextParser
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

data class NodeSize(val width: Float, val height: Float)

data class NodeBox(
    val nodeId: String,
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
    val depth: Int,
    val direction: Int,
    val isCollapsed: Boolean,
    val hiddenDescendantCount: Int
)

data class TreeEdge(
    val parentId: String,
    val childId: String,
    val fromX: Float,
    val fromY: Float,
    val toX: Float,
    val toY: Float,
    val direction: Int,
    val depth: Int
)

data class BoundaryBox(
    val boundaryId: String,
    val label: String,
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
    val depth: Int
)

data class SummaryBracketBox(
    val summaryId: String,
    val summaryRootId: String,
    val direction: Int,
    val bracketX: Float,
    val topY: Float,
    val bottomY: Float,
    val midY: Float,
    val tipX: Float
)

data class RelationshipCurve(
    val rel: RelationshipModel,
    val x0: Float,
    val y0: Float,
    val cx1: Float,
    val cy1: Float,
    val cx2: Float,
    val cy2: Float,
    val x3: Float,
    val y3: Float,
    val snapped: Boolean
)

data class LayoutBounds(val minX: Float, val minY: Float, val maxX: Float, val maxY: Float)

data class MindMapLayoutResult(
    val nodeBoxes: Map<String, NodeBox>,
    val edges: List<TreeEdge>,
    val boundaries: List<BoundaryBox>,
    val summaryBrackets: List<SummaryBracketBox>,
    val relationshipCurves: List<RelationshipCurve>,
    val bounds: LayoutBounds
)

object MindMapLayoutEngine {
    private const val H_GAP = 54f
    private const val V_GAP = 14f
    private const val BOUNDARY_PAD_X = 14f
    private const val BOUNDARY_PAD_TOP = 26f
    private const val BOUNDARY_PAD_BOTTOM = 12f
    private const val SUMMARY_BRACKET_GAP = 20f
    private const val SUMMARY_BRACKET_WIDTH = 18f
    private const val SUMMARY_ROOT_GAP = 12f

    private data class Slot(val offsetY: Float, val height: Float)
    private data class RangeMeta<T>(val item: T, val lo: Int, val hi: Int, val span: Int, val sumMeasure: SubtreeMeasure? = null)
    private data class SubtreeMeasure(
        val nodeId: String,
        val nodeW: Float,
        val nodeH: Float,
        val subW: Float,
        val subH: Float,
        val depth: Int,
        val collapsed: Boolean,
        val hiddenCount: Int,
        val group: GroupMeasure?
    )
    private data class GroupMeasure(
        val measures: List<SubtreeMeasure>,
        val slots: List<Slot>,
        val totalHeight: Float,
        val maxChildSubW: Float,
        val boundaryMetas: List<RangeMeta<BoundaryModel>>,
        val summaryMetas: List<RangeMeta<SummaryModel>>
    )

    fun estimateNodeSize(node: NodeModel, depth: Int, densityScale: Float = 1f): NodeSize {
        val isRoot = depth == 0 && node.nodeRole != "summary_root"
        val isPrimary = depth == 1 && node.nodeRole != "summary_root"
        val fontSize = (if (isRoot) 18f else if (isPrimary) 15f else 13.5f) * densityScale
        val lineH = fontSize * 1.48f
        val padX = (if (isRoot) 22f else if (isPrimary) 16f else 12f) * densityScale
        val padY = (if (isRoot) 13f else if (isPrimary) 9f else 7f) * densityScale
        val maxW = (if (isRoot) 260f else 220f) * densityScale
        val plain = RichTextParser.toPlainText(node.contentJson)
        var lines = 0
        var widest = 44f * densityScale
        for (rawLine in plain.split('\n')) {
            var w = 0f
            for (ch in rawLine) w += if (ch.code > 255) fontSize * 1.05f else fontSize * 0.6f
            if (w <= maxW) {
                lines += 1
                widest = max(widest, w)
            } else {
                val wrapLines = kotlin.math.ceil((w / maxW).toDouble()).toInt().coerceAtLeast(1)
                lines += wrapLines
                widest = maxW
            }
        }
        if (lines <= 0) lines = 1
        return NodeSize(widest + padX * 2f, max(lineH, lines * lineH) + padY * 2f)
    }

    fun compute(
        index: MapDocumentIndex,
        tempExpandedIds: Set<String> = emptySet(),
        densityScale: Float = 1f,
        measureFn: (NodeModel, Int) -> NodeSize = { n, d -> estimateNodeSize(n, d, densityScale) }
    ): MindMapLayoutResult {
        val hGap = H_GAP * densityScale
        val vGap = V_GAP * densityScale
        val bPadX = BOUNDARY_PAD_X * densityScale
        val bPadTop = BOUNDARY_PAD_TOP * densityScale
        val bPadBot = BOUNDARY_PAD_BOTTOM * densityScale
        val sumGap = SUMMARY_BRACKET_GAP * densityScale
        val sumW = SUMMARY_BRACKET_WIDTH * densityScale
        val sumRootGap = SUMMARY_ROOT_GAP * densityScale
        val nestStep = 6f * densityScale
        val nodeBoxes = LinkedHashMap<String, NodeBox>(index.nodesById.size)
        val edges = ArrayList<TreeEdge>(index.nodesById.size)
        val boundaries = ArrayList<BoundaryBox>()
        val summaryBrackets = ArrayList<SummaryBracketBox>()

        val root = index.nodesById[index.map.rootId]
            ?: return MindMapLayoutResult(nodeBoxes, edges, boundaries, summaryBrackets, emptyList(), LayoutBounds(0f, 0f, 0f, 0f))

        fun isCollapsed(n: NodeModel): Boolean =
            n.id != index.map.rootId && n.collapsed == 1 && n.id !in tempExpandedIds

        lateinit var measureSubtree: (NodeModel, Int) -> SubtreeMeasure

        fun measureGroup(parentId: String, children: List<NodeModel>, depth: Int): GroupMeasure {
            val idxMap = HashMap<String, Int>(children.size)
            children.forEachIndexed { i, c -> idxMap[c.id] = i }
            val measures = children.map { measureSubtree(it, depth) }
            val extraTop = FloatArray(children.size)
            val extraBot = FloatArray(children.size)

            val bMetas = mutableListOf<RangeMeta<BoundaryModel>>()
            for (b in index.boundariesByParent[parentId].orEmpty()) {
                val s = idxMap[b.startNodeId] ?: continue
                val e = idxMap[b.endNodeId] ?: continue
                val lo = min(s, e); val hi = max(s, e)
                bMetas.add(RangeMeta(b, lo, hi, hi - lo))
                extraTop[lo] += bPadTop
                extraBot[hi] += bPadBot
            }
            bMetas.sortByDescending { it.span }

            val sMetas = mutableListOf<RangeMeta<SummaryModel>>()
            for (s in index.summariesByParent[parentId].orEmpty()) {
                val si = idxMap[s.startNodeId] ?: continue
                val ei = idxMap[s.endNodeId] ?: continue
                val sr = index.nodesById[s.summaryRootId] ?: continue
                val lo = min(si, ei); val hi = max(si, ei)
                sMetas.add(RangeMeta(s, lo, hi, hi - lo, measureSubtree(sr, depth)))
            }
            sMetas.sortBy { it.span }

            for (sm in sMetas) {
                var rangeH = 0f
                for (i in sm.lo..sm.hi) {
                    rangeH += extraTop[i] + measures[i].subH + extraBot[i]
                    if (i > sm.lo) rangeH += vGap
                }
                val needH = sm.sumMeasure!!.subH
                if (needH > rangeH) {
                    val diff = (needH - rangeH) / 2f
                    extraTop[sm.lo] += diff
                    extraBot[sm.hi] += diff
                }
            }

            val slots = ArrayList<Slot>(measures.size)
            var cursorY = 0f
            var maxW = 0f
            measures.forEachIndexed { i, m ->
                if (i > 0) cursorY += vGap
                slots.add(Slot(cursorY + extraTop[i], m.subH))
                cursorY += extraTop[i] + m.subH + extraBot[i]
                if (m.subW > maxW) maxW = m.subW
            }
            var extraW = if (bMetas.isNotEmpty()) bPadX * 2f else 0f
            for (sm in sMetas) {
                val w = sumGap + sumW + sumRootGap + sm.sumMeasure!!.subW
                if (w > extraW) extraW = w
            }
            return GroupMeasure(measures, slots, cursorY, maxW + extraW, bMetas, sMetas)
        }

        measureSubtree = { node, depth ->
            val sz = measureFn(node, depth)
            val col = isCollapsed(node)
            val hidden = if (col) index.countDescendants(node.id) else 0
            val kids = if (col) emptyList() else index.childrenByParent[node.id].orEmpty()
            if (kids.isEmpty()) {
                SubtreeMeasure(node.id, sz.width, sz.height, sz.width, sz.height, depth, col, hidden, null)
            } else {
                val grp = measureGroup(node.id, kids, depth + 1)
                SubtreeMeasure(node.id, sz.width, sz.height, sz.width + hGap + grp.maxChildSubW, max(sz.height, grp.totalHeight), depth, col, hidden, grp)
            }
        }

        fun merge(a: LayoutBounds, b: LayoutBounds) = LayoutBounds(
            min(a.minX, b.minX), min(a.minY, b.minY), max(a.maxX, b.maxX), max(a.maxY, b.maxY)
        )

        lateinit var placeSubtree: (SubtreeMeasure, Float, Float, Int, NodeBox?) -> LayoutBounds

        fun placeGroup(parentBox: NodeBox, grp: GroupMeasure, dir: Int, centerY: Float): LayoutBounds {
            val startY = centerY - grp.totalHeight / 2f
            val childAnchorX = if (dir == 1) parentBox.x + parentBox.width + hGap else parentBox.x - hGap
            val childBounds = ArrayList<LayoutBounds>(grp.measures.size)
            for (i in grp.measures.indices) {
                val m = grp.measures[i]
                val sl = grp.slots[i]
                childBounds.add(placeSubtree(m, childAnchorX, startY + sl.offsetY + sl.height / 2f, dir, parentBox))
            }
            var gBounds = LayoutBounds(parentBox.x, parentBox.y, parentBox.x + parentBox.width, parentBox.y + parentBox.height)
            for (cb in childBounds) gBounds = merge(gBounds, cb)

            val depthCount = HashMap<Int, Int>()
            for (bm in grp.boundaryMetas) {
                var rb = childBounds[bm.lo]
                for (i in (bm.lo + 1)..bm.hi) rb = merge(rb, childBounds[i])
                var nest = 0
                for (i in bm.lo..bm.hi) nest = max(nest, depthCount[i] ?: 0)
                for (i in bm.lo..bm.hi) depthCount[i] = nest + 1
                val px = bPadX + nest * nestStep
                val pt = bPadTop + nest * nestStep
                val pb = bPadBot + nest * nestStep
                val bx = BoundaryBox(bm.item.id, bm.item.label, rb.minX - px, rb.minY - pt, rb.maxX - rb.minX + px * 2f, rb.maxY - rb.minY + pt + pb, nest)
                boundaries.add(bx)
                gBounds = merge(gBounds, LayoutBounds(bx.x, bx.y, bx.x + bx.width, bx.y + bx.height))
            }

            for (sm in grp.summaryMetas) {
                var rb = childBounds[sm.lo]
                for (i in (sm.lo + 1)..sm.hi) rb = merge(rb, childBounds[i])
                val outerX = if (dir == 1) rb.maxX + sumGap else rb.minX - sumGap
                val tipX = outerX + dir * sumW
                val midY = (rb.minY + rb.maxY) / 2f
                summaryBrackets.add(SummaryBracketBox(sm.item.id, sm.item.summaryRootId, dir, outerX, rb.minY, rb.maxY, midY, tipX))
                val sb = placeSubtree(sm.sumMeasure!!, tipX + dir * sumRootGap, midY, dir, null)
                gBounds = merge(gBounds, sb)
            }
            return gBounds
        }

        placeSubtree = { m, anchorX, centerY, dir, parentBox ->
            val x = if (dir == 1) anchorX else anchorX - m.nodeW
            val y = centerY - m.nodeH / 2f
            val box = NodeBox(m.nodeId, x, y, m.nodeW, m.nodeH, m.depth, dir, m.collapsed, m.hiddenCount)
            nodeBoxes[m.nodeId] = box
            if (parentBox != null) {
                edges.add(
                    TreeEdge(
                        parentBox.nodeId, box.nodeId,
                        if (dir == 1) parentBox.x + parentBox.width else parentBox.x,
                        parentBox.y + parentBox.height / 2f,
                        if (dir == 1) box.x else box.x + box.width,
                        box.y + box.height / 2f,
                        dir, m.depth
                    )
                )
            }
            if (m.group == null) LayoutBounds(x, y, x + m.nodeW, y + m.nodeH)
            else placeGroup(box, m.group, dir, centerY)
        }

        val rootSz = measureFn(root, 0)
        val rootBox = NodeBox(root.id, -rootSz.width / 2f, -rootSz.height / 2f, rootSz.width, rootSz.height, 0, 1, false, 0)
        nodeBoxes[root.id] = rootBox
        var totalBounds = LayoutBounds(rootBox.x, rootBox.y, rootBox.x + rootBox.width, rootBox.y + rootBox.height)

        val rootKids = index.childrenByParent[root.id].orEmpty()
        if (index.map.layoutType == "mindmap_balanced") {
            val rightKids = rootKids.filter { it.side != "left" }
            val leftKids = rootKids.filter { it.side == "left" }
            if (rightKids.isNotEmpty()) {
                totalBounds = merge(totalBounds, placeGroup(rootBox, measureGroup(root.id, rightKids, 1), 1, 0f))
            }
            if (leftKids.isNotEmpty()) {
                totalBounds = merge(totalBounds, placeGroup(rootBox, measureGroup(root.id, leftKids, 1), -1, 0f))
            }
        } else if (rootKids.isNotEmpty()) {
            totalBounds = merge(totalBounds, placeGroup(rootBox, measureGroup(root.id, rootKids, 1), 1, 0f))
        }

        val curves = computeRelationshipCurves(index, nodeBoxes, densityScale)
        return MindMapLayoutResult(nodeBoxes, edges, boundaries, summaryBrackets, curves, totalBounds)
    }

    private fun resolveVisibleEndpoint(index: MapDocumentIndex, boxes: Map<String, NodeBox>, nodeId: String): Pair<NodeBox, Boolean>? {
        boxes[nodeId]?.let { return it to false }
        var cur = index.nodesById[nodeId]?.parentId
        var guard = 0
        while (cur != null && guard < 1000) {
            boxes[cur]?.let { return it to true }
            cur = index.nodesById[cur]?.parentId
            guard++
        }
        return null
    }

    private fun computeRelationshipCurves(index: MapDocumentIndex, boxes: Map<String, NodeBox>, densityScale: Float): List<RelationshipCurve> {
        val out = ArrayList<RelationshipCurve>(index.relationships.size)
        for (rel in index.relationships) {
            val (srcBox, srcSnap) = resolveVisibleEndpoint(index, boxes, rel.sourceNodeId) ?: continue
            val (dstBox, dstSnap) = resolveVisibleEndpoint(index, boxes, rel.targetNodeId) ?: continue
            if (srcBox.nodeId == dstBox.nodeId) continue
            val sCx = srcBox.x + srcBox.width / 2f
            val sCy = srcBox.y + srcBox.height / 2f
            val dCx = dstBox.x + dstBox.width / 2f
            val dCy = dstBox.y + dstBox.height / 2f
            val dx = dCx - sCx
            val x0 = if (dx >= 0f) srcBox.x + srcBox.width else srcBox.x
            val x3 = if (dx >= 0f) dstBox.x else dstBox.x + dstBox.width
            val dist = max(1f, hypot(x3 - x0, dCy - sCy))
            val bend = max(60f * densityScale, dist * 0.3f)
            val perpX = -(dCy - sCy) / dist
            val perpY = (x3 - x0) / dist
            out.add(
                RelationshipCurve(
                    rel = rel,
                    x0 = x0, y0 = sCy,
                    cx1 = x0 + (x3 - x0) * 0.3f + perpX * bend * 0.45f,
                    cy1 = sCy + (dCy - sCy) * 0.3f + perpY * bend * 0.45f,
                    cx2 = x0 + (x3 - x0) * 0.7f + perpX * bend * 0.45f,
                    cy2 = sCy + (dCy - sCy) * 0.7f + perpY * bend * 0.45f,
                    x3 = x3, y3 = dCy,
                    snapped = srcSnap || dstSnap
                )
            )
        }
        return out
    }
}
