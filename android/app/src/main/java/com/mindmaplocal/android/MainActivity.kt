package com.mindmaplocal.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.mindmaplocal.android.ui.cram.CramScreen
import com.mindmaplocal.android.ui.home.HomeScreen
import com.mindmaplocal.android.ui.reader.ReaderScreen
import com.mindmaplocal.android.ui.review.ReviewScreen
import com.mindmaplocal.android.ui.search.SearchScreen
import com.mindmaplocal.android.ui.theme.MindMapTheme
import java.net.URLEncoder

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val repo = (application as MindMapApp).repository

        setContent {
            val themeMode by repo.prefs.themeMode.collectAsState()
            MindMapTheme(themeMode = themeMode) {
                val nav = rememberNavController()
                fun enc(s: String?) = URLEncoder.encode(s.orEmpty(), "UTF-8")

                NavHost(navController = nav, startDestination = "home") {
                    composable("home") {
                        HomeScreen(
                            repository = repo,
                            onOpenReader = { mid -> nav.navigate("reader/${enc(mid)}?focus=&canvas=false") },
                            onOpenReview = { mid -> nav.navigate("review/${enc(mid)}?scope=") },
                            onOpenCram = { mid -> nav.navigate("cram/${enc(mid)}?scope=") },
                            onOpenSearch = { nav.navigate("search?mapId=") }
                        )
                    }
                    composable(
                        route = "reader/{mapId}?focus={focus}&canvas={canvas}",
                        arguments = listOf(
                            navArgument("mapId") { type = NavType.StringType },
                            navArgument("focus") { type = NavType.StringType; defaultValue = "" },
                            navArgument("canvas") { type = NavType.BoolType; defaultValue = false }
                        )
                    ) { back ->
                        val mid = back.arguments?.getString("mapId").orEmpty()
                        val focus = back.arguments?.getString("focus").orEmpty().ifBlank { null }
                        val canvas = back.arguments?.getBoolean("canvas") ?: false
                        ReaderScreen(
                            repository = repo,
                            mapId = mid,
                            initialFocusNodeId = focus,
                            initialCanvasMode = canvas,
                            onBack = { nav.popBackStack() },
                            onOpenSearch = { m -> nav.navigate("search?mapId=${enc(m)}") },
                            onOpenReview = { m, sc -> nav.navigate("review/${enc(m)}?scope=${enc(sc)}") },
                            onOpenCram = { m, sc -> nav.navigate("cram/${enc(m)}?scope=${enc(sc)}") }
                        )
                    }
                    composable(
                        route = "review/{mapId}?scope={scope}",
                        arguments = listOf(
                            navArgument("mapId") { type = NavType.StringType },
                            navArgument("scope") { type = NavType.StringType; defaultValue = "" }
                        )
                    ) { back ->
                        val mid = back.arguments?.getString("mapId").orEmpty()
                        val sc = back.arguments?.getString("scope").orEmpty().ifBlank { null }
                        ReviewScreen(
                            repository = repo,
                            mapId = mid,
                            scopeNodeId = sc,
                            onBack = { nav.popBackStack() },
                            onLocateInCanvas = { m, nid -> nav.navigate("reader/${enc(m)}?focus=${enc(nid)}&canvas=true") }
                        )
                    }
                    composable(
                        route = "cram/{mapId}?scope={scope}",
                        arguments = listOf(
                            navArgument("mapId") { type = NavType.StringType },
                            navArgument("scope") { type = NavType.StringType; defaultValue = "" }
                        )
                    ) { back ->
                        val mid = back.arguments?.getString("mapId").orEmpty()
                        val sc = back.arguments?.getString("scope").orEmpty().ifBlank { null }
                        CramScreen(
                            repository = repo,
                            mapId = mid,
                            scopeNodeId = sc,
                            onBack = { nav.popBackStack() },
                            onLocateInCanvas = { m, nid -> nav.navigate("reader/${enc(m)}?focus=${enc(nid)}&canvas=true") }
                        )
                    }
                    composable(
                        route = "search?mapId={mapId}",
                        arguments = listOf(navArgument("mapId") { type = NavType.StringType; defaultValue = "" })
                    ) { back ->
                        val mid = back.arguments?.getString("mapId").orEmpty().ifBlank { null }
                        SearchScreen(
                            repository = repo,
                            mapId = mid,
                            onBack = { nav.popBackStack() },
                            onSelectNode = { m, nid ->
                                nav.navigate("reader/${enc(m)}?focus=${enc(nid)}&canvas=false") {
                                    popUpTo("search?mapId={mapId}") { inclusive = true }
                                }
                            }
                        )
                    }
                }
            }
        }
    }
}
