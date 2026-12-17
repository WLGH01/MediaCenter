package com.mediacenter.tv.ui.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.mediacenter.tv.data.api.ApiClient
import com.mediacenter.tv.data.model.Author
import com.mediacenter.tv.data.model.CollectionItem
import com.mediacenter.tv.data.model.CreateCollectionRequest
import com.mediacenter.tv.data.model.MediaItem
import com.mediacenter.tv.data.model.Tag
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.*
import androidx.compose.runtime.*
import com.mediacenter.tv.data.model.Tokens

sealed class MediaUiState {
    object Loading : MediaUiState()
    data class Success(val items: List<MediaItem>, val totalPages: Int, val currentPage: Int) : MediaUiState()
    data class Error(val message: String) : MediaUiState()
}

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow<MediaUiState>(MediaUiState.Loading)
    val uiState: StateFlow<MediaUiState> = _uiState

    private val _selectedType = MutableStateFlow<String?>("video") // null = ALL, "video", "audio", "image"
    val selectedType: StateFlow<String?> = _selectedType

    private val _serverUrl = MutableStateFlow(ApiClient.getServerUrl(getApplication()))
    val serverUrl: StateFlow<String> = _serverUrl

    private val _isLoggedIn = MutableStateFlow(!ApiClient.getToken(getApplication()).isNullOrEmpty())
    val isLoggedIn: StateFlow<Boolean> = _isLoggedIn

    // 筛选与排序
    val authors = MutableStateFlow<List<Author>>(emptyList())
    val tags = MutableStateFlow<List<Tag>>(emptyList())
    val collections = MutableStateFlow<List<CollectionItem>>(emptyList())

    val selectedAuthorId = MutableStateFlow<String?>(null)
    /** 多选标签（后端支持标签表达式，多个标签用 & 联合筛选） */
    val selectedTags = MutableStateFlow<Set<String>>(emptySet())
    val selectedCollectionId = MutableStateFlow<String?>(null)
    val sortBy = MutableStateFlow("createdAt")
    val sortOrder = MutableStateFlow("desc")

    /** 媒体 → 收藏状态缓存：mediaId → 该媒体所在的收藏夹 id 集合 */
    val mediaCollectionIds = MutableStateFlow<Map<String, Set<String>>>(emptyMap())

    private var currentPage = 1

    private val prefs = ApiClient.getPrefs(application)
    var scale by mutableIntStateOf(prefs.getInt("scale",100).coerceIn(70,130))
    var inset by mutableIntStateOf(prefs.getInt("inset",3))
    var mixed by mutableStateOf(prefs.getBoolean("mixed",false))
    var section by mutableIntStateOf(0)
    var search by mutableStateOf("")
    var anyTag by mutableStateOf(false)
    var minHeight by mutableIntStateOf(0)
    var minSeconds by mutableIntStateOf(0)
    var history by mutableStateOf(emptyList<MediaItem>())
    var watching by mutableStateOf(emptyList<MediaItem>())
    var focused by mutableStateOf<String?>(null)
    var loginRequired by mutableStateOf(!prefs.contains("server_url"))
    var update by mutableStateOf<Release?>(null)
    var status by mutableStateOf("")
    private var loading:Job? = null
    fun checkUpdates() = viewModelScope.launch {
        status="正在检查更新…"
        runCatching { Updates.check(getApplication()) }.onSuccess {
            update=it
            status=if(it==null) "已是最新版本" else "发现新版本 "+it.name
        }.onFailure { status="暂时无法获取版本信息" }
    }
    fun preferences() {
        prefs.edit().putInt("scale",scale).putInt("inset",inset).putBoolean("mixed",mixed).apply()
    }
    fun recent() {
        if(!_isLoggedIn.value) return
        viewModelScope.launch {
            val api=ApiClient.getApi(getApplication())
            runCatching {
                watching=api.resumeList().body()?.items.orEmpty().filter { mixed || it.mediaType=="video" }
                history=api.history().body()?.items.orEmpty().distinctBy { it.id }.filter { mixed || it.mediaType=="video" }
            }
        }
    }
    fun browse(index:Int) {
        section=index
        focused=null
        selectedCollectionId.value=null
        selectedAuthorId.value=null
        selectedTags.value=emptySet()
        search=""; minHeight=0; minSeconds=0; anyTag=false
        sortBy.value="createdAt"; sortOrder.value="desc"
        _selectedType.value=if(mixed) null else "video"
        page(1)
    }
    fun page(number:Int=1) { currentPage=number; loadMedia() }
    init {
        if(prefs.getBoolean("checkUpdates",true)) checkUpdates()
        _selectedType.value=if(mixed) null else "video"
        if(!loginRequired) { recent(); refresh() }
    }
    private fun resetAccount() {
        viewModelScope.coroutineContext.cancelChildren()
        _isLoggedIn.value=ApiClient.getToken(getApplication())!=null
        mediaCollectionIds.value=emptyMap()
        collections.value=emptyList(); authors.value=emptyList(); tags.value=emptyList()
        history=emptyList(); watching=emptyList()
        browse(0); recent(); loadFilterOptions()
    }
    fun reorder(items:List<MediaItem>) {
        val id=selectedCollectionId.value ?: return
        viewModelScope.launch {
            val ok=runCatching { ApiClient.getApi(getApplication()).reorder(id,
                com.mediacenter.tv.data.model.AddToCollectionRequest(items.map { it.id })).isSuccessful }.getOrDefault(false)
            if(ok) loadMedia() else _uiState.value=MediaUiState.Error("保存顺序失败，请刷新后重试")
        }
    }
    fun loadFilterOptions() {
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val authorRes = api.getAuthors()
                if (authorRes.isSuccessful) authors.value = authorRes.body()?.authors ?: emptyList()

                val tagRes = api.getTags()
                if (tagRes.isSuccessful) tags.value = tagRes.body()?.tags ?: emptyList()

                if (_isLoggedIn.value) {
                    reloadCollections()
                } else {
                    collections.value = emptyList()
                }
            } catch (e: Exception) {
                if(e is CancellationException) throw e
            }
        }
    }

    /** 重新拉取收藏夹列表（登录后 / 收藏变更后调用） */
    fun reloadCollections() {
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val res = api.getCollections()
                if (res.isSuccessful) {
                    collections.value = res.body()?.collections ?: emptyList()
                } else if(res.code()==401 && ApiClient.getToken(getApplication())==null) {
                    _isLoggedIn.value=false; collections.value=emptyList(); loginRequired=true
                }
            } catch (e: Exception) {
                if(e is CancellationException) throw e
            }
        }
    }

    fun setFilterType(type: String?) {
        if (_selectedType.value != type) {
            _selectedType.value = type
            selectedCollectionId.value = null
            currentPage = 1
            loadMedia()
        }
    }

    fun setFilterAuthor(authorId: String?) {
        if (selectedAuthorId.value != authorId) {
            selectedAuthorId.value = authorId
            selectedCollectionId.value = null
            currentPage = 1
            loadMedia()
        }
    }

    /** 切换一个标签的选中状态（多选） */
    fun toggleTag(tagName: String) {
        selectedCollectionId.value = null
        val next = selectedTags.value.toMutableSet()
        if (!next.add(tagName)) next.remove(tagName)
        selectedTags.value = next
        currentPage = 1
        loadMedia()
    }

    /** 一次性替换多选标签集合（批量选择后统一加载） */
    fun setSelectedTags(tagNames: Set<String>) {
        if (selectedTags.value != tagNames) {
            selectedTags.value = tagNames
            selectedCollectionId.value = null
            currentPage = 1
            loadMedia()
        }
    }

    fun clearTags() {
        if (selectedTags.value.isNotEmpty()) {
            selectedTags.value = emptySet()
            currentPage = 1
            loadMedia()
        }
    }

    fun setFilterCollection(collectionId: String?) {
        if (selectedCollectionId.value != collectionId) {
            selectedCollectionId.value = collectionId
            currentPage = 1
            loadMedia()
        }
    }

    fun setSort(sort: String) {
        if (sortBy.value == sort) {
            sortOrder.value = if (sortOrder.value == "desc") "asc" else "desc"
        } else {
            sortBy.value = sort
            sortOrder.value = "desc"
        }
        currentPage = 1
        loadMedia()
    }

    fun connect(url:String, username:String="",password:String="",onError:(String)->Unit) {
        viewModelScope.launch {
            try {
                val c=getApplication<Application>()
                val base=ApiClient.normalize(url)
                if(username.isNotBlank()) {
                    val response=ApiClient.publicApi(base).login(com.mediacenter.tv.data.model.LoginRequest(username.trim(),password))
                    val data=response.body() ?: return@launch onError("登录未成功，请检查账号和密码 · "+response.code())
                    withContext(Dispatchers.IO) { ApiClient.save(c,base,Tokens(data.token,data.refreshToken)) }
                }
                ApiClient.saveServerUrl(c,base)
                _serverUrl.value=base
                loginRequired=false
                resetAccount()
            } catch(e:Exception) { onError("请检查服务器地址、网络与设备密钥") }
        }
    }
    fun refresh() {
        currentPage = 1
        loadMedia()
        loadFilterOptions()
    }

    fun logout() {
        ApiClient.save(getApplication(),serverUrl.value,null)
        loginRequired=true
        resetAccount()
    }

    // ========== 收藏夹操作 ==========

    /** 拉取某媒体所在的收藏夹 id 集合（用于 UI 展示收藏状态） */
    fun loadMediaCollections(mediaId: String, onLoaded: (Set<String>) -> Unit = {}) {
        if (!_isLoggedIn.value) {
            onLoaded(emptySet())
            return
        }
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val res = api.getMediaCollections(mediaId)
                if (res.isSuccessful) {
                    val ids = res.body()?.collectionIds?.toSet() ?: emptySet()
                    mediaCollectionIds.value = mediaCollectionIds.value + (mediaId to ids)
                    onLoaded(ids)
                }
            } catch (e: Exception) {
                if(e is CancellationException) throw e
            }
        }
    }

    /** 把媒体加入收藏夹 */
    fun addToCollection(collectionId: String, mediaId: String, onResult: (Boolean, String?) -> Unit) {
        if (!_isLoggedIn.value) {
            onResult(false, "请先登录")
            return
        }
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val res = api.addMediaToCollection(
                    collectionId,
                    com.mediacenter.tv.data.model.AddToCollectionRequest(listOf(mediaId))
                )
                if (res.isSuccessful) {
                    // 更新本地缓存与收藏夹计数
                    val current = mediaCollectionIds.value[mediaId] ?: emptySet()
                    mediaCollectionIds.value = mediaCollectionIds.value + (mediaId to (current + collectionId))
                    collections.value = collections.value.map {
                        if (it.id == collectionId) it.copy(mediaCount = (it.mediaCount ?: 0) + 1) else it
                    }
                    // 若当前正处于该收藏夹视图，刷新列表
                    if (selectedCollectionId.value == collectionId) loadMedia()
                    onResult(true, null)
                } else {
                    onResult(false, "添加失败: ${res.code()}")
                }
            } catch (e: Exception) {
                onResult(false, "网络错误: ${e.localizedMessage}")
            }
        }
    }

    /** 从收藏夹移除媒体 */
    fun removeFromCollection(collectionId: String, mediaId: String, onResult: (Boolean, String?) -> Unit) {
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val res = api.removeMediaFromCollection(collectionId, mediaId)
                if (res.isSuccessful) {
                    val current = mediaCollectionIds.value[mediaId] ?: emptySet()
                    mediaCollectionIds.value = mediaCollectionIds.value + (mediaId to (current - collectionId))
                    collections.value = collections.value.map {
                        if (it.id == collectionId) it.copy(mediaCount = maxOf(0, (it.mediaCount ?: 0) - 1)) else it
                    }
                    // 若当前正处于该收藏夹视图，刷新列表
                    if (selectedCollectionId.value == collectionId) loadMedia()
                    onResult(true, null)
                } else {
                    onResult(false, "移除失败: ${res.code()}")
                }
            } catch (e: Exception) {
                onResult(false, "网络错误: ${e.localizedMessage}")
            }
        }
    }

    /** 新建收藏夹 */
    fun createCollection(name: String, onResult: (Boolean, String?) -> Unit) {
        if (!_isLoggedIn.value) {
            onResult(false, "请先登录")
            return
        }
        val trimmed = name.trim()
        if (trimmed.isEmpty()) {
            onResult(false, "收藏夹名称不能为空")
            return
        }
        viewModelScope.launch {
            try {
                val api = ApiClient.getApi(getApplication())
                val res = api.createCollection(CreateCollectionRequest(name = trimmed))
                if (res.isSuccessful) {
                    reloadCollections()
                    onResult(true, null)
                } else {
                    onResult(false, "创建失败: ${res.code()}")
                }
            } catch (e: Exception) {
                onResult(false, "网络错误: ${e.localizedMessage}")
            }
        }
    }

    // ========== 媒体加载 ==========

    fun loadMedia() {
        loading?.cancel()
        loading=viewModelScope.launch {
            _uiState.value = MediaUiState.Loading
            try {
                val api = ApiClient.getApi(getApplication())

                if (selectedCollectionId.value != null) {
                    val response = api.getCollectionMedia(selectedCollectionId.value!!, page=currentPage)
                    if (response.isSuccessful && response.body() != null) {
                        val data = response.body()!!
                        _uiState.value = MediaUiState.Success(
                            items = data.items.filter { mixed || it.mediaType=="video" },
                            totalPages = data.pagination?.totalPages ?: 1,
                            currentPage = data.pagination?.page ?: 1
                        )
                    } else {
                        _uiState.value = MediaUiState.Error(
                            when (response.code()) {
                                401 -> "请先登录后查看收藏夹"
                                403 -> "无权访问该收藏夹"
                                else -> "加载收藏库失败: ${response.code()}"
                            }
                        )
                    }
                    return@launch
                }

                // 多选标签 → 标签表达式（AND 语义），如 "A&B"
                val tagsExpr = selectedTags.value.takeIf { it.isNotEmpty() }?.joinToString(if(anyTag) "|" else "&")

                val response = api.getMediaList(
                    page = currentPage,
                    limit = 40,
                    type = _selectedType.value, search=search.ifBlank { null }, hybrid=search.isNotBlank(),
                    height=minHeight.takeIf { it>0 },seconds=minSeconds.takeIf { it>0 },
                    authorId = selectedAuthorId.value,
                    tags = tagsExpr,
                    sortBy = sortBy.value,
                    sortOrder = sortOrder.value
                )

                if (response.isSuccessful && response.body() != null) {
                    val data = response.body()!!
                    _uiState.value = MediaUiState.Success(
                        items = data.items,
                        totalPages = data.pagination?.totalPages ?: 1,
                        currentPage = data.pagination?.page ?: 1
                    )
                } else {
                    _uiState.value = MediaUiState.Error("加载失败: ${response.code()} ${response.message()}")
                }
            } catch (e: Exception) {
                if(e is CancellationException) throw e
                _uiState.value = MediaUiState.Error("连接失败，请检查网络或服务器地址")
            }
        }
    }
}
