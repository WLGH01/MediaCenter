package com.mediacenter.tv.ui.viewmodel

import android.content.*
import android.content.pm.*
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.*
import okhttp3.*
import org.json.JSONObject
import java.io.File

data class Release(val name:String,val code:Long?,val notes:String,val url:String)

@Suppress("DEPRECATION")
object Updates {
    private val http=OkHttpClient.Builder().followSslRedirects(false).build()
    private const val repo="WLGH01/MediaCenter"
    private fun get(url:String)=http.newCall(Request.Builder().url(url).build()).execute()
    private fun number(name:String)=Regex("""(\d+)\.(\d+)\.(\d+)""").find(name)?.groupValues?.drop(1)?.map { it.toLong() }
    suspend fun check(c:Context):Release? = withContext(Dispatchers.IO) {
        val current=c.packageManager.getPackageInfo(c.packageName,0)
        val data=get("https://api.github.com/repos/$repo/releases/latest").use {
            if(it.code==404) return@withContext null
            check(it.isSuccessful)
            JSONObject(it.body!!.string())
        }
        val assets=data.getJSONArray("assets")
        val url=(0 until assets.length()).map { assets.getJSONObject(it).getString("browser_download_url") }
            .firstOrNull { it.startsWith("https://github.com/$repo/releases/download/") && it.endsWith(".apk",true) }
            ?: return@withContext null
        val name=data.getString("tag_name")
        val notes=data.optString("body")
        val code=Regex("""(?i)versionCode\D{0,8}(\d+)""").find(notes)?.groupValues?.get(1)?.toLongOrNull()
        val remote=number(name)
        val local=number(current.versionName.orEmpty())
        val newer=if(remote!=null && local!=null) remote.indices.firstOrNull { remote[it]!=local[it] }?.let { remote[it]>local[it] } else null
        if(newer==false || (code?.let { it<=PackageInfoCompat.getLongVersionCode(current) } ?: (newer!=true))) null
        else Release(name,code,notes,url)
    }
    private fun signatures(p:PackageInfo)=if(Build.VERSION.SDK_INT>=28)
        p.signingInfo?.apkContentsSigners?.toSet().orEmpty() else p.signatures?.toSet().orEmpty()

    suspend fun install(c:Context,r:Release):String {
        val pm=c.packageManager
        if(Build.VERSION.SDK_INT>=26 && !pm.canRequestPackageInstalls()) {
            c.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+c.packageName)))
            return "授权后请再次选择下载安装"
        }
        val uri=withContext(Dispatchers.IO) {
            val file=File(File(c.cacheDir,"updates").apply { mkdirs() },"tv.apk")
            get(r.url).use { res->
                check(res.isSuccessful)
                val body=checkNotNull(res.body)
                require(body.contentLength() in 1..268435456L)
                file.outputStream().use { check(body.byteStream().copyTo(it)==body.contentLength()) }
            }
            val flags=if(Build.VERSION.SDK_INT>=28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
            val current=pm.getPackageInfo(c.packageName,flags)
            val apk=checkNotNull(pm.getPackageArchiveInfo(file.path,flags))
            require(apk.packageName==c.packageName && signatures(apk).isNotEmpty() && signatures(apk)==signatures(current))
            val code=PackageInfoCompat.getLongVersionCode(apk)
            require(code>PackageInfoCompat.getLongVersionCode(current) && (r.code==null || code==r.code))
            require(number(r.name)==null || number(apk.versionName.orEmpty())==number(r.name))
            FileProvider.getUriForFile(c,c.packageName+".updates",file)
        }
        c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        return "请在系统窗口中确认"
    }
}
