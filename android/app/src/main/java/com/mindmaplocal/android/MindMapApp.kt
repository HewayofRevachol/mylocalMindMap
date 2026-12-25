package com.mindmaplocal.android

import android.app.Application
import com.mindmaplocal.android.core.fsrs.FsrsEngine
import com.mindmaplocal.android.data.local.AppDatabase
import com.mindmaplocal.android.data.local.SyncPrefs
import com.mindmaplocal.android.data.repository.MindMapRepository
import com.mindmaplocal.android.data.sync.LanSyncClient

class MindMapApp : Application() {
    lateinit var repository: MindMapRepository
        private set

    override fun onCreate() {
        super.onCreate()
        val db = AppDatabase.getInstance(this)
        val prefs = SyncPrefs(this)
        val client = LanSyncClient()
        repository = MindMapRepository(db.mindMapDao(), prefs, client, FsrsEngine())
    }
}
