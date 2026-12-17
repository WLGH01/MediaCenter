package com.mediacenter.tv.data.api

import android.content.Context
import android.security.keystore.*
import android.util.Base64
import com.google.gson.Gson
import com.mediacenter.tv.data.model.Tokens
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.security.KeyStore
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import java.util.concurrent.TimeUnit

object ApiClient {
    private const val alias = "mc.tv.session"
    private val gson = Gson()
    private val transport = OkHttpClient.Builder().followRedirects(false)
        .connectTimeout(8,TimeUnit.SECONDS).readTimeout(20,TimeUnit.SECONDS).build()
    private val key by lazy {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.getKey(alias,null) as? SecretKey ?: KeyGenerator.getInstance("AES","AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build())
            generateKey()
        }
    }
    fun getPrefs(c:Context) = c.getSharedPreferences("mediacenter_prefs",Context.MODE_PRIVATE)
    fun getServerUrl(c:Context) = getPrefs(c).getString("server_url",null) ?: ""
    fun normalize(input:String):String {
        val s = input.trim()
        val url = (if ("://" in s) s else "http://"+s).toHttpUrl()
        require(url.username.isEmpty() && url.password.isEmpty() && url.query==null && url.fragment==null)
        return url.toString().trimEnd('/')+"/"
    }
    fun history(c:Context) = getPrefs(c).getString("servers",null)?.lines().orEmpty()
    fun saveServerUrl(c:Context,url:String) {
        val base = normalize(url)
        getPrefs(c).edit().putString("server_url",base)
            .putString("servers",(listOf(base)+history(c)).distinct().take(6).joinToString("\n")).apply()
    }

    private val sessions = mutableMapOf<String,Tokens?>()
    @Synchronized fun save(c:Context,base:String,pair:Tokens?) {
        val edit = getPrefs(c).edit()
        if(pair==null) edit.remove(alias+base) else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE,key)
            cipher.updateAAD(base.toByteArray())
            val encrypted = cipher.iv + cipher.doFinal(gson.toJson(pair).toByteArray())
            edit.putString(alias+base,Base64.encodeToString(encrypted,Base64.NO_WRAP))
        }
        check(edit.remove("auth_token").commit())
        sessions[base] = pair
    }
    @Synchronized private fun tokens(c:Context,base:String):Tokens? {
        if(sessions.containsKey(base)) return sessions[base]
        val prefs = getPrefs(c)
        val old = prefs.getString("auth_token",null)
        if(old!=null && base.isNotBlank() && base==prefs.getString("server_url",null)) {
            save(c,base,Tokens(old,null))
            return sessions[base]
        }
        val raw = prefs.getString(alias+base,null) ?: return null
        return runCatching {
            val bytes = Base64.decode(raw,Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,bytes,0,12))
            cipher.updateAAD(base.toByteArray())
            gson.fromJson(String(cipher.doFinal(bytes,12,bytes.size-12)),Tokens::class.java)
        }.getOrNull()?.also { sessions[base]=it }
    }
    fun getToken(c:Context) = tokens(c,getServerUrl(c))?.token
    fun publicApi(base:String,client:OkHttpClient=transport) = Retrofit.Builder()
        .baseUrl(normalize(base)).client(client).addConverterFactory(GsonConverterFactory.create())
        .build().create(MediaCenterApi::class.java)

    // A retry can follow rotation, never another interactive login.
    private val refreshed = mutableMapOf<String,Pair<Tokens,Tokens>>()
    private val refreshLock = Any()
    private fun renew(c:Context,base:String,old:Tokens):Tokens? = synchronized(refreshLock) {
        val active = tokens(c,base)
        if(active!=old) return@synchronized active?.takeIf { refreshed[base]==(old to it) }
        val refresh = old.refreshToken ?: return@synchronized null
        val res = runCatching { publicApi(base).refresh(mapOf("refreshToken" to refresh)).execute() }.getOrNull()
            ?: return@synchronized null
        synchronized(this) commit@{
            if(tokens(c,base)!=old) return@commit null
            val fresh = res.body()
            if(fresh!=null || res.code()==401 || res.code()==403) save(c,base,fresh)
            if(fresh!=null) refreshed[base]=old to fresh
            fresh
        }
    }

    fun getApi(context:Context):MediaCenterApi {
        val c = context.applicationContext
        val base = getServerUrl(c)
        val client = transport.newBuilder().addInterceptor { chain ->
            val request = chain.request()
            val before = tokens(c,base)
            if(before==null || request.url.encodedPath.endsWith("/auth/login"))
                return@addInterceptor chain.proceed(request)
            fun signed(t:Tokens) = request.newBuilder().header("Authorization","Bearer "+t.token).build()
            val response = chain.proceed(signed(before))
            if(response.code!=401) return@addInterceptor response
            val fresh = renew(c,base,before) ?: return@addInterceptor response
            response.close()
            chain.proceed(signed(fresh))
        }.build()
        return publicApi(base,client)
    }
    /**
     * 将后端返回的相对路径签名 URL（如 /api/stream/{id}?expires=...&sig=...）
     * 拼接为完整可访问地址。
     */
    fun resolveUrl(context: Context, relativePath: String?): String? {
        if (relativePath.isNullOrBlank()) return null
        val base = getServerUrl(context).removeSuffix("/")
        return if (relativePath.startsWith("http://") || relativePath.startsWith("https://")) {
            relativePath
        } else {
            "$base${if (relativePath.startsWith("/")) relativePath else "/$relativePath"}"
        }
    }

    /**
     * 获取媒体的缩略图地址：优先使用后端返回的 24 小时签名 URL；
     * 若无签名 URL（老数据），回退到 {base}/api/stream/{id}/thumb —— 此时仅
     * 对访客可见的媒体有效（服务端流接口不解析 query 里的 JWT）。
     */
    fun getThumbnailUrl(context: Context, mediaId: String, signedThumbUrl: String? = null): String? {
        resolveUrl(context, signedThumbUrl)?.let { return it }
        val baseUrl = getServerUrl(context).removeSuffix("/")
        return "$baseUrl/api/stream/$mediaId/thumb"
    }
}
