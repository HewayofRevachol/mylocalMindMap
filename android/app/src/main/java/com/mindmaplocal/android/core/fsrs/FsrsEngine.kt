package com.mindmaplocal.android.core.fsrs

import com.mindmaplocal.android.core.model.SRSCardModel
import com.mindmaplocal.android.core.model.SRSRevlogModel
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

enum class FsrsState(val code: Int) {
    NEW(0), LEARNING(1), REVIEW(2), RELEARNING(3);
    companion object {
        fun fromCode(code: Int): FsrsState = entries.firstOrNull { it.code == code } ?: NEW
    }
}

enum class FsrsRating(val code: Int, val label: String) {
    AGAIN(1, "重来"), HARD(2, "困难"), GOOD(3, "良好"), EASY(4, "简单");
    companion object {
        fun fromCode(code: Int): FsrsRating = entries.firstOrNull { it.code == code } ?: GOOD
    }
}

data class RatingPreview(
    val rating: FsrsRating,
    val dueMs: Long,
    val intervalLabel: String
)

data class FsrsScheduleOutcome(
    val card: SRSCardModel,
    val logState: Int,
    val logElapsedDays: Long,
    val logScheduledDays: Long
)

/**
 * Exact Kotlin port of github.com/open-spaced-repetition/go-fsrs v1.2.1 (DefaultParam).
 */
class FsrsEngine {
    private val requestRetention = 0.9
    private val maximumInterval = 36500.0
    private val w = doubleArrayOf(
        0.5701, 1.4436, 4.1386, 10.9355, 5.1443, 1.2006, 0.8627, 0.0362,
        1.629, 0.1342, 1.0166, 2.1174, 0.0839, 0.3204, 1.4676, 0.219, 2.8237
    )
    private val decay = -0.5
    private val factor = 0.9.pow(1.0 / decay) - 1.0

    private fun goRound(x: Double): Double = if (x >= 0.0) floor(x + 0.5) else ceil(x - 0.5)

    fun repeat(card: SRSCardModel, nowMs: Long): Map<FsrsRating, FsrsScheduleOutcome> {
        val origState = FsrsState.fromCode(card.state)
        val elapsedDays = if (origState == FsrsState.NEW || card.lastReview == null || card.lastReview <= 0L) {
            0L
        } else {
            val diffMs = nowMs - card.lastReview
            ((diffMs / 3_600_000L) / 24L).coerceAtLeast(0L)
        }
        val base = card.copy(
            elapsedDays = elapsedDays,
            lastReview = nowMs,
            reps = card.reps + 1L
        )
        var again = base
        var hard = base
        var good = base
        var easy = base

        when (origState) {
            FsrsState.NEW -> {
                again = again.copy(state = FsrsState.LEARNING.code)
                hard = hard.copy(state = FsrsState.LEARNING.code)
                good = good.copy(state = FsrsState.LEARNING.code)
                easy = easy.copy(state = FsrsState.REVIEW.code)
            }
            FsrsState.LEARNING, FsrsState.RELEARNING -> {
                again = again.copy(state = origState.code)
                hard = hard.copy(state = origState.code)
                good = good.copy(state = FsrsState.REVIEW.code)
                easy = easy.copy(state = FsrsState.REVIEW.code)
            }
            FsrsState.REVIEW -> {
                again = again.copy(state = FsrsState.RELEARNING.code, lapses = base.lapses + 1L)
                hard = hard.copy(state = FsrsState.REVIEW.code)
                good = good.copy(state = FsrsState.REVIEW.code)
                easy = easy.copy(state = FsrsState.REVIEW.code)
            }
        }

        when (origState) {
            FsrsState.NEW -> {
                again = again.copy(
                    difficulty = initDifficulty(FsrsRating.AGAIN),
                    stability = initStability(FsrsRating.AGAIN),
                    due = nowMs + 1 * 60_000L
                )
                hard = hard.copy(
                    difficulty = initDifficulty(FsrsRating.HARD),
                    stability = initStability(FsrsRating.HARD),
                    due = nowMs + 5 * 60_000L
                )
                good = good.copy(
                    difficulty = initDifficulty(FsrsRating.GOOD),
                    stability = initStability(FsrsRating.GOOD),
                    due = nowMs + 10 * 60_000L
                )
                val easyS = initStability(FsrsRating.EASY)
                val easyInt = nextInterval(easyS)
                easy = easy.copy(
                    difficulty = initDifficulty(FsrsRating.EASY),
                    stability = easyS,
                    scheduledDays = easyInt.toLong(),
                    due = nowMs + easyInt.toLong() * 86_400_000L
                )
            }
            FsrsState.LEARNING, FsrsState.RELEARNING -> {
                val goodInt = nextInterval(good.stability)
                val easyInt = max(nextInterval(easy.stability), goodInt + 1.0)
                again = again.copy(scheduledDays = 0L, due = nowMs + 5 * 60_000L)
                hard = hard.copy(scheduledDays = 0L, due = nowMs + 10 * 60_000L)
                good = good.copy(scheduledDays = goodInt.toLong(), due = nowMs + goodInt.toLong() * 86_400_000L)
                easy = easy.copy(scheduledDays = easyInt.toLong(), due = nowMs + easyInt.toLong() * 86_400_000L)
            }
            FsrsState.REVIEW -> {
                val eDays = base.elapsedDays.toDouble()
                val lastD = base.difficulty
                val lastS = base.stability
                val r = forgettingCurve(eDays, lastS)

                val againS = nextForgetStability(lastD, lastS, r)
                val hardS = nextRecallStability(lastD, lastS, r, FsrsRating.HARD)
                val goodS = nextRecallStability(lastD, lastS, r, FsrsRating.GOOD)
                val easyS = nextRecallStability(lastD, lastS, r, FsrsRating.EASY)

                var hardInt = nextInterval(hardS)
                var goodInt = nextInterval(goodS)
                hardInt = min(hardInt, goodInt)
                goodInt = max(goodInt, hardInt + 1.0)
                val easyInt = max(nextInterval(easyS), goodInt + 1.0)

                again = again.copy(
                    difficulty = nextDifficulty(lastD, FsrsRating.AGAIN),
                    stability = againS,
                    scheduledDays = 0L,
                    due = nowMs + 5 * 60_000L
                )
                hard = hard.copy(
                    difficulty = nextDifficulty(lastD, FsrsRating.HARD),
                    stability = hardS,
                    scheduledDays = hardInt.toLong(),
                    due = if (hardInt > 0.0) nowMs + hardInt.toLong() * 86_400_000L else nowMs + 10 * 60_000L
                )
                good = good.copy(
                    difficulty = nextDifficulty(lastD, FsrsRating.GOOD),
                    stability = goodS,
                    scheduledDays = goodInt.toLong(),
                    due = nowMs + goodInt.toLong() * 86_400_000L
                )
                easy = easy.copy(
                    difficulty = nextDifficulty(lastD, FsrsRating.EASY),
                    stability = easyS,
                    scheduledDays = easyInt.toLong(),
                    due = nowMs + easyInt.toLong() * 86_400_000L
                )
            }
        }

        return mapOf(
            FsrsRating.AGAIN to FsrsScheduleOutcome(again, origState.code, base.elapsedDays, again.scheduledDays),
            FsrsRating.HARD to FsrsScheduleOutcome(hard, origState.code, base.elapsedDays, hard.scheduledDays),
            FsrsRating.GOOD to FsrsScheduleOutcome(good, origState.code, base.elapsedDays, good.scheduledDays),
            FsrsRating.EASY to FsrsScheduleOutcome(easy, origState.code, base.elapsedDays, easy.scheduledDays)
        )
    }

    fun buildPreviews(card: SRSCardModel, nowMs: Long): List<RatingPreview> {
        val sched = repeat(card, nowMs)
        return FsrsRating.entries.map { r ->
            val due = sched.getValue(r).card.due
            RatingPreview(rating = r, dueMs = due, intervalLabel = formatInterval(due - nowMs))
        }
    }

    fun replayFromLogs(nodeId: String, mapId: String, fallbackDueMs: Long, logs: List<SRSRevlogModel>): SRSCardModel {
        if (logs.isEmpty()) {
            return SRSCardModel(nodeId = nodeId, mapId = mapId, state = FsrsState.NEW.code, due = fallbackDueMs)
        }
        val sorted = logs.sortedWith(compareBy<SRSRevlogModel> { it.reviewTime }.thenBy { it.id })
        var card = SRSCardModel(nodeId = nodeId, mapId = mapId, state = FsrsState.NEW.code, due = sorted.first().reviewTime)
        for (lg in sorted) {
            if (lg.rating !in 1..4) continue
            card = repeat(card, lg.reviewTime).getValue(FsrsRating.fromCode(lg.rating)).card
        }
        return card
    }

    private fun forgettingCurve(elapsedDays: Double, stability: Double): Double =
        (1.0 + factor * elapsedDays / stability).pow(decay)

    private fun initStability(r: FsrsRating): Double = max(w[r.code - 1], 0.1)

    private fun initDifficulty(r: FsrsRating): Double = constrainDifficulty(w[4] - w[5] * (r.code - 3))

    private fun constrainDifficulty(d: Double): Double = min(max(d, 1.0), 10.0)

    private fun nextInterval(s: Double): Double {
        val raw = s / factor * (requestRetention.pow(1.0 / decay) - 1.0)
        return max(min(goRound(raw), maximumInterval), 1.0)
    }

    private fun nextDifficulty(d: Double, r: FsrsRating): Double {
        val nextD = d - w[6] * (r.code - 3)
        return constrainDifficulty(w[7] * w[4] + (1.0 - w[7]) * nextD)
    }

    private fun nextRecallStability(d: Double, s: Double, r: Double, rating: FsrsRating): Double {
        val hardPenalty = if (rating == FsrsRating.HARD) w[15] else 1.0
        val easyBonus = if (rating == FsrsRating.EASY) w[16] else 1.0
        return s * (1.0 + exp(w[8]) * (11.0 - d) * s.pow(-w[9]) * (exp((1.0 - r) * w[10]) - 1.0) * hardPenalty * easyBonus)
    }

    private fun nextForgetStability(d: Double, s: Double, r: Double): Double =
        w[11] * d.pow(-w[12]) * ((s + 1.0).pow(w[13]) - 1.0) * exp((1.0 - r) * w[14])

    companion object {
        fun formatInterval(durationMs: Long): String {
            if (durationMs < 60_000L) return "<1分钟"
            if (durationMs < 3_600_000L) return "${floor(durationMs / 60_000.0 + 0.5).toInt()}分钟"
            if (durationMs < 86_400_000L) return "${floor(durationMs / 3_600_000.0 + 0.5).toInt()}小时"
            val days = floor(durationMs / 86_400_000.0 + 0.5).toInt()
            if (days < 30) return "${days}天"
            if (days < 365) return String.format(java.util.Locale.US, "%.1f个月", days / 30.0)
            return String.format(java.util.Locale.US, "%.1f年", days / 365.0)
        }
    }
}
