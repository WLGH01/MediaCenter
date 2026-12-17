package com.mediacenter.tv.ui.components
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

val Ink=Color(0xff090d14)
val Gold=Color(0xffffcc70)
val Mist=Color(0xffb5bdcc)

@Composable fun Cover(item:MediaItem,large:Boolean=false) {
    val context=LocalContext.current
    val url=ApiClient.getThumbnailUrl(context,item.id,item.thumbUrl)
    val request=remember(url,large) {
        ImageRequest.Builder(context).data(url).size(if(large) 1600 else 480).crossfade(180).build()
    }
    Box(Modifier.fillMaxSize().background(Brush.linearGradient(listOf(Color(0xff293c52),Ink)))) {
        val hue=(item.id.hashCode() and 0xffff)%360f
        Canvas(Modifier.fillMaxSize()) {
            val w=size.width
            val h=size.height
            drawRect(Brush.verticalGradient(listOf(Color.hsv(hue,.56f,.49f),Color(0xfff6bc89))))
            drawCircle(Color(0xffffdcab),h*.16f,androidx.compose.ui.geometry.Offset(w*.74f,h*.38f))
            for(layer in 0..3) {
                val path=Path().apply {
                    moveTo(0f,h)
                    for(i in 0..36) {
                        val wave=kotlin.math.sin(i*.31+layer+hue)*.11+kotlin.math.sin(i*.83+layer)*.033
                        lineTo(w*i/36,h*(.53f+layer*.12f+wave.toFloat()))
                    }
                    lineTo(w,h);close()
                }
                drawPath(path,Color.hsv(hue,.43f,.48f-layer*.12f))
            }
        }
        AsyncImage(request,null,Modifier.fillMaxSize(),contentScale=ContentScale.Crop)
    }
}

@Composable fun Pill(label:String,modifier:Modifier=Modifier,active:Boolean=false,action:()->Unit) {
    var hot by remember { mutableStateOf(false) }
    val shape=RoundedCornerShape(12.dp)
    Text(label,modifier.onFocusChanged { hot=it.isFocused }.clip(shape)
        .background(if(hot) Gold else if(active) Color(0xff403529) else Color(0xff1c2430))
        .clickable(onClick=action).padding(horizontal=14.dp,vertical=10.dp),
        color=if(hot) Ink else if(active) Gold else Color.White,fontSize=14.sp,
        fontWeight=FontWeight.Medium,maxLines=1,overflow=TextOverflow.Ellipsis)
}

@Composable fun TvMediaCard(item:MediaItem,modifier:Modifier,focus:()->Unit,open:()->Unit) {
    var hot by remember { mutableStateOf(false) }
    val zoom by animateFloatAsState(if(hot) 1.05f else 1f,label="focus")
    val shape=RoundedCornerShape(11.dp)
    Column(modifier.graphicsLayer { scaleX=zoom; scaleY=zoom }
        .onFocusChanged { if(it.isFocused) focus(); hot=it.isFocused }
        .clickable(interactionSource=null,indication=null,onClick=open)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f/9).shadow(if(hot) 10.dp else 0.dp,shape,spotColor=Gold)
            .clip(shape).border(if(hot) 2.dp else 0.dp,if(hot) Gold else Color.Transparent,shape)) {
            Cover(item)
            item.duration?.takeIf { it>0 }?.let { d ->
                val t=d.toInt()
                Text(if(t>=3600) "%d:%02d:%02d".format(t/3600,t/60%60,t%60) else "%d:%02d".format(t/60,t%60),Modifier.align(Alignment.BottomEnd).padding(8.dp)
                    .background(Color.Black.copy(.78f),RoundedCornerShape(4.dp)).padding(4.dp,1.dp),color=Color.White,fontSize=11.sp)
                item.position_sec?.let { Box(Modifier.align(Alignment.BottomStart).fillMaxWidth((it/d).toFloat().coerceIn(0f,1f)).height(3.dp).background(Gold)) }
            }
        }
        Text(item.displayTitle,Modifier.padding(top=7.dp),color=if(hot) Gold else Color.White,fontSize=14.sp,maxLines=1,overflow=TextOverflow.Ellipsis)
    }
}
