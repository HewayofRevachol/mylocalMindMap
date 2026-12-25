package com.mindmaplocal.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.mindmaplocal.android.core.richtext.RichTextParser
import com.mindmaplocal.android.ui.theme.AppColors

enum class ReadMaskMode { OFF, FULL, CLOZE_BOLD }

@Composable
fun RichNodeText(
    contentJson: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyMedium,
    baseColor: Color = MaterialTheme.colorScheme.onSurface,
    masked: Boolean = false,
    maskMode: ReadMaskMode = ReadMaskMode.FULL,
    hintActive: Boolean = false,
    maskLabel: String = "轻点揭示答案"
) {
    val isDark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val paragraphs = remember(contentJson) { RichTextParser.parse(contentJson) }
    val hasBold = remember(paragraphs) { RichTextParser.hasBoldText(paragraphs) }

    val showClozeFrame = masked && ((maskMode == ReadMaskMode.CLOZE_BOLD || hintActive) && hasBold)
    val showFirstChar = hintActive && maskMode == ReadMaskMode.CLOZE_BOLD && hasBold

    if (masked && !showClozeFrame) {
        val text = if (hintActive) {
            RichTextParser.toSingleLinePreview(contentJson, 6).take(4) + "……"
        } else {
            maskLabel
        }
        Box(
            modifier = modifier
                .background(
                    color = if (isDark) Color(0xFF2E1065).copy(alpha = 0.55f) else Color(0xFFEDE9FE),
                    shape = RoundedCornerShape(8.dp)
                )
                .border(
                    width = 1.dp,
                    color = if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple,
                    shape = RoundedCornerShape(8.dp)
                )
                .padding(horizontal = 12.dp, vertical = 6.dp)
        ) {
            Text(
                text = text,
                style = style,
                color = if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple,
                fontWeight = FontWeight.SemiBold
            )
        }
        return
    }

    val annotated = remember(paragraphs, showClozeFrame, showFirstChar, isDark, baseColor) {
        buildRichAnnotatedString(
            paragraphs = paragraphs,
            showClozeFrame = showClozeFrame,
            showFirstChar = showFirstChar,
            isDark = isDark,
            baseColor = baseColor
        )
    }

    Text(
        text = annotated,
        modifier = modifier,
        style = style,
        color = baseColor
    )
}

fun buildRichAnnotatedString(
    paragraphs: List<com.mindmaplocal.android.core.model.Paragraph>,
    showClozeFrame: Boolean,
    showFirstChar: Boolean,
    isDark: Boolean,
    baseColor: Color
): AnnotatedString = buildAnnotatedString {
    paragraphs.forEachIndexed { pIdx, para ->
        if (pIdx > 0) append('\n')
        for (run in para.runs) {
            if (run.text.isEmpty()) continue
            if (showClozeFrame && run.bold) {
                val trimmed = run.text.trim()
                val blanks = "░".repeat(trimmed.length.coerceIn(2, 8))
                val display = if (showFirstChar && trimmed.isNotEmpty()) {
                    " ${trimmed.first()}${blanks.drop(1)} "
                } else {
                    " $blanks "
                }
                pushStyle(
                    SpanStyle(
                        color = if (isDark) AppColors.RecallPurpleLight else AppColors.RecallPurple,
                        background = if (isDark) Color(0xFF3B1D73) else Color(0xFFEDE9FE),
                        fontWeight = FontWeight.Bold
                    )
                )
                append(display)
                pop()
            } else {
                val decs = buildList {
                    if (run.underline) add(TextDecoration.Underline)
                    if (run.strike) add(TextDecoration.LineThrough)
                }
                val bg = when {
                    run.highlight.isNotBlank() -> if (isDark) AppColors.HighlightDark else AppColors.HighlightLight
                    run.code -> if (isDark) Color(0xFF1E293B) else Color(0xFFF1F5F9)
                    else -> Color.Unspecified
                }
                val fg = when {
                    run.code -> if (isDark) Color(0xFFFDA4AF) else Color(0xFFBE123C)
                    run.highlight.isNotBlank() && !isDark -> Color(0xFF0F172A)
                    else -> baseColor
                }
                pushStyle(
                    SpanStyle(
                        color = fg,
                        background = bg,
                        fontWeight = if (run.bold) FontWeight.Bold else null,
                        fontStyle = if (run.italic) FontStyle.Italic else null,
                        fontFamily = if (run.code) FontFamily.Monospace else null,
                        textDecoration = if (decs.isEmpty()) null else TextDecoration.combine(decs)
                    )
                )
                append(run.text)
                pop()
            }
        }
    }
}
