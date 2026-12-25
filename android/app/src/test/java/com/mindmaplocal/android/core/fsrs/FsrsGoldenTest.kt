package com.mindmaplocal.android.core.fsrs

import com.mindmaplocal.android.core.model.SRSCardModel
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

@Serializable
private data class GoldenStep(
    val rating: Int,
    @SerialName("offset_sec") val offsetSec: Long,
    val state: Int,
    @SerialName("due_ms") val dueMs: Long,
    val stability: Double,
    val difficulty: Double,
    @SerialName("elapsed_days") val elapsedDays: Long,
    @SerialName("scheduled_days") val scheduledDays: Long,
    val reps: Long,
    val lapses: Long
)

@Serializable
private data class GoldenSequence(
    val name: String,
    @SerialName("base_ms") val baseMs: Long,
    val steps: List<GoldenStep>
)

class FsrsGoldenTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun matchesGoFsrsV121GoldenVectorsExactly() {
        val stream = javaClass.classLoader?.getResourceAsStream("fsrs_golden_vectors.json")
        assertNotNull("fsrs_golden_vectors.json resource missing", stream)
        val sequences = json.decodeFromString<List<GoldenSequence>>(stream!!.bufferedReader().readText())
        val engine = FsrsEngine()

        for (seq in sequences) {
            var card = SRSCardModel(nodeId = "n1", mapId = "m1", state = 0, due = seq.baseMs)
            for ((idx, step) in seq.steps.withIndex()) {
                val nowMs = seq.baseMs + step.offsetSec * 1000L
                val out = engine.repeat(card, nowMs).getValue(FsrsRating.fromCode(step.rating))
                card = out.card
                val tag = "${seq.name}[step=$idx, rating=${step.rating}]"
                assertEquals("$tag state", step.state, card.state)
                assertEquals("$tag dueMs", step.dueMs, card.due)
                assertEquals("$tag elapsedDays", step.elapsedDays, card.elapsedDays)
                assertEquals("$tag scheduledDays", step.scheduledDays, card.scheduledDays)
                assertEquals("$tag reps", step.reps, card.reps)
                assertEquals("$tag lapses", step.lapses, card.lapses)
                assertEquals("$tag stability", step.stability, card.stability, 1e-9)
                assertEquals("$tag difficulty", step.difficulty, card.difficulty, 1e-9)
            }
        }
    }
}
