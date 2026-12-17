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

import androidx.compose.ui.text.input.PasswordVisualTransformation

@Composable fun LoginScreen(vm:MainViewModel) {
    val c=LocalContext.current
    val scope=rememberCoroutineScope()
    var host by remember { mutableStateOf(ApiClient.getServerUrl(c)) }
    var user by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("连接你的私人影库") }
    var busy by remember { mutableStateOf(false) }
    val first=remember { FocusRequester() }
    LaunchedEffect(Unit) { first.requestFocus() }
    Box(Modifier.fillMaxSize().background(Brush.linearGradient(listOf(Color(0xff1a3345),Ink,Color(0xff33271d)))),contentAlignment=Alignment.Center) {
        Column(Modifier.widthIn(max=550.dp).verticalScroll(rememberScrollState()).padding(18.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            Text("MEDIA   /   CENTER",fontSize=23.sp,fontWeight=FontWeight.Bold,color=Gold,letterSpacing=3.sp)
            Text(status,color=Mist)
            OutlinedTextField(host,{host=it;pass=""},Modifier.fillMaxWidth().focusRequester(first),placeholder={Text("http://服务器地址:端口")},label={Text("服务器地址")},singleLine=true)
            LazyRow(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                items(ApiClient.history(c)) { url -> Pill(url) {host=url; pass=""} }
            }
            OutlinedTextField(user,{user=it},Modifier.fillMaxWidth(),singleLine=true,label={Text("账号")})
            OutlinedTextField(pass,{pass=it},Modifier.fillMaxWidth(),singleLine=true,label={Text("密码")},visualTransformation=PasswordVisualTransformation())
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                Pill("登录") {
                    if(user.isBlank() || pass.isEmpty()) status="请输入账号与密码"
                    else if(!busy) { busy=true;status="正在登录…";vm.connect(host,user,pass) { busy=false;status=it } }
                }
                Pill("测试连接") {
                    scope.launch {
                        status="连接中…"
                        status=runCatching {
                            val api=ApiClient.publicApi(host)
                            val r=api.version()
                            if(r.isSuccessful) "已连接 · "+r.body()?.get("version")
                            else if(api.getMediaList(limit=1).isSuccessful) "已连接 · 兼容模式" else "无法识别媒体服务"
                        }.getOrDefault("无法连接，请检查服务器地址")
                    }
                }
                Pill("进入影库") { if(!busy) vm.connect(host) { status=it } }
            }
            Text("已登录的服务器将恢复会话，其他服务器以访客身份进入",color=Mist,fontSize=12.sp)
        }
    }
}

@Composable fun SettingsScreen(viewModel:MainViewModel,onBack:()->Unit) {
    val vm=viewModel
    val c=LocalContext.current
    val prefs=ApiClient.getPrefs(c)
    val scope=rememberCoroutineScope()
    val first=remember { FocusRequester() }
    var auto by remember { mutableStateOf(prefs.getBoolean("checkUpdates",true)) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { first.requestFocus() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Text("放映设置",fontSize=26.sp,color=Gold,fontWeight=FontWeight.Bold)
        Text(vm.serverUrl.collectAsState().value,color=Mist)
        Row(horizontalArrangement=Arrangement.spacedBy(10.dp)) {
            Pill("返回",Modifier.focusRequester(first),action=onBack)
            Pill("登录 / 切换服务器") { vm.loginRequired=true }
            if(vm.isLoggedIn.collectAsState().value) Pill("退出此设备") { vm.logout() }
        }
        Text("界面缩放比例    ${vm.scale}%     ·     安全边距 ${vm.inset}%",color=Color.White)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            Pill("− 5%") { vm.scale=maxOf(70,vm.scale-5);vm.preferences() }
            Pill("+ 5%") { vm.scale=minOf(130,vm.scale+5);vm.preferences() }
            Pill("重置") { vm.scale=100;vm.inset=3;vm.preferences() }
            Pill("安全边距") { vm.inset=(vm.inset+1)%7;vm.preferences() }
        }
        Pill("高级 · 显示音频和图片    "+if(vm.mixed) "开" else "关") {
            vm.mixed=!vm.mixed;vm.preferences(); vm.browse(0);vm.recent()
        }
        Text("应用更新   /   "+vm.status,color=Mist)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            Pill("启动检查    "+if(auto) "开" else "关") { auto=!auto;prefs.edit().putBoolean("checkUpdates",auto).apply() }
            Pill("立即检查") { vm.checkUpdates() }
            vm.update?.let { release ->
                Pill(if(busy) "校验中…" else "下载并安装") {
                    if(!busy) scope.launch {
                        busy=true
                        vm.status=runCatching { Updates.install(c,release) }.getOrDefault("下载、签名校验或权限检查失败")
                        busy=false
                    }
                }
            }
        }
        vm.update?.let { Text(it.notes,color=Mist,fontSize=14.sp) }
        Spacer(Modifier.height(16.dp))
        Pill("完成",action=onBack)
    }
}
