package com.mediacenter.tv.ui.screens

import androidx.compose.animation.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.focus.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.mediacenter.tv.data.api.ApiClient
import com.mediacenter.tv.data.model.MediaItem
import com.mediacenter.tv.ui.viewmodel.*
import kotlinx.coroutines.launch
import com.mediacenter.tv.ui.components.*

import android.text.format.DateFormat
import android.view.KeyEvent
import androidx.compose.ui.input.key.*
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.*
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.*
import androidx.media3.exoplayer.*
import androidx.media3.ui.*
import androidx.media3.common.MediaItem as Source
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private fun clock(ms:Long):String {
    val s=ms.coerceAtLeast(0)/1000
    return "%02d:%02d:%02d".format(s/3600,s/60%60,s%60)
}

/** Writes outlive the player view. A stale revision must never replace another device's position. */
private class Reporter(val vm:MainViewModel,val id:String) {
    val api=ApiClient.getApi(vm.getApplication())
    private val gate=Mutex()
    private var revision:Long?=null
    private val session=java.util.UUID.randomUUID().toString()
    private var last=-1L
    suspend fun resume():Long {
        if(!vm.isLoggedIn.value) return 0
        val response=runCatching { api.resume(id) }.getOrNull() ?: return 0
        if(!response.isSuccessful) return 0
        val item=response.body()?.item
        revision=item?.revision ?: 0
        return if(item==null || item.completed) 0 else (item.position_sec*1000).toLong()
    }
    fun save(player:Player) {
        val pos=player.currentPosition
        val duration=player.duration
        if(duration<=0 || pos<=0 || pos==last || revision==null) return
        last=pos
        vm.viewModelScope.launch {
            gate.withLock {
                val rev=revision ?: return@withLock
                runCatching {
                    val response=api.report(id,mapOf("positionSec" to pos/1000.0,"durationSec" to duration/1000.0,
                        "sessionId" to session,"revision" to rev,"completed" to (pos>=duration*.95)))
                    if(response.code()==409) revision=null
                    response.body()?.let { revision=it.revision; vm.recent() }
                }.onFailure { last=-1 }
            }
        }
    }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable fun VideoPlayerScreen(media:MediaItem,viewModel:MainViewModel,onNext:(MediaItem)->Unit,onBack:()->Unit) {
    key(media.id) {
        val c=LocalContext.current
        val scope=rememberCoroutineScope()
        val prefs=ApiClient.getPrefs(c)
        val reporter=remember { Reporter(viewModel,media.id) }
        val api=reporter.api
        val player=remember { ExoPlayer.Builder(c,DefaultRenderersFactory(c).setEnableDecoderFallback(true)).build() }
        val focus=remember { FocusRequester() }
        val lifecycle=LocalLifecycleOwner.current.lifecycle
        var visible by remember { mutableIntStateOf(2) }
        var trigger by remember { mutableIntStateOf(0) }
        var panel by remember { mutableIntStateOf(-1) }
        var position by remember { mutableLongStateOf(0) }
        var duration by remember { mutableLongStateOf(0) }
        var message by remember { mutableStateOf("") }
        var pixels by remember { mutableStateOf(VideoSize.UNKNOWN) }
        var mode by remember { mutableIntStateOf(0) }
        var speed by remember { mutableFloatStateOf(1f) }
        var step by remember { mutableIntStateOf(prefs.getInt("seek",10)) }
        var subtitles by remember { mutableStateOf(true) }
        var retries by remember { mutableIntStateOf(0) }
        var next by remember { mutableStateOf<MediaItem?>(null) }
        fun reveal(type:Int=2) { visible=type; trigger++ }
        fun playFrom(ms:Long) {
            scope.launch {
                message="正在加载…"
                runCatching {
                    val signed=api.getStreamToken(media.id).body()?.streamUrl ?: media.streamUrl
                    val url=checkNotNull(ApiClient.resolveUrl(c,signed))
                    val subs=runCatching { api.subtitles(media.id).body()?.tracks }.getOrNull().orEmpty().map { track->
                        Source.SubtitleConfiguration.Builder(android.net.Uri.parse(ApiClient.resolveUrl(c,track.url)+"&format=vtt"))
                            .setLanguage(track.language).setMimeType(MimeTypes.TEXT_VTT)
                            .setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
                    }
                    ensureActive()
                    player.setMediaItem(Source.Builder().setUri(url).setSubtitleConfigurations(subs).build(),ms)
                    player.prepare()
                    player.play()
                    message=""
                }.onFailure { message="连接失败 · 确认重试" }
            }
        }
        LaunchedEffect(Unit) {
            focus.requestFocus()
            playFrom(reporter.resume())
            viewModel.selectedCollectionId.value?.let { collection ->
                runCatching {
                    api.next(collection,media.id).body()?.nextId?.let { next=api.getMediaDetail(it).body()?.media }
                }
            }
        }
        LaunchedEffect(trigger) { delay(2500); visible=0; panel=-1 }
        LaunchedEffect(Unit) {
            var ticks=0
            while(true) {
                if(visible!=0) { position=player.currentPosition; duration=player.duration.coerceAtLeast(0) }
                if(++ticks>=40) { ticks=0; if(player.isPlaying) reporter.save(player) }
                delay(250)
            }
        }
        DisposableEffect(player) {
            val listener=object:Player.Listener {
                override fun onVideoSizeChanged(videoSize:VideoSize) { pixels=videoSize }
                override fun onIsPlayingChanged(isPlaying:Boolean) { if(!isPlaying) reporter.save(player) }
                override fun onPlaybackStateChanged(state:Int) {
                    if(state==Player.STATE_ENDED) {
                        reporter.save(player)
                        next?.let(onNext) ?: onBack()
                    }
                }
                override fun onPlayerError(error:PlaybackException) {
                    if(retries++<1) playFrom(player.currentPosition)
                    else message="无法播放 · 确认重试或返回"
                }
            }
            val observer=LifecycleEventObserver { _,event-> if(event==Lifecycle.Event.ON_PAUSE) { player.pause(); reporter.save(player) } }
            lifecycle.addObserver(observer)
            player.addListener(listener)
            onDispose { lifecycle.removeObserver(observer);player.removeListener(listener);reporter.save(player);player.release() }
        }
        val choices=listOf("跳转 ${step}秒","倍速 ${speed}×",listOf("适应","填充","原始")[mode],"字幕 "+if(subtitles)"开" else "关")+
            if(next!=null) listOf("下一集") else emptyList()
        Box(Modifier.fillMaxSize().background(Color.Black).focusRequester(focus).onPreviewKeyEvent { event->
            val e=event.nativeKeyEvent
            val code=e.keyCode
            if(e.action!=KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
            when(code) {
                KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT,KeyEvent.KEYCODE_MEDIA_REWIND,KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    val sign=if(code==KeyEvent.KEYCODE_DPAD_LEFT || code==KeyEvent.KEYCODE_MEDIA_REWIND) -1 else 1
                    if(panel>=0) { panel=(panel+sign+choices.size)%choices.size; reveal() }
                    else {
                        position=(player.currentPosition+sign*step*1000L).coerceIn(0,player.duration.coerceAtLeast(0))
                        player.seekTo(position);reveal(1)
                    }
                }
                KeyEvent.KEYCODE_DPAD_DOWN,KeyEvent.KEYCODE_DPAD_UP -> { panel=if(panel<0) 0 else -1;reveal() }
                KeyEvent.KEYCODE_MEDIA_NEXT -> next?.let(onNext)
                KeyEvent.KEYCODE_MEDIA_PLAY -> player.play()
                KeyEvent.KEYCODE_MEDIA_PAUSE -> player.pause()
                KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if(e.repeatCount>0) return@onPreviewKeyEvent true
                    when(panel) {
                        0 -> { step=when(step){5->10;10->30;else->5};prefs.edit().putInt("seek",step).apply() }
                        1 -> { speed=if(speed>=2) .75f else speed+.25f;player.setPlaybackSpeed(speed) }
                        2 -> mode=(mode+1)%3
                        3 -> { subtitles=!subtitles;player.trackSelectionParameters=player.trackSelectionParameters.buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT,!subtitles).build() }
                        4 -> next?.let(onNext)
                        else -> if(message.isNotEmpty()) { retries=0;playFrom(player.currentPosition) }
                            else if(player.playWhenReady) player.pause() else player.play()
                    }
                    reveal()
                }
                else -> return@onPreviewKeyEvent false
            }
            true
        }.focusable()) {
            AndroidView(factory={ PlayerView(it).apply { useController=false;this.player=player;isFocusable=false;keepScreenOn=true } },
                modifier=Modifier.align(Alignment.Center).then(if(mode==2 && pixels.width>0 && pixels.height>0)
                    with(LocalDensity.current) { Modifier.size((pixels.width*pixels.pixelWidthHeightRatio).toDp(),pixels.height.toDp()) }
                    else Modifier.fillMaxSize()),update={
                    it.resizeMode=when(mode){1->AspectRatioFrameLayout.RESIZE_MODE_FILL;2->AspectRatioFrameLayout.RESIZE_MODE_FIT;else->AspectRatioFrameLayout.RESIZE_MODE_FIT}
                })
            val inset=viewModel.inset
            val x=(LocalConfiguration.current.screenWidthDp*inset/viewModel.scale).dp
            val y=(LocalConfiguration.current.screenHeightDp*inset/viewModel.scale).dp
            AnimatedVisibility(visible==2 || message.isNotEmpty(),Modifier.align(Alignment.TopCenter),enter=fadeIn(),exit=fadeOut()) {
                Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(.7f),Color.Transparent))).padding(x+14.dp,y+6.dp)) {
                    Text(message.ifBlank { media.displayTitle },Modifier.weight(1f),color=Color.White,maxLines=1,overflow=TextOverflow.Ellipsis,fontSize=15.sp)
                    Text(DateFormat.format("HH:mm",System.currentTimeMillis()).toString(),color=Mist,fontSize=14.sp)
                }
            }
            AnimatedVisibility(visible!=0,Modifier.align(Alignment.BottomCenter),enter=fadeIn(),exit=fadeOut()) {
                Column(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent,Color.Black.copy(.78f)))).padding(x+14.dp,y+6.dp)) {
                    if(panel>=0) Row(horizontalArrangement=Arrangement.spacedBy(14.dp)) {
                        choices.forEachIndexed { i,label -> Text(label,color=if(panel==i) Gold else Color.White,fontSize=13.sp) }
                    }
                    Row(verticalAlignment=Alignment.CenterVertically) {
                        Text(clock(position),color=Color.White,fontSize=12.sp)
                        Box(Modifier.weight(1f).padding(horizontal=10.dp).height(2.dp).background(Color.White.copy(.35f))) {
                            Box(Modifier.fillMaxHeight().fillMaxWidth((position.toFloat()/duration.coerceAtLeast(1)).coerceIn(0f,1f)).background(Gold))
                        }
                        Text(clock(duration),color=Color.White,fontSize=12.sp)
                    }
                }
            }
        }
    }
}
