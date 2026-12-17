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

import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.ui.input.key.*
import androidx.activity.compose.BackHandler

private val sections=listOf("首页","媒体库","搜索","创作者与标签","收藏","观看历史","设置")
private val icons=listOf("⌂","▦","⌕","◎","★","◷","⚙")

@OptIn(ExperimentalFoundationApi::class)
@Composable fun HomeScreen(viewModel:MainViewModel,onMediaSelect:(MediaItem)->Unit,onOpenSettings:()->Unit) {
    val vm=viewModel
    val state by vm.uiState.collectAsState()
    val page=state as? MediaUiState.Success
    val section=vm.section
    val list=if(section==5) vm.history else page?.items.orEmpty()
    var expanded by remember { mutableStateOf(false) }
    val rail=remember { FocusRequester() }
    var hero by remember { mutableStateOf<MediaItem?>(null) }
    val featured=hero ?: vm.watching.firstOrNull() ?: list.firstOrNull()
    val collection by vm.selectedCollectionId.collectAsState()
    val menu=remember { List(7) { FocusRequester() } }
    val anchor=remember { FocusRequester() }
    var restore by remember { mutableStateOf(true) }
    var picker by remember { mutableIntStateOf(0) }
    fun select(index:Int) {
        if(index==6) { onOpenSettings(); return }
        hero=null; restore=true
        vm.browse(index)
    }
    BackHandler(section!=0 || !expanded) {
        if(!expanded) menu[section].requestFocus() else select(0)
    }
    val center=remember { object:BringIntoViewSpec {
        override fun calculateScrollDistance(offset:Float,size:Float,containerSize:Float):Float =
            offset-(containerSize-size)/2
    } }
    BoxWithConstraints(Modifier.fillMaxSize().background(Ink)) {
        val card=(maxHeight*.32f).coerceIn(140.dp,235.dp)
        if(section==0 && featured!=null) {
            Box(Modifier.fillMaxWidth().fillMaxHeight(.80f)) {
                Crossfade(featured,label="hero") { Cover(it,true) }
                Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Ink,Ink.copy(.72f),Color.Transparent))))
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Transparent,Ink))))
            }
        }
        Column(Modifier.fillMaxSize().padding(start=82.dp,end=10.dp).onPreviewKeyEvent {
            if(it.type==KeyEventType.KeyDown && it.key==Key.DirectionLeft && section==0 && vm.focused?.substringAfter(':') in listOf(list.firstOrNull()?.id,vm.watching.firstOrNull()?.id)){
                menu[section].requestFocus(); true
            } else false
        }) {
            Row(Modifier.fillMaxWidth().padding(vertical=8.dp),verticalAlignment=Alignment.CenterVertically) {
                Text("MEDIA   /   CENTER",color=Gold,fontWeight=FontWeight.Bold,letterSpacing=2.sp,fontSize=13.sp)
                Spacer(Modifier.weight(1f))
                Text(sections[section]+"    ·    "+if(vm.isLoggedIn.collectAsState().value) "我的影院" else "访客",color=Mist,fontSize=13.sp)
            }
            if(section==0 && featured!=null) {
                Column(Modifier.weight(1f).fillMaxWidth(.74f),verticalArrangement=Arrangement.Center) {
                    Text("今日放映    /    "+(featured.displayAuthorName ?: "私人影库"),fontSize=13.sp,color=Gold)
                    Text(featured.displayTitle,color=Color.White,fontSize=34.sp,fontWeight=FontWeight.Bold,maxLines=1,overflow=TextOverflow.Ellipsis)
                    Text(listOfNotNull(featured.height?.let { if(it>=2160) "4K" else "${it}P" },
                        featured.duration?.let { formatDuration(it) },featured.tags?.take(3)?.joinToString("   ") { it.name }).joinToString("     ·     "),
                        color=Mist,maxLines=1,fontSize=14.sp)
                }
            }
            if(section in 1..4) {
                Tools(vm,section,collection,page) { picker=it }
            }
            val rows=buildList {
                if(section==0 && vm.watching.isNotEmpty()) add("继续观看" to vm.watching)
                if(list.isNotEmpty()) add("最近入库" to list)
            }
            val target=remember(rows,section) {
                val keys=rows.flatMap { (label,items)->items.map { label+":"+it.id } }
                vm.focused?.takeIf { it in keys } ?: keys.firstOrNull()
            }
            if(section==0 && rows.isNotEmpty()) {
                val start=rows.indexOfFirst { target?.startsWith(it.first)==true }.coerceAtLeast(0)
                LazyColumn(Modifier.fillMaxWidth().fillMaxHeight(if(rows.size>1) .62f else .44f),state=rememberLazyListState(start)) {
                    items(rows,key={ it.first }) { (label,items) ->
                        Text(label,fontSize=17.sp,color=Color.White,fontWeight=FontWeight.Bold)
                        val index=items.indexOfFirst { target==label+":"+it.id }.coerceAtLeast(0)
                        CompositionLocalProvider(LocalBringIntoViewSpec provides center) {
                            LazyRow(state=rememberLazyListState(index),contentPadding=PaddingValues(9.dp),horizontalArrangement=Arrangement.spacedBy(16.dp)) {
                                items(items,key={it.id}) { item ->
                                    val key=label+":"+item.id
                                    TvMediaCard(item,Modifier.width(card).then(if(target==key) Modifier.focusRequester(anchor) else Modifier),
                                        { vm.focused=key; hero=item },{onMediaSelect(item)})
                                }
                            }
                        }
                    }
                }
            } else if(list.isNotEmpty()) {
                val index=list.indexOfFirst { target=="最近入库:"+it.id }.coerceAtLeast(0)
                CompositionLocalProvider(LocalBringIntoViewSpec provides center) {
                    LazyVerticalGrid(GridCells.Adaptive(card),Modifier.weight(1f),state=rememberLazyGridState(index),
                        contentPadding=PaddingValues(10.dp),horizontalArrangement=Arrangement.spacedBy(16.dp),verticalArrangement=Arrangement.spacedBy(18.dp)) {
                        items(list,key={it.id}) { item ->
                            val key="最近入库:"+item.id
                            TvMediaCard(item,if(target==key) Modifier.focusRequester(anchor) else Modifier,
                                { vm.focused=key },{ onMediaSelect(item) })
                        }
                    }
                }
            } else {
                Text(when(val result=state) {
                    is MediaUiState.Loading -> "正在连接影库…"
                    is MediaUiState.Error -> result.message
                    else -> "这里还没有影片"
                },Modifier.padding(14.dp),color=Mist)
                Pill("重新加载") { vm.refresh(); vm.recent() }
            }
            LaunchedEffect(target,restore,state) {
                if(restore && state !is MediaUiState.Loading) {
                    withFrameNanos {}
                    if(target==null || section in 2..4 && vm.focused==null || !runCatching { anchor.requestFocus();true }.getOrDefault(false))
                        menu[section].requestFocus()
                    restore=false
                }
            }
        }
        Column(Modifier.fillMaxHeight().width(if(expanded) 190.dp else 64.dp).background(Ink.copy(.97f))
            .focusRequester(rail).onFocusChanged { expanded=it.hasFocus }.focusGroup()
            .verticalScroll(rememberScrollState()).padding(6.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
            sections.forEachIndexed { i,label ->
                Pill(icons[i]+(if(expanded) "    "+label else "")+(if(i==6 && vm.update!=null) " 🔴" else ""),
                    Modifier.fillMaxWidth().focusRequester(menu[i]),section==i) { select(i) }
            }
        }
    }
    if(picker==3 && page!=null) {
        var order by remember(page) { mutableStateOf(page.items) }
        androidx.compose.ui.window.Dialog(onDismissRequest={picker=0}) {
            Column(Modifier.background(Ink).padding(20.dp)) {
                Text("选择影片上移一位",color=Gold)
                LazyColumn(Modifier.weight(1f,false)) {
                    itemsIndexed(order,key={_,m->m.id}) { index,item ->
                        Pill(item.displayTitle) { if(index>0) order=order.toMutableList().apply { add(index-1,removeAt(index)) } }
                    }
                }
                Pill("保存顺序") { vm.reorder(order); picker=0 }
            }
        }
    }
    if(picker==1) AuthorPickerDialog(vm) { picker=0 }
    if(picker==2) TagPickerDialog(vm) { picker=0 }
}

@Composable private fun Tools(vm:MainViewModel,section:Int,collection:String?,page:MediaUiState.Success?,dialog:(Int)->Unit) {
    val collections by vm.collections.collectAsState()
    val tags by vm.selectedTags.collectAsState()
    val sort by vm.sortBy.collectAsState()
    val order by vm.sortOrder.collectAsState()
    var query by remember { mutableStateOf(vm.search) }
    if(section==2) Row(verticalAlignment=Alignment.CenterVertically) {
        OutlinedTextField(query,{query=it},Modifier.weight(1f),singleLine=true,placeholder={Text("输入片名、作者或关键词")})
        Pill("混合搜索") { vm.search=query; vm.page() }
    }
    LazyRow(contentPadding=PaddingValues(7.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        if(section==4) {
            items(collections,key={it.id}) { c-> Pill(c.name,active=c.id==collection) { vm.setFilterCollection(c.id) } }
            if(collections.isEmpty()) item { Text("请先登录并在影片详情中添加收藏",color=Mist) }
            val items=page?.items.orEmpty()
            if(collection!=null && items.size>1 && page?.totalPages==1) item {
                Pill("调整顺序") { dialog(3) }
            }
        } else {
            item { Pill("作者",active=vm.selectedAuthorId.collectAsState().value!=null) { dialog(1) } }
            item { Pill("标签 · "+tags.size) { dialog(2) } }
            item { Pill(if(vm.anyTag) "任一标签" else "全部标签") { vm.anyTag=!vm.anyTag; vm.page() } }
            item { Pill(if(vm.minHeight==0) "清晰度" else "≥ ${vm.minHeight}p") { vm.minHeight=when(vm.minHeight){0->1080;1080->2160;else->0}; vm.page() } }
            item { Pill(if(vm.minSeconds==0) "时长" else "≥ ${vm.minSeconds/60}分钟") { vm.minSeconds=when(vm.minSeconds){0->600;600->3600;else->0}; vm.page() } }
            val sorts=mapOf("createdAt" to "入库","publishedAt" to "发布","duration" to "时长","progress" to "进度","relevance" to "相关")
            item { Pill(sorts[sort]+"排序") { val keys=sorts.keys.toList(); vm.setSort(keys[(keys.indexOf(sort)+1)%keys.size]) } }
            item { Pill(if(order=="desc") "降序" else "升序") { vm.setSort(sort) } }
            item { Pill("清空") { query="";vm.browse(section) } }
        }
        if(page!=null && page.totalPages>1) {
            if(page.currentPage>1) item { Pill("上一页") { vm.page(page.currentPage-1) } }
            item { Text("${page.currentPage} / ${page.totalPages}",Modifier.padding(10.dp),color=Mist) }
            if(page.currentPage<page.totalPages) item { Pill("下一页") { vm.page(page.currentPage+1) } }
        }
    }
}
