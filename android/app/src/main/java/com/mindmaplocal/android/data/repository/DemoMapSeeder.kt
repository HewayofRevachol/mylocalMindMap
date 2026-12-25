package com.mindmaplocal.android.data.repository

import com.mindmaplocal.android.core.model.BoundaryModel
import com.mindmaplocal.android.core.model.MapMeta
import com.mindmaplocal.android.core.model.NodeLinkModel
import com.mindmaplocal.android.core.model.NodeModel
import com.mindmaplocal.android.core.model.SRSCardModel
import com.mindmaplocal.android.core.model.SummaryModel
import com.mindmaplocal.android.data.local.MindMapDao
import com.mindmaplocal.android.data.local.toDb

suspend fun seedOfflineDemoMap(dao: MindMapDao) {
    val now = System.currentTimeMillis()
    val mapId = "demo-local-os"
    val map = MapMeta(mapId, "演示导图：操作系统核心考点", "d-root", "logic_right", 1L, now, now)
    val nodes = listOf(
        NodeModel("d-root", mapId, null, "normal", null, 0.0, """[{"runs":[{"text":"操作系统核心考点"}]}]""", 0, 0, 0, "{}", now),
        NodeModel("d-p1", mapId, "d-root", "normal", "right", 1024.0, """[{"runs":[{"text":"进程与死锁"}]}]""", 0, 0, 0, "{}", now),
        NodeModel("d-c1", mapId, "d-p1", "normal", null, 1024.0, """[{"runs":[{"text":"死锁四条件之一："},{"text":"互斥条件","bold":true,"highlight":"#fef08a"},{"text":"（资源独占）"}]}]""", 0, 1, 1, "{}", now),
        NodeModel("d-c2", mapId, "d-p1", "normal", null, 2048.0, """[{"runs":[{"text":"死锁四条件之二："},{"text":"占有并等待","bold":true}]}]""", 0, 1, 2, "{}", now),
        NodeModel("d-c3", mapId, "d-p1", "normal", null, 3072.0, """[{"runs":[{"text":"死锁四条件之三："},{"text":"非抢占（不可剥夺）","bold":true}]}]""", 0, 1, 0, "{}", now),
        NodeModel("d-c4", mapId, "d-p1", "normal", null, 4096.0, """[{"runs":[{"text":"死锁四条件之四："},{"text":"循环等待","bold":true}]}]""", 0, 1, 3, "{}", now),
        NodeModel("d-sum1", mapId, null, "summary_root", null, 0.0, """[{"runs":[{"text":"破坏任意一个条件即可"},{"text":"预防死锁","bold":true}]}]""", 0, 1, 0, "{}", now),
        NodeModel("d-p2", mapId, "d-root", "normal", "right", 2048.0, """[{"runs":[{"text":"内存管理"}]}]""", 0, 0, 0, "{}", now),
        NodeModel("d-m1", mapId, "d-p2", "normal", null, 1024.0, """[{"runs":[{"text":"快表 TLB 利用 "},{"text":"局部性原理","bold":true},{"text":" 加速页表地址转换"}]}]""", 0, 1, 0, "{}", now),
        NodeModel("d-m2", mapId, "d-p2", "normal", null, 2048.0, """[{"runs":[{"text":"LRU 置换算法：淘汰"},{"text":"最近最久未使用","bold":true},{"text":"页面"}]}]""", 0, 1, 0, "{}", now)
    )
    val boundaries = listOf(BoundaryModel("d-b1", mapId, "d-p1", "d-c1", "d-c4", "高频必背"))
    val summaries = listOf(SummaryModel("d-s1", mapId, "d-p1", "d-c1", "d-c4", "d-sum1"))
    val links = listOf(NodeLinkModel("d-lk1", mapId, "d-c1", "d-m1", "均涉及资源调度", now))
    val cards = nodes.filter { it.isRecall == 1 }.map { SRSCardModel(it.id, mapId, 0, 0, now) }

    dao.replaceMapData(
        map = map.toDb("demo-v1"),
        nodes = nodes.map { it.toDb() },
        boundaries = boundaries.map { it.toDb() },
        summaries = summaries.map { it.toDb() },
        relationships = emptyList(),
        nodeLinks = links.map { it.toDb() },
        cards = cards.map { it.toDb() },
        revlogs = emptyList(),
        tombstones = emptyList()
    )
}
