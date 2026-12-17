package com.mediacenter.tv

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.mediacenter.tv.data.api.ApiClient
import com.mediacenter.tv.data.model.MediaItem
import com.mediacenter.tv.ui.screens.*
import com.mediacenter.tv.ui.viewmodel.*
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.*
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.annotation.*
import java.io.File
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk=[33], qualifiers="zh-rCN-w960dp-h540dp-land-xhdpi")
class CinemaTest {
    @Test fun screens() {
        val controller=Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val a=controller.get()
        controller.windowFocusChanged(true)
        val prefs=ApiClient.getPrefs(a)
        prefs.edit().clear().putBoolean("checkUpdates",false).apply()
        val vm=MainViewModel(a.application)
        val films=listOf("远山之上","蓝色星球","日落时分","风吹麦浪","冬日").mapIndexed { i,title ->
            MediaItem(id="demo${i*73}",title=title,authorName="山海影像",duration=3600.0,height=1080,
                thumbUrl="http://127.0.0.1:1/cover$i", position_sec=300.0+i*400)
        }
        (vm.uiState as MutableStateFlow).value=MediaUiState.Success(films,1,1)
        vm.watching=films.take(3)
        var screen by mutableIntStateOf(0)
        a.setContent {
            val original=LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(original.density*vm.scale/100,original.fontScale)) {
                MaterialTheme(colorScheme=darkColorScheme()) {
                    Surface {
                        when(screen) {
                            0 -> HomeScreen(vm,{},{})
                            1 -> SettingsScreen(vm){}
                            else -> LoginScreen(vm)
                        }
                    }
                }
            }
        }
        val view=a.window.decorView
        fun settle()=Shadows.shadowOf(Looper.getMainLooper()).idleFor(700,TimeUnit.MILLISECONDS)
        fun shot(name:String) {
            settle()
            val bitmap=Bitmap.createBitmap(view.width,view.height,Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
            val file=File("build/tv-preview/$name.png")
            file.parentFile?.mkdirs()
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG,100,it) }
            check(file.length()>5000)
        }
        shot("home")
        val before=vm.focused
        for(action in 0..1) view.dispatchKeyEvent(KeyEvent(action,KeyEvent.KEYCODE_DPAD_RIGHT))
        settle()
        val after=vm.focused
        shot("right")
        repeat(2) {
            for(action in 0..1) view.dispatchKeyEvent(KeyEvent(action,KeyEvent.KEYCODE_DPAD_LEFT))
            settle()
        }
        shot("navigation")
        screen=1
        for(scale in listOf(70,100,130)) { vm.scale=scale;shot("settings-$scale") }
        vm.scale=100
        screen=2
        shot("login")
        check(before!=null && after!=before) { "D-pad: $before to $after" }
        controller.pause().stop().destroy()
    }
}
