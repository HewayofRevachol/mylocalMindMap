package com.mindmaplocal.android.core

import com.mindmaplocal.android.core.cram.CramEngine
import com.mindmaplocal.android.core.index.MapDocumentIndex
import com.mindmaplocal.android.core.layout.MindMapLayoutEngine
import com.mindmaplocal.android.core.model.BoundaryModel
import com.mindmaplocal.android.core.model.MapMeta
import com.mindmaplocal.android.core.model.MapSnapshot
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.model.SummaryModel
import com.mindmaplocal.android.core.richtext.RichTextParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreEnginesTest {
    private fun sampleSnapshot(): MapSnapshot {
        val m = MapMeta(id = "m1", title = "操作系统", rootId = "root", layoutType = "logic_right")
        val nodes = listOf(
            NodeModel(id = "root", mapId = "m1", parentId = null, sortOrder = 0.0, contentJson = """[{"runs":[{"text":"操作系统"}]}]"""),
            NodeModel(id = "p1", mapId = "m1", parentId = "root", sortOrder = 1024.0, contentJson = """[{"runs":[{"text":"死锁四个必要条件"}]}]"""),
            NodeModel(id = "c1", mapId = "m1", parentId = "p1", sortOrder = 1024.0, contentJson = """[{"runs":[{"text":"互斥","bold":true},{"text":"条件"}]}]""", isRecall = 1),
            NodeModel(id = "c2", mapId = "m1", parentId = "p1", sortOrder = 2048.0, contentJson = """[{"runs":[{"text":"占有并等待","bold":true}]}]""", isRecall = 1),
            NodeModel(id = "s1", mapId = "m1", parentId = null, nodeRole = "summary_root", sortOrder = 0.0, contentJson = """[{"runs":[{"text":"缺一不可"}]}]""", isRecall = 1)
        )
        return MapSnapshot(
            map = m,
            nodes = nodes,
            boundaries = listOf(BoundaryModel("b1", "m1", "p1", "c1", "c2", "核心考点")),
            summaries = listOf(SummaryModel("sum1", "m1", "p1", "c1", "c2", "s1"))
        )
    }

    @Test
    fun richTextOutlineAndLayoutWorkConsistently() {
        val snap = sampleSnapshot()
        val paras = RichTextParser.parse(snap.nodes[2].contentJson)
        assertEquals("互斥条件", RichTextParser.toPlainText(snap.nodes[2].contentJson))
        assertTrue(RichTextParser.hasBoldText(paras))

        val index = MapDocumentIndex(snap)
        val rows = index.buildOutlineRows()
        assertEquals(5, rows.size)
        assertEquals(listOf("核心考点"), rows[2].boundaryStartLabels)
        assertTrue(rows[4].isSummaryRoot)

        val layout = MindMapLayoutEngine.compute(index)
        assertEquals(5, layout.nodeBoxes.size)
        assertEquals(1, layout.boundaries.size)
        assertEquals(1, layout.summaryBrackets.size)
    }

    @Test
    fun cramEngineTracksWeakItemsAndUndo() {
        val index = MapDocumentIndex(sampleSnapshot())
        val groups = CramEngine.buildGroups(index)
        assertEquals(2, groups.size)
        assertEquals(listOf("c1", "c2"), groups[0].itemNodeIds)
        assertEquals(listOf("s1"), groups[1].itemNodeIds)

        var st = CramEngine.startSession(groups, "全图", targetStreak = 2)
        st = CramEngine.revealAll(st)
        st = CramEngine.toggleItemWrong(st, "c2")
        st = CramEngine.rateCurrentGroup(st, 3)
        assertEquals(1, st.itemStats["c1"]?.streak)
        assertEquals(0, st.itemStats["c2"]?.streak)
        assertEquals(1, st.itemStats["c2"]?.missed)

        val undone = CramEngine.undo(st)
        assertEquals(0, undone.itemStats["c1"]?.streak)
        assertEquals(0, undone.itemStats["c2"]?.missed)
    }
}
