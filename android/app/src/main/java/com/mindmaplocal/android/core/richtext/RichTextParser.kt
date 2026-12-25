package com.mindmaplocal.android.core.richtext

import com.mindmaplocal.android.core.model.Paragraph
import com.mindmaplocal.android.core.model.TextRun
import kotlinx.serialization.json.Json

object RichTextParser {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    fun parse(contentJson: String): List<Paragraph> {
        if (contentJson.isBlank()) return listOf(Paragraph(listOf(TextRun(""))))
        return try {
            val parsed = json.decodeFromString<List<Paragraph>>(contentJson)
            if (parsed.isEmpty()) listOf(Paragraph(listOf(TextRun("")))) else parsed
        } catch (_: Exception) {
            listOf(Paragraph(listOf(TextRun(contentJson))))
        }
    }

    fun toPlainText(contentJson: String): String {
        val paras = parse(contentJson)
        return paras.joinToString("\n") { p ->
            p.runs.joinToString("") { it.text }
        }
    }

    fun toSingleLinePreview(contentJson: String, maxChars: Int = 80): String {
        val plain = toPlainText(contentJson).replace('\n', ' ').trim()
        return if (plain.length <= maxChars) plain else plain.take(maxChars) + "…"
    }

    fun hasBoldText(paragraphs: List<Paragraph>): Boolean {
        return paragraphs.any { p -> p.runs.any { it.bold && it.text.isNotBlank() } }
    }
}
