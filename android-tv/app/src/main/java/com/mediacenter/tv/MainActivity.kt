package com.mediacenter.tv

import android.os.Bundle
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.ui.platform.*
import androidx.compose.ui.unit.*
import androidx.core.view.*
import com.mediacenter.tv.ui.screens.LoginScreen
import com.mediacenter.tv.ui.components.*
import coil.*
import coil.disk.DiskCache
import coil.memory.MemoryCache
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.mediacenter.tv.data.model.MediaItem
import com.mediacenter.tv.ui.screens.HomeScreen
import com.mediacenter.tv.ui.screens.ImageViewerScreen
import com.mediacenter.tv.ui.screens.MediaDetailScreen
import com.mediacenter.tv.ui.screens.SettingsScreen
import com.mediacenter.tv.ui.screens.VideoPlayerScreen
import com.mediacenter.tv.ui.viewmodel.MainViewModel

sealed class Screen {
    object Home : Screen()
    object Settings : Screen()
    data class Detail(val media: MediaItem) : Screen()
    data class Player(val media: MediaItem) : Screen()
}

class MainActivity : ComponentActivity() {

    private val viewModel: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior=WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        Coil.setImageLoader(ImageLoader.Builder(applicationContext)
            .memoryCache { MemoryCache.Builder(applicationContext).maxSizePercent(.18).build() }
            .diskCache { DiskCache.Builder().directory(cacheDir.resolve("covers")).maxSizeBytes(150L*1024*1024).build() }
            .build())
        setContent {
            var currentScreen by remember { mutableStateOf<Screen>(Screen.Home) }
            val backStack = remember { mutableStateListOf<Screen>() }

            fun navigate(screen: Screen) {
                backStack.add(currentScreen)
                currentScreen = screen
            }

            fun goBack() {
                currentScreen =
                    if (backStack.isNotEmpty()) backStack.removeAt(backStack.lastIndex) else Screen.Home
            }

            fun goHome() {
                backStack.clear()
                currentScreen = Screen.Home
            }

            BackHandler(enabled = currentScreen != Screen.Home || viewModel.loginRequired && viewModel.serverUrl.value.isNotBlank() && com.mediacenter.tv.data.api.ApiClient.getPrefs(this).contains("server_url")) {
                if(viewModel.loginRequired) viewModel.loginRequired=false else goBack()
            }

            val base=LocalDensity.current
            val density=Density(base.density*viewModel.scale/100f,base.fontScale)
            CompositionLocalProvider(LocalDensity provides density) {
            MaterialTheme(colorScheme=darkColorScheme(primary=Gold,background=Ink,surface=Ink)) {
            BoxWithConstraints(Modifier.fillMaxSize().background(Ink)) {
            val margin=if(currentScreen is Screen.Player) 0f else viewModel.inset/100f
            Box(Modifier.fillMaxSize().padding(horizontal=maxWidth*margin,vertical=maxHeight*margin)) {
                if(viewModel.loginRequired) {
                    LaunchedEffect(Unit) { goHome() }
                    LoginScreen(viewModel)
                } else when (val screen = currentScreen) {
                    is Screen.Home -> {
                        HomeScreen(
                            viewModel = viewModel,
                            onMediaSelect = { media ->
                                navigate(Screen.Detail(media))
                            },
                            onOpenSettings = {
                                navigate(Screen.Settings)
                            }
                        )
                    }
                    is Screen.Settings -> {
                        SettingsScreen(
                            viewModel = viewModel,
                            onBack = { goBack() }
                        )
                    }
                    is Screen.Detail -> {
                        MediaDetailScreen(
                            media = screen.media,
                            viewModel = viewModel,
                            onPlay = { media ->
                                navigate(Screen.Player(media))
                            },
                            onBack = { goBack() },
                            onFilterByTag = { tag ->
                                // 跳转首页并按该标签筛选
                                viewModel.browse(1)
                                viewModel.setSelectedTags(setOf(tag))
                                goHome()
                            },
                            onFilterByAuthor = { authorId, _ ->
                                viewModel.browse(1)
                                viewModel.setFilterAuthor(authorId)
                                goHome()
                            }
                        )
                    }
                    is Screen.Player -> {
                        when (screen.media.mediaType) {
                            "video", "audio" -> {
                                VideoPlayerScreen(
                                    media = screen.media, viewModel=viewModel,
                                    onNext={ currentScreen=Screen.Player(it) },
                                    onBack = { viewModel.recent();goBack() }
                                )
                            }
                            "image" -> {
                                ImageViewerScreen(
                                    media = screen.media,
                                    onBack = { goBack() }
                                )
                            }
                        }
                    }
                }
            }
            }
            }
            }
        }
    }
}
