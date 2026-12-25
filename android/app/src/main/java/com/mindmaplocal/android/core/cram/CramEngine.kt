package com.mindmaplocal.android.core.cram

import com.mindmaplocal.android.core.index.MapDocumentIndex

enum class CramMaskStyle { FULL, CLOZE_BOLD }

data class CramItemStat(
    val streak: Int = 0,
    val missed: Int = 0,
    val attempts: Int = 0
)

data class CramGroup(
    val parentId: String,
    val itemNodeIds: List<String>,
    val lapses: Int = 0,
    val attempts: Int = 0
)

data class CramUndoSnapshot(
    val activeQueue: List<CramGroup>,
    val backlog: List<CramGroup>,
    val mastered: List<CramGroup>,
    val itemStats: Map<String, CramItemStat>
)

data class CramProgressSummary(
    val masteredItems: Int,
    val weakItems: Int,
    val totalItems: Int
)

data class CramSessionState(
    val active: Boolean = false,
    val scopeLabel: String = "全图",
    val targetStreak: Int = 2,
    val maskStyle: CramMaskStyle = CramMaskStyle.FULL,
    val workingSetSize: Int = 4,
    val activeQueue: List<CramGroup> = emptyList(),
    val backlog: List<CramGroup> = emptyList(),
    val mastered: List<CramGroup> = emptyList(),
    val itemStats: Map<String, CramItemStat> = emptyMap(),
    val revealedItemIds: Set<String> = emptySet(),
    val markedWrongIds: Set<String> = emptySet(),
    val lastRevealedItemId: String? = null,
    val hintActive: Boolean = false,
    val totalGroups: Int = 0,
    val totalItems: Int = 0,
    val startedAtMs: Long = 0L,
    val undoStack: List<CramUndoSnapshot> = emptyList()
) {
    val currentGroup: CramGroup? get() = activeQueue.firstOrNull()

    fun isItemMastered(nodeId: String): Boolean {
        val st = itemStats[nodeId] ?: return false
        return st.streak >= targetStreak
    }

    fun getActiveTestItemIds(group: CramGroup? = currentGroup): List<String> {
        if (group == null) return emptyList()
        val pending = group.itemNodeIds.filter { !isItemMastered(it) }
        return pending.ifEmpty { group.itemNodeIds }
    }

    fun isCurrentGroupFullyRevealed(): Boolean {
        val cur = currentGroup ?: return false
        return getActiveTestItemIds(cur).all { it in revealedItemIds }
    }

    fun progressSummary(): CramProgressSummary {
        var masteredCount = 0
        var weakCount = 0
        for (st in itemStats.values) {
            if (st.streak >= targetStreak) masteredCount++
            else if (st.missed > 0) weakCount++
        }
        return CramProgressSummary(masteredCount, weakCount, totalItems)
    }
}

object CramEngine {
    fun buildGroups(
        index: MapDocumentIndex,
        scopeNodeIds: List<String> = emptyList(),
        shuffled: Boolean = false
    ): List<CramGroup> {
        val rankMap = if (scopeNodeIds.size > 1) index.computeDfsOrder() else null
        val roots = if (scopeNodeIds.isNotEmpty()) {
            scopeNodeIds.sortedBy { rankMap?.get(it) ?: Int.MAX_VALUE }
        } else {
            listOf(index.map.rootId)
        }

        val anyRecallMemo = HashMap<String, Boolean>()
        val visitingRecall = HashSet<String>()
        fun hasAnyRecall(id: String): Boolean {
            anyRecallMemo[id]?.let { return it }
            if (!visitingRecall.add(id)) return false
            val n = index.nodesById[id]
            if (n == null) {
                visitingRecall.remove(id)
                return false
            }
            var found = n.isRecall == 1
            if (!found) {
                for (ch in index.childrenByParent[id].orEmpty()) {
                    if (hasAnyRecall(ch.id)) { found = true; break }
                }
            }
            if (!found) {
                for (sum in index.summariesByParent[id].orEmpty()) {
                    if (hasAnyRecall(sum.summaryRootId)) { found = true; break }
                }
            }
            visitingRecall.remove(id)
            anyRecallMemo[id] = found
            return found
        }

        fun hasRecallDescendant(id: String): Boolean {
            if (index.childrenByParent[id].orEmpty().any { hasAnyRecall(it.id) }) return true
            if (index.summariesByParent[id].orEmpty().any { hasAnyRecall(it.summaryRootId) }) return true
            return false
        }

        val visited = HashSet<String>()
        val groups = mutableListOf<CramGroup>()
        fun pushGroup(parentId: String, itemIds: List<String>) {
            if (itemIds.isNotEmpty()) groups.add(CramGroup(parentId, itemIds.toList()))
        }

        lateinit var traverseChildren: (String) -> Unit
        fun visitSummaryRoot(ownerParentId: String, srid: String) {
            if (!visited.add(srid)) return
            val sn = index.nodesById[srid] ?: return
            if (sn.isRecall == 1) pushGroup(ownerParentId, listOf(srid))
            if (hasRecallDescendant(srid)) traverseChildren(srid)
        }

        traverseChildren = { parentId ->
            val children = index.getOrderedChildren(parentId)
            val (afterChild, trailing) = index.getSummariesByEndIndex(parentId, children)
            val pending = mutableListOf<String>()
            fun flush() {
                if (pending.isNotEmpty()) {
                    pushGroup(parentId, pending)
                    pending.clear()
                }
            }
            children.forEachIndexed { idx, ch ->
                if (visited.add(ch.id)) {
                    val childHasDesc = hasRecallDescendant(ch.id)
                    if (ch.isRecall == 1) {
                        pending.add(ch.id)
                        if (childHasDesc) { flush(); traverseChildren(ch.id) }
                    } else if (childHasDesc) {
                        flush(); traverseChildren(ch.id)
                    }
                }
                val ending = afterChild[idx]
                if (!ending.isNullOrEmpty()) {
                    flush()
                    ending.forEach { visitSummaryRoot(parentId, it) }
                }
            }
            flush()
            trailing.forEach { visitSummaryRoot(parentId, it) }
        }

        for (r in roots) {
            if (!visited.add(r)) continue
            val rn = index.nodesById[r] ?: continue
            if (rn.isRecall == 1) {
                val stemId = rn.parentId
                    ?: if (rn.nodeRole == "summary_root") index.summaryByRootId[rn.id]?.parentId else null
                pushGroup(stemId ?: index.map.rootId, listOf(r))
            }
            traverseChildren(r)
        }
        return if (shuffled) groups.shuffled() else groups
    }

    fun startSession(
        groups: List<CramGroup>,
        scopeLabel: String,
        targetStreak: Int = 2,
        maskStyle: CramMaskStyle = CramMaskStyle.FULL,
        nowMs: Long = System.currentTimeMillis()
    ): CramSessionState {
        val workingSetSize = 4
        val stats = LinkedHashMap<String, CramItemStat>()
        for (g in groups) {
            for (id in g.itemNodeIds) stats.putIfAbsent(id, CramItemStat())
        }
        return CramSessionState(
            active = true,
            scopeLabel = scopeLabel,
            targetStreak = targetStreak,
            maskStyle = maskStyle,
            workingSetSize = workingSetSize,
            activeQueue = groups.take(workingSetSize),
            backlog = groups.drop(workingSetSize),
            mastered = emptyList(),
            itemStats = stats,
            totalGroups = groups.size,
            totalItems = stats.size,
            startedAtMs = nowMs
        )
    }

    fun revealNext(state: CramSessionState): CramSessionState {
        val nextId = state.getActiveTestItemIds().firstOrNull { it !in state.revealedItemIds } ?: return state
        return state.copy(
            revealedItemIds = state.revealedItemIds + nextId,
            lastRevealedItemId = nextId
        )
    }

    fun revealAll(state: CramSessionState): CramSessionState {
        val activeIds = state.getActiveTestItemIds()
        if (activeIds.isEmpty()) return state
        return state.copy(
            revealedItemIds = state.revealedItemIds + activeIds,
            lastRevealedItemId = activeIds.last()
        )
    }

    fun toggleItemWrong(state: CramSessionState, nodeId: String?): CramSessionState {
        if (nodeId == null) return state
        val cur = state.currentGroup ?: return state
        if (nodeId !in cur.itemNodeIds || state.isItemMastered(nodeId)) return state
        if (nodeId !in state.revealedItemIds) {
            return state.copy(
                revealedItemIds = state.revealedItemIds + nodeId,
                lastRevealedItemId = nodeId
            )
        }
        val nextWrong = if (nodeId in state.markedWrongIds) state.markedWrongIds - nodeId else state.markedWrongIds + nodeId
        return state.copy(markedWrongIds = nextWrong, lastRevealedItemId = nodeId)
    }

    fun rateCurrentGroup(state: CramSessionState, rating: Int): CramSessionState {
        val cur = state.currentGroup ?: return state
        val snapshot = CramUndoSnapshot(
            activeQueue = state.activeQueue,
            backlog = state.backlog,
            mastered = state.mastered,
            itemStats = state.itemStats
        )
        val nextUndo = (state.undoStack + snapshot).takeLast(40)
        val activeIds = state.getActiveTestItemIds(cur)
        val nextQueue = state.activeQueue.drop(1).toMutableList()
        val nextBacklog = state.backlog.toMutableList()
        val nextMastered = state.mastered.toMutableList()
        val nextStats = state.itemStats.toMutableMap()

        var hadMiss = false
        for (id in activeIds) {
            val prev = nextStats[id] ?: CramItemStat()
            val updated = when {
                rating == 1 || id in state.markedWrongIds -> {
                    hadMiss = true
                    prev.copy(streak = 0, missed = prev.missed + 1, attempts = prev.attempts + 1)
                }
                rating == 3 -> prev.copy(streak = prev.streak + 1, attempts = prev.attempts + 1)
                else -> prev.copy(attempts = prev.attempts + 1)
            }
            nextStats[id] = updated
        }

        val updatedGroup = cur.copy(
            attempts = cur.attempts + 1,
            lapses = if (hadMiss) cur.lapses + 1 else cur.lapses
        )
        val allMastered = updatedGroup.itemNodeIds.all { (nextStats[it]?.streak ?: 0) >= state.targetStreak }
        when {
            allMastered -> {
                nextMastered.add(updatedGroup)
                while (nextQueue.size < state.workingSetSize && nextBacklog.isNotEmpty()) {
                    nextQueue.add(nextBacklog.removeAt(0))
                }
            }
            hadMiss || rating == 1 -> {
                val idx = minOf(2, nextQueue.size)
                nextQueue.add(idx, updatedGroup)
            }
            rating == 2 -> {
                val idx = minOf(3, nextQueue.size)
                nextQueue.add(idx, updatedGroup)
            }
            else -> {
                if (nextQueue.isEmpty() && nextBacklog.isNotEmpty()) {
                    nextQueue.add(nextBacklog.removeAt(0))
                }
                nextQueue.add(updatedGroup)
            }
        }

        return state.copy(
            activeQueue = nextQueue,
            backlog = nextBacklog,
            mastered = nextMastered,
            itemStats = nextStats,
            revealedItemIds = emptySet(),
            markedWrongIds = emptySet(),
            lastRevealedItemId = null,
            hintActive = false,
            undoStack = nextUndo
        )
    }

    fun undo(state: CramSessionState): CramSessionState {
        val prev = state.undoStack.lastOrNull() ?: return state
        return state.copy(
            activeQueue = prev.activeQueue,
            backlog = prev.backlog,
            mastered = prev.mastered,
            itemStats = prev.itemStats,
            revealedItemIds = emptySet(),
            markedWrongIds = emptySet(),
            lastRevealedItemId = null,
            hintActive = false,
            undoStack = state.undoStack.dropLast(1)
        )
    }

    fun restartWeakGroups(state: CramSessionState, nowMs: Long = System.currentTimeMillis()): CramSessionState {
        val weak = state.mastered.filter { it.lapses > 0 }.map { it.copy(lapses = 0, attempts = 0) }
        if (weak.isEmpty()) return state
        return startSession(weak, "易错题组重刷", state.targetStreak, state.maskStyle, nowMs)
    }
}
