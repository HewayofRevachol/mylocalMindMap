package com.mindmaplocal.android.ui.canvas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.layout.MindMapLayoutEngine
import com.mindmaplocal.android.core.layout.NodeSize
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.richtext.RichTextParser
import com.mindmaplocal.android.ui.components.ReadMaskMode
import com.mindmaplocal.android.ui.components.buildRichAnnotatedString
import com.mindmaplocal.android.ui.theme.AppColors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

private data class MeasuredNodeText(
    val layoutResult: TextLayoutResult,
    val padX: Float,
    val padY: Float,
    val hasBold: Boolean
)

@Composable
fun MindMapCanvasView(
    index: MapDocumentIndex,
    tempExpandedIds: Set<String>,
    focusNodeId: String?,
    maskMode: ReadMaskMode,
    revealedIds: Set<String>,
    onTapNode: (String) -> Unit,
    onLocateInOutline: (String) -> Unit
) {
    val density = LocalDensity.current.density
    val textMeasurer = rememberTextMeasurer(cacheSize = 0)
    val isDark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val canvasBg = if (isDark) Color(0xFF0B1120) else Color(0xFFF8FAFC)
    val nodeBg = if (isDark) Color(0xFF1E293B) else Color.White
    val rootBg = if (isDark) Color(0xFF1D4ED8) else Color(0xFF0F172A)
    val edgeColor = if (isDark) Color(0xFF475569) else Color(0xFF94A3B8)
    val textColor = if (isDark) Color(0xFFF1F5F9) else Color(0xFF1E293B)

    val measuredCache = remember(index, isDark, density) { HashMap<String, MeasuredNodeText>() }
    val clozeCache = remember(index, isDark, density) { HashMap<String, TextLayoutResult>() }

    fun getOrMeasureNode(node: NodeModel, depth: Int): MeasuredNodeText {
        measuredCache[node.id]?.let { return it }
        val isRoot = depth == 0 && node.nodeRole != "summary_root"
        val isPrimary = depth == 1 && node.nodeRole != "summary_root"
        val fontSp = if (isRoot) 17.sp else if (isPrimary) 14.5.sp else 13.sp
        val lineSp = if (isRoot) 24.sp else if (isPrimary) 21.sp else 19.sp
        val padX = (if (isRoot) 20f else if (isPrimary) 15f else 12f) * density
        val padY = (if (isRoot) 12f else if (isPrimary) 9f else 7f) * density
        val maxTextW = ((if (isRoot) 250f else 220f) * density).toInt().coerceAtLeast(80)
        val parsed = index.parsedTextById[node.id]
        val paras = parsed?.paragraphs ?: RichTextParser.parse(node.contentJson)
        val baseFg = if (isRoot) Color.White else textColor
        val annotated = buildRichAnnotatedString(paras, false, false, isDark, baseFg)
        val res = textMeasurer.measure(
            text = annotated,
            style = TextStyle(
                color = baseFg,
                fontSize = fontSp,
                lineHeight = lineSp,
                fontWeight = if (isRoot) FontWeight.Bold else FontWeight.Normal
            ),
            constraints = Constraints(maxWidth = maxTextW)
        )
        return MeasuredNodeText(res, padX, padY, parsed?.hasBold ?: RichTextParser.hasBoldText(paras)).also {
            measuredCache[node.id] = it
        }
    }

    val layout = remember(index, tempExpandedIds, isDark, density) {
        val exactMeasure = index.nodesById.size <= 1200
        MindMapLayoutEngine.compute(
            index = index,
            tempExpandedIds = tempExpandedIds,
            densityScale = density,
            measureFn = { node, depth ->
                if (exactMeasure) {
                    val m = getOrMeasureNode(node, depth)
                    NodeSize(
                        width = max(48f * density, m.layoutResult.size.width + m.padX * 2f),
                        height = max(28f * density, m.layoutResult.size.height + m.padY * 2f)
                    )
                } else {
                    MindMapLayoutEngine.estimateNodeSize(node, depth, density)
                }
            }
        )
    }

    var viewSize by remember { mutableStateOf(IntSize.Zero) }
    var offsetX by remember { mutableFloatStateOf(0f) }
    var offsetY by remember { mutableFloatStateOf(0f) }
    var scale by remember { mutableFloatStateOf(0.7f) }

    fun fitAll() {
        if (viewSize.width <= 0 || viewSize.height <= 0) return
        val b = layout.bounds
        val padPx = 28f * density
        val bw = max(1f, b.maxX - b.minX)
        val bh = max(1f, b.maxY - b.minY)
        val sx = (viewSize.width - padPx * 2f) / bw
        val sy = (viewSize.height - padPx * 3f) / bh
        scale = min(1.05f, max(0.08f, min(sx, sy)))
        offsetX = viewSize.width / 2f - ((b.minX + b.maxX) / 2f) * scale
        offsetY = viewSize.height / 2f - ((b.minY + b.maxY) / 2f) * scale
    }

    fun centerOnNode(nodeId: String) {
        val box = layout.nodeBoxes[nodeId] ?: return
        if (viewSize.width <= 0 || viewSize.height <= 0) return
        scale = max(scale, 0.85f).coerceAtMost(2.2f)
        offsetX = viewSize.width / 2f - (box.x + box.width / 2f) * scale
        offsetY = viewSize.height / 2f - (box.y + box.height / 2f) * scale
    }

    LaunchedEffect(viewSize, layout, focusNodeId) {
        if (viewSize.width > 0 && viewSize.height > 0) {
            if (focusNodeId != null && layout.nodeBoxes.containsKey(focusNodeId)) centerOnNode(focusNodeId)
            else fitAll()
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(canvasBg).onSizeChanged { viewSize = it }) {
        Canvas(
            modifier = Modifier
                .fillMaxSize()
                .pointerInput(layout) {
                    detectTransformGestures { centroid, pan, zoom, _ ->
                        val nextScale = (scale * zoom).coerceIn(0.08f, 3.0f)
                        val ratio = nextScale / scale
                        offsetX = centroid.x - (centroid.x - offsetX) * ratio + pan.x
                        offsetY = centroid.y - (centroid.y - offsetY) * ratio + pan.y
                        scale = nextScale
                    }
                }
                .pointerInput(layout, offsetX, offsetY, scale) {
                    detectTapGestures(
                        onTap = { tap ->
                            val wx = (tap.x - offsetX) / scale
                            val wy = (tap.y - offsetY) / scale
                            val hit = layout.nodeBoxes.values.firstOrNull { b ->
                                wx >= b.x && wx <= b.x + b.width && wy >= b.y && wy <= b.y + b.height
                            }
                            if (hit != null) onTapNode(hit.nodeId)
                        },
                        onDoubleTap = { fitAll() }
                    )
                }
        ) {
            val vPad = 140f * density / max(scale, 0.08f)
            val vMinX = (-offsetX) / scale - vPad
            val vMinY = (-offsetY) / scale - vPad
            val vMaxX = (size.width - offsetX) / scale + vPad
            val vMaxY = (size.height - offsetY) / scale + vPad
            val lod = if (scale >= 0.42f) 2 else if (scale >= 0.18f) 1 else 0
            val dashEffect = PathEffect.dashPathEffect(floatArrayOf(6f * density, 4f * density))

            withTransform({
                translate(left = offsetX, top = offsetY)
                scale(scaleX = scale, scaleY = scale, pivot = Offset.Zero)
            }) {
                // 1. Boundaries + label pill
                for (b in layout.boundaries) {
                    if (b.x + b.width < vMinX || b.x > vMaxX || b.y + b.height < vMinY || b.y > vMaxY) continue
                    val rad = CornerRadius(12f * density)
                    drawRoundRect(AppColors.BoundaryIndigo.copy(alpha = 0.07f), Offset(b.x, b.y), Size(b.width, b.height), rad)
                    drawRoundRect(AppColors.BoundaryIndigo, Offset(b.x, b.y), Size(b.width, b.height), rad, style = Stroke(1.5f * density, pathEffect = dashEffect))
                    if (lod >= 1 && b.label.isNotBlank()) {
                        val lr = textMeasurer.measure(b.label, TextStyle(color = Color.White, fontSize = 10.5.sp, fontWeight = FontWeight.Bold))
                        val pw = lr.size.width + 12f * density
                        val ph = lr.size.height + 4f * density
                        val px = b.x + 10f * density
                        val py = b.y - ph / 2f
                        drawRoundRect(AppColors.BoundaryIndigo, Offset(px, py), Size(pw, ph), CornerRadius(6f * density))
                        drawText(lr, topLeft = Offset(px + 6f * density, py + 2f * density))
                    }
                }

                // 2. Tree edges & smooth summary brackets
                for (e in layout.edges) {
                    if (max(e.fromX, e.toX) < vMinX || min(e.fromX, e.toX) > vMaxX || max(e.fromY, e.toY) < vMinY || min(e.fromY, e.toY) > vMaxY) continue
                    val p = Path().apply {
                        moveTo(e.fromX, e.fromY)
                        if (lod == 0) lineTo(e.toX, e.toY) else {
                            val dx = kotlin.math.abs(e.toX - e.fromX) * 0.5f
                            cubicTo(e.fromX + e.direction * dx, e.fromY, e.toX - e.direction * dx, e.toY, e.toX, e.toY)
                        }
                    }
                    drawPath(p, edgeColor, style = Stroke((if (e.depth == 1) 2.2f else 1.5f) * density))
                }
                for (s in layout.summaryBrackets) {
                    val midX = (s.bracketX + s.tipX) / 2f
                    val topR = min(14f * density, (s.midY - s.topY) * 0.45f)
                    val botR = min(14f * density, (s.bottomY - s.midY) * 0.45f)
                    val p = Path().apply {
                        moveTo(s.bracketX, s.topY)
                        quadraticTo(midX, s.topY, midX, s.topY + topR)
                        lineTo(midX, s.midY - topR * 0.6f)
                        quadraticTo(midX, s.midY, s.tipX, s.midY)
                        quadraticTo(midX, s.midY, midX, s.midY + botR * 0.6f)
                        lineTo(midX, s.bottomY - botR)
                        quadraticTo(midX, s.bottomY, s.bracketX, s.bottomY)
                    }
                    drawPath(p, AppColors.SummaryTeal, style = Stroke(2f * density))
                }

                // 3. Relationships with arrowheads
                for (c in layout.relationshipCurves) {
                    val p = Path().apply { moveTo(c.x0, c.y0); cubicTo(c.cx1, c.cy1, c.cx2, c.cy2, c.x3, c.y3) }
                    drawPath(p, AppColors.CramOrange, style = Stroke(1.8f * density, pathEffect = if (c.snapped) dashEffect else null))
                    val angle = atan2((c.y3 - c.cy2).toDouble(), (c.x3 - c.cx2).toDouble())
                    val head = 9f * density
                    val arrow = Path().apply {
                        moveTo(c.x3, c.y3)
                        lineTo(c.x3 - head * cos(angle - 0.42).toFloat(), c.y3 - head * sin(angle - 0.42).toFloat())
                        lineTo(c.x3 - head * cos(angle + 0.42).toFloat(), c.y3 - head * sin(angle + 0.42).toFloat())
                        close()
                    }
                    drawPath(arrow, AppColors.CramOrange)
                }

                // 4. Nodes, full multiline rich text / recall masks, and badges
                for (box in layout.nodeBoxes.values) {
                    if (box.x + box.width < vMinX || box.x > vMaxX || box.y + box.height < vMinY || box.y > vMaxY) continue
                    val node = index.nodesById[box.nodeId] ?: continue
                    val isRoot = box.depth == 0 && node.nodeRole != "summary_root"
                    val isSummary = node.nodeRole == "summary_root"
                    val isFocused = box.nodeId == focusNodeId
                    val corner = CornerRadius((if (isRoot) 12f else if (isSummary) 10f else 8f) * density)
                    val fill = if (isRoot) rootBg else if (isSummary) AppColors.SummaryTeal.copy(alpha = if (isDark) 0.22f else 0.12f) else nodeBg
                    drawRoundRect(fill, Offset(box.x, box.y), Size(box.width, box.height), corner)
                    val strokeColor = when {
                        isFocused -> Color(0xFF2563EB)
                        isSummary -> AppColors.SummaryTeal
                        node.isRecall == 1 -> AppColors.RecallPurple
                        else -> if (isDark) Color(0xFF475569) else Color(0xFFCBD5E1)
                    }
                    if (!isRoot || isFocused) {
                        drawRoundRect(strokeColor, Offset(box.x, box.y), Size(box.width, box.height), corner, style = Stroke((if (isFocused) 2.6f else 1.2f) * density))
                    }

                    if (lod >= 1) {
                        val m = getOrMeasureNode(node, box.depth)
                        val masked = maskMode != ReadMaskMode.OFF && node.isRecall == 1 && box.nodeId !in revealedIds
                        if (masked && maskMode == ReadMaskMode.CLOZE_BOLD && m.hasBold) {
                            val cl = clozeCache.getOrPut(node.id) {
                                val paras = RichTextParser.parse(node.contentJson)
                                val ann = buildRichAnnotatedString(paras, true, false, isDark, if (isRoot) Color.White else textColor)
                                textMeasurer.measure(ann, style = m.layoutResult.layoutInput.style, constraints = m.layoutResult.layoutInput.constraints)
                            }
                            drawText(cl, topLeft = Offset(box.x + m.padX, box.y + (box.height - cl.size.height) / 2f))
                        } else if (masked) {
                            val mx = box.x + 6f * density; val my = box.y + 4f * density
                            val mw = max(20f * density, box.width - 12f * density); val mh = max(16f * density, box.height - 8f * density)
                            drawRoundRect(if (isDark) Color(0xFF2E1065) else Color(0xFFEDE9FE), Offset(mx, my), Size(mw, mh), CornerRadius(6f * density))
                            drawRoundRect(AppColors.RecallPurple, Offset(mx, my), Size(mw, mh), CornerRadius(6f * density), style = Stroke(1f * density, pathEffect = dashEffect))
                            val ml = textMeasurer.measure("轻点揭示", TextStyle(color = if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple, fontSize = 11.sp, fontWeight = FontWeight.Bold))
                            drawText(ml, topLeft = Offset(mx + (mw - ml.size.width) / 2f, my + (mh - ml.size.height) / 2f))
                        } else {
                            drawText(m.layoutResult, topLeft = Offset(box.x + m.padX, box.y + (box.height - m.layoutResult.size.height) / 2f))
                        }
                    }

                    if (lod >= 2) {
                        val dotR = 3.5f * density
                        val mColor = when (node.mastery) { 1 -> AppColors.MasteryRed; 2 -> AppColors.MasteryAmber; 3 -> AppColors.MasteryGreen; else -> null }
                        if (mColor != null) drawCircle(mColor, dotR, Offset(box.x + 6f * density, box.y + 6f * density))
                        if (node.isRecall == 1) drawCircle(AppColors.RecallPurple, 3f * density, Offset(box.x + 6f * density, box.y + box.height - 6f * density))
                        if (box.isCollapsed && box.hiddenDescendantCount > 0) {
                            val cx = if (box.direction == 1) box.x + box.width + 10f * density else box.x - 10f * density
                            val cy = box.y + box.height / 2f
                            val cl = textMeasurer.measure("${box.hiddenDescendantCount}", TextStyle(color = Color.White, fontSize = 9.5.sp, fontWeight = FontWeight.Bold))
                            val bw = max(18f * density, cl.size.width + 8f * density); val bh = 16f * density
                            drawRoundRect(Color(0xFF334155), Offset(cx - bw / 2f, cy - bh / 2f), Size(bw, bh), CornerRadius(8f * density))
                            drawText(cl, topLeft = Offset(cx - cl.size.width / 2f, cy - cl.size.height / 2f))
                        }
                    }
                }
            }
        }

        Row(modifier = Modifier.align(Alignment.BottomEnd).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (focusNodeId != null) { FilledTonalButton(onClick = { onLocateInOutline(focusNodeId) }) { Text("回大纲") } }
            FilledTonalButton(onClick = { fitAll() }) { Text("适配全图") }
        }
    }
}
