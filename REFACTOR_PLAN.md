# MediaCenter 重构计划 · Phase 0

基线为本地 Git `2b7c56f`。本阶段仅盘点和设计，待确认后进入 Phase 1。以下“现状”来自源码，新增表、接口、界面和测试均为拟议工作。

## 先确认的三个决定

1. **以现有 Unraid 卷为准。** Dockerfile 明确检查 PostgreSQL **18**，Compose 独立库才是 **16**。保持单容器 18，不直接用不同主版本打开旧卷。发现 16 卷时保留原卷，先用匹配版本导出、在新卷恢复并验收，再切换。
2. **扩展已有会话与收藏夹。** 保持普通登录的 7 天 JWT、30 天刷新令牌和原响应。TV 主动声明设备后启用可配置的 90 天滑动续期。现有收藏夹继续可用，系列和有序播放列表复用其成员关系。
3. **默认仅客户端展示视频，MCP 默认关闭。** 保留旧 API 的全类型默认值。建议显式设置 MCP_ENABLED=true 才启用，优先独立 MCP_TOKEN，缺省回退 API_TOKEN，两者皆空时拒绝启用。避免升级后旧脚本密钥自动获得新的操作入口。

## 1. 仓库地图与现状

| 位置 | 现状及重构切入点 |
|---|---|
| package.json、src/index.ts | Express 5、esbuild ESM；维护状态、Helmet/CSP、CORS、JSON 清理、静态资源、认证、SSE、限流、HTTP/TLS 共用入口。根脚本无 test。 |
| src/routes、controllers、middleware | 8 个路由模块、9 个控制器。SQL、权限、签名响应、文件处理散在控制器，扫描由 admin 挂载。保留路由作为契约边界。 |
| src/db、utils | Drizzle + pg；启动时自动同步。已有表达式解析、向量检索、搜索缓存、实体词典、扫描、哈希、ffprobe、缩略图、签名和进程内事件总线。 |
| client/src、client/public、client/vite.config.ts | React Router、查询缓存、stores、独立管理页、播放器组件、双语资源、响应式 CSS、VitePWA 和离线页。播放记录在客户端，api.ts 已有刷新重试。 |
| android-tv | 15 个 Kotlin 文件。MainActivity 管路由，MainViewModel 管登录、筛选和收藏；Retrofit/OkHttp、Coil、Compose TV、Media3。另有图片查看、详情、作者/标签选择和收藏对话框。 |
| 部署及资料 | Dockerfile、entrypoint.sh、docker-compose.yml、mediacenter.xml、.github/workflows、.env.example、README.md、docs/API.md、LICENSE 和商业许可。根目录补丁、graphflow-out 不作为运行源码；dist、依赖和 uploads 不参与重构。 |

## 2. REST 冻结清单

以 src/index.ts、src/routes/*.ts、对应控制器和中间件为准。**48 条 Router 注册 + 2 条直接注册 = 50 条**，不计隐式 HEAD/OPTIONS。下表路径均相对 /api，冒号表示原路径参数。列出核心字段，不构成响应字段白名单。

- 访 = 可匿名且按身份过滤，登 = requireAuth，管 = 管理员，属 = 上传者或管理员，私 = 登录用户自己的收藏夹，流 = 原签名/身份解析。保留 Bearer JWT、环境 API_TOKEN、数据库生成的 API 令牌及服务账户映射。无凭据与无效凭据分测。全局 authenticate 也先于 auth 路由，刷新请求须省略过期 Authorization。
- P = page、limit、search、sortBy、sortOrder。M = P 加 type、authorId、tags。分页保留 pagination.page/limit/total/totalPages 和原有 sortBy/sortOrder。媒体及收藏媒体保留 limit=0 不限量。保留 tags、authorExpr 语法、搜索相关度、原默认值、空列表和字段省略规则。
- U = title、description、minRole、tags，以及受原权限约束的 filePath、fileName、mimeType、uploaderId、createdAt、updatedAt、source、sourceMeta、mediaInfo、fileSize、fileHash、thumbPath、duration、author、altNames。S = expires、purpose、sig、uid、role。保留原签名有效期、缺签名回退及无效签名拒绝。

| 方法与路径 | 权限 | 输入 → 核心结果 |
|---|---|---|
| POST /auth/register | 访，注册开关 | username,password → 201 message,user,token,refreshToken |
| POST /auth/login | 访 | username,password → message,user,token,refreshToken |
| POST /auth/refresh | 刷新凭据 | refreshToken → token,refreshToken，旧值轮换 |
| POST /auth/logout | 登 | → message，沿用全用户刷新令牌清理 |
| GET /auth/profile | 登 | → user |
| POST /auth/change-password | 登 | oldPassword,newPassword → message |
| GET /media | 访 | M、fileHash,filePath,fileName,authorExpr,uploaderId → items,pagination |
| GET /media/stats | 访 | → media,tags,authors,users,recent |
| GET /media/:id | 访 | → media，含原签名地址及元数据 |
| GET /media/:id/collections | 访 | → collectionIds，匿名空数组 |
| GET /media/:id/stream-token | 访 | → streamUrl,downloadUrl |
| POST /media/upload | 登 | multipart/form-data 的 file → 201 message,id |
| POST /media | 管 | filePath,mimeType,fileHash,fileSize,sourceMeta → 201 message,id |
| PUT /media/:id | 属 | U → message,media |
| DELETE /media/:id | 属 | → message，普通上传者软删，管理员沿用物理删除分支 |
| PUT /media/:id/restore | 管 | → message |
| GET /stream/:id | 流 | S、Range → 媒体字节流，保留分段响应 |
| GET /stream/:id/download | 流 | S → 下载流及文件名 |
| GET /stream/:id/thumb | 流 | S → 缩略图及缓存头 |
| GET /collections | 登 | → collections，含 mediaCount |
| POST /collections | 登 | name,description → 201 collection |
| PUT /collections/:id | 私 | name,description → collection |
| DELETE /collections/:id | 私 | → message |
| GET /collections/:id/media | 私 | M → items,pagination |
| POST /collections/:id/media | 私 | mediaIds → message,added,skipped |
| DELETE /collections/:id/media/:mediaId | 私 | → message |
| GET /authors | 访 | P → authors,pagination |
| GET /authors/:id | 访 | → author,stats |
| POST /authors | 管 | name,altNames,urls → 201 author |
| PUT /authors/:id | 管 | name,altNames,urls → author |
| DELETE /authors/:id | 管 | → message |
| GET /tags | 访 | P → tags,pagination |
| POST /tags | 管 | name → 201 tag，已存在返回 200 |
| PUT /tags/:id | 管 | altNames → tag |
| DELETE /tags/:id | 管 | → message |
| GET /users/:id | 访 | → user,stats |
| GET /admin/users | 管 | P → users,pagination |
| POST /admin/users | 管 | username,password,role → 201 message,user |
| PUT /admin/users/:id/role | 管 | role → message,user |
| DELETE /admin/users/:id | 管 | → message |
| POST /admin/users/:id/toggle-ban | 管 | → message,banned |
| POST /admin/scan | 管 | path → message,scan，保留完成后返回 |
| GET /admin/media-by-path | 管 | prefix → items |
| POST /admin/batch-delete-media | 管 | ids 或 pathPrefix → message,count |
| GET /admin/api-tokens | 管 | → tokens |
| POST /admin/api-tokens | 管 | name,description → 201 message,token,hint，明文仅一次 |
| DELETE /admin/api-tokens/:id | 管 | → message |
| POST /admin/reset-db | 管 | → message |
| GET /events | 访 | query token 或请求身份 → text/event-stream，15 秒心跳、media.updated |
| POST /csp-report | 认证前 | csp-report 或 body → 204 |

**Phase 1 首项** 在隔离数据库、临时媒体目录用旧实现录制契约样本，再做任何业务改动。逐项比较方法、路径、状态、响应头、嵌套字段、类型、错误键、空值清理及权限。时间、UUID、签名做格式和可用性断言。覆盖脚本按路径/哈希查重 → 导入 → 更新作者别名和标签 → 取流，另测上传、Range、过期签名、限流、SSE 可见性、禁用用户、越权、回收站和恢复。重置与物理删除仅用一次性夹具。50 条任一退化即停。

## 3. 数据与升级顺序

现有 src/db/schema.ts 定义 **9 表**。users 管账户、角色与封禁；refresh_tokens 存用户、token 和过期时间；api_tokens 独立管理服务密钥。media 关联 authors（删除置空）和 users（上传者限制删除），含 min_role、deleted_at、文件哈希、时长、media_info、source_meta、embedding vector(1024)。tags 经 media_tags 多对多关联；collections 按用户隔离，collection_media 以合集和媒体联合唯一。保留别名数组 GIN、标题/描述 trigram、向量 HNSW 和已有索引。

| 拟议增量 | 数据规则 |
|---|---|
| schema_migrations | 版本唯一、校验和、应用时间。首轮先只读比对真实表结构和版本，旧库无账本时视作待迁移，验证符合基线后登记。 |
| watch_progress、watch_history | 前者唯一 (user_id,media_id)，position_sec 默认 0、duration_sec 可空、completed 默认 false、last_watched_at 默认 now()，按用户和时间倒序索引。后者按播放会话记历史，避免每个心跳新增一行。拒绝过时版本覆盖，允许主动回退重看。 |
| device_sessions、refresh_tokens.device_id | 新关联可空；设备名、用户、最后活动、过期、撤销时间和令牌摘要。旧令牌仍可兑换，新设备令牌只存摘要，事务内单次轮换，撤销时同步失效设备会话。 |
| collections.kind、collection_media.position | kind 默认 favorite，position 可空。旧列表保持原排序；新系列/播放列表按位置、加入时间、媒体 ID 稳定排序，下一集跳过无权或已删除项。 |
| media.width/height/published_at、media_subtitles | 新列可空，异步补齐。字幕按媒体与相对文件名唯一，记录格式、语言和修改时间。 |
| jobs | 类型、参数、提交人、状态、进度、幂等键、重试次数、下次运行、租约、错误摘要和时间戳。待执行任务索引，活跃任务按键去重。 |

现状是 src/db/index.ts 在启动时运行 pushSchema，只过滤以 DROP 开头的语句，另有外键重建、触发器重建及过期清理。entrypoint.sh 尚无备份。**备份必须早于这些写操作**。

1. 先核验 PG_VERSION、目录所有权及实例状态，避免无条件删除 postmaster.pid。启动匹配的 PostgreSQL，识别空库和存量库。迁移协调器持有数据库咨询锁，预检扩展、校验和、空间和权限。无待执行项则不备份、不重放 DDL。
2. 有待执行项时，入口在启动应用前以 postgres 执行 pg_dump -Fc，写入 `$PGDATA/backups/` 下权限受限的临时文件；核验退出码、非空和 pg_restore --list 后原子改名。只轮转本程序成功归档，保留最近 5 份。失败立即阻断迁移，保留旧备份。首次 initdb 之后才创建备份目录。
3. Drizzle 模型与显式版本 SQL 同步评审，新增表、索引和可空或带默认值的列，使用 IF NOT EXISTS 和目录核验。事务内登记版本；禁止自动 push、删改旧列或重建旧约束。历史外键差异单列报告，保留既有清理功能。重复启动不得重复变更。成功后以 UID 10001 启动 Node。
4. 旧卷副本演练升级两次、备份失败、迁移中断和第六份轮转。恢复到独立空库比对行数、抽样哈希、关联、权限与播放，再验证旧镜像读取增量库。故障先停写并保留现场，切回验证过的卷。数据库归档不涵盖媒体文件，另保留上传和媒体卷快照；同卷备份不能覆盖磁盘故障。

## 4. Phase 1 服务边界与扩展

路由与薄控制器负责 HTTP 校验、身份和原响应。services 统一媒体、权限、混合检索、作者标签治理、进度、合集、设备、扫描及转码预览；repositories 封装 Drizzle、事务和复杂 SQL。mcp 与 jobs 都调用同一服务，传入操作者。按只读查询、写入、后台任务顺序迁移，每批跑契约测试。

- 新增 PUT /api/media/:id/progress、GET /api/me/continue、GET /api/me/history。服务端按本人和当前可见性过滤；游客保留本机记录。旧 GET /api/media 仅追加可选高度、时长区间和排序值，沿用 tags、authorExpr 与关键词/向量融合，缺向量时回退关键词。
- 新增 PUT /api/collections/:id/order、GET /api/collections/:id/next?mediaId=…；新增 GET /api/media/:id/subtitles、GET /api/stream/:id/subtitles/:trackId。同目录同名 srt/vtt/ass，校验真实路径及归属，签名绑定用途和轨道，Web 按需转换 WebVTT。
- 登录可选设备信息，复用 POST /api/auth/refresh；新增 GET /api/auth/devices、DELETE /api/auth/devices/:id。设备 JWT 绑定会话，吊销、封禁、改密后复核，旧 JWT 继续兼容。新增 GET /api/version 返回运行版本。
- 新增 POST /api/admin/jobs、GET /api/admin/jobs/:id。PostgreSQL 用 FOR UPDATE SKIP LOCKED 短事务认领，租约心跳、超时回收、退避和并发上限。扫描、ffprobe、缩略图/雪碧图、转码、向量、重复检测共用队列。旧 scan 等待结果，异步入口返回任务 ID。SSE 新增 job.progress，显式限定提交者和授权管理员，避免现有非 media.updated 事件默认广播。

### MCP 清单

官方 @modelcontextprotocol/sdk 的 Streamable HTTP 挂载 /mcp，置于安全中间件之后、全局 JSON/prune 与 SPA 回退之前。强制 Bearer、校验 Origin、限流、Zod 严格对象及批量上限。服务身份映射明确，所有写入和运维记录操作者、工具、对象 ID、时间、结果、请求 ID，脱敏凭据及路径。

| 工具 | 输入与行为 |
|---|---|
| search_media | 关键词、语义权重、作者、标签表达式、分辨率、时长、分页 → 可见结果 |
| get_media_detail | 媒体 ID → 元数据和可用轨道 |
| list_authors_and_tags | 关键词、分页 → 作者与标签计数 |
| get_library_stats | 可选类型 → 库汇总 |
| find_duplicate_videos | 分页、哈希条件 → 候选分组，禁止删除 |
| update_media_metadata | ID、标题、简介、作者、可见性 → 更新结果 |
| manage_media_tags | 媒体 ID 列表、增删替换模式、标签 → 变更数 |
| merge_or_rename_tags | 来源 ID、目标 ID 或新名 → 事务合并关联并去重 |
| merge_or_rename_authors | 来源 ID、目标 ID 或新名 → 迁移作品并保留别名 |
| manage_collections | 创建、添加或移除成员 → 仅修改有权合集 |
| trigger_directory_scan | 受管目录 → 任务 ID |
| rebuild_embeddings | 媒体范围 → 任务 ID |
| get_job_status | 任务 ID → 授权范围内的状态与进度 |

资源为 media://stats、media://taxonomies、media://recent。不暴露物理删除、重置或任意文件操作。验证关闭、缺密钥、非法参数、越权、并发、审计与 13 工具/3 资源的真实客户端调用。在 docs/MCP.md 给出 Claude Desktop、Cursor 和通用客户端示例。

## 5. Phase 2 Web 与 PWA

```text
桌面折叠侧栏 / 手机底栏 + 悬浮搜索和快捷操作
├─ 首页 /                 继续观看 → 最近入库 → 推荐
├─ 探索 /library          视频墙 ↔ 创作者与标签索引 → /author/:id
├─ 收藏 /collections      收藏夹、系列、播放列表 → /view/:id
├─ 个人 /profile          历史、设备、外观、高级设置
└─ 管理 /admin            统计、用户、治理、任务、实验性功能
```

- 保留 /user/:id、/upload、/edit/:id 和 /admin/users、/admin/authors、/admin/tags 深链与权限。管理编辑入口与公开索引分离。Navbar、HomePage、MediaCard 采用默认深色、浅色/系统主题、16:9 封面、时长、清晰度和进度；悬停延迟加载预览，移开即停。高级设置可恢复图音。
- URL 保存标签 AND/OR、作者搜索多选、分辨率、时长、入库/发布/时长/进度/相关度排序及分页，一键清空。索引按视频数排序、搜索分页，作者页展示概览和视频墙。
- PlayerPage 复用签名续取，加入剧院模式、键盘操作、清晰度与元数据抽屉、字幕、续播、下一集、同作者及语义推荐。检查切换账号后的历史隔离、缓存失效、离线页与旧 SW 升级。
- AdminPage.tsx 已定义 mc-experimental 状态和切换函数，当前未见 JSX 使用。接通总开关，默认关闭；内容与带 Tooltip 的插件图标放在同一条件分支，开启后标题旁新标签打开 https://github.com/WLGH01/hanime-dl，设置 noopener noreferrer。关闭后链接从 DOM 和键盘焦点序列消失。
- 验收桌面/移动、深浅主题、刷新与分享、键盘、弱网、PWA 更新、旧深链和中英文；运行 Web 构建与交互回归。

## 6. Phase 3 Android TV

| 模块 | 实施与验收 |
|---|---|
| MainActivity、HomeScreen、TvMediaCard、MediaChips | 展开式侧栏含首页、库、搜索、作者/标签、收藏续播、设置。焦点驱动 Hero 渐变，16:9 横排和网格、进度/时长。稳定 ID、焦点恢复、居中滚动、缩放描边，Coil 下采样和双缓存。实机测连续按键与 60fps 帧耗时。 |
| SettingsScreen、根主题 | LocalDensity 从原始 Density 单次计算，保留字体比例，70%–130% 每步 5%，默认 100%，实时预览并持久化。安全边距独立处理，实测 720p/1080p/4K、16:9/21:9 和 Overscan。 |
| ApiClient、MediaCenterApi、Models、MainViewModel | 当前 SharedPreferences 只存访问令牌，部分 401 直接清除。新增独立登录页、地址历史、连接测试、表单焦点和错误提示。按服务器隔离凭据，用 Keystore 加密并排除备份。并发 401 只刷新一次，原子保存双令牌、重放一次，瞬时断网保留会话。重启、过期、吊销及切服分别测试。 |
| 选择器、CollectionDialog、MediaDetailScreen | 接入组合筛选、混合搜索、历史、续播、合集排序和下一集。默认视频，保留 ImageViewerScreen 的高级入口。 |
| VideoPlayerScreen | 已禁用默认控制器，已有顶部和底部布局、4 秒隐藏。改为标题时间贴顶、极细进度与时长贴底，左右仅显示底条，2–3 秒淡出。支持跳转步长、倍速、适应/填充/原始、字幕、解码失败回退、签名续取和定时/暂停/退出上报。实测拖动时画面中央无遮挡。 |
| 更新模块、Manifest、Gradle | 启动异步查 WLGH01/MediaCenter Releases，可关闭和手动检查。按版本名和发布元数据中的 versionCode 比较，显示红点、日志和下载入口。核验包名、版本和签名，FileProvider 授权安装，按系统版本引导未知来源许可，由用户确认。 |

当前 applicationId=com.mediacenter.tv，minSdk 24、target/compile 35、版本 1.0.0 (1)。用 JDK 17、Gradle 8.10.2 验证 assembleDebug、assembleRelease 和签名升级。现有 Debug 安装若签名不同将无法原地覆盖，发布前明确迁移路径。

## 7. Phase 4 部署验收清单

- [ ] 保持 ghcr.io/wlgh01/mediacenter:latest、Container v2、bridge、非特权、3000/tcp 和 WebUI。逐项比对 XML 三个 rw 卷 /media、/app/uploads、/var/lib/postgresql/data 及宿主默认路径，不新增必填项。
- [ ] 保留 XML 的 JWT_SECRET、ADMIN_USERNAME、ADMIN_PASSWORD、UPLOAD_DIR、PORT、POSTGRES_USER、POSTGRES_PASSWORD、POSTGRES_DB。保留 PGDATA、DATABASE_URL、MEDIA_DIR、API_TOKEN、DB_POOL_SIZE、ALLOW_REGISTRATION、MIN_PASSWORD_LENGTH、CORS_ORIGIN、TRUST_PROXY、JSON_BODY_LIMIT、MAX_FILE_SIZE、SSL_CERT/SSL_KEY、SERVER_THUMBNAILS、ENTITY_DICT_PATH、EMBEDDING_*、RRF_K、SEMANTIC_* 等现有配置。
- [ ] Node 24、ffmpeg/ffprobe、pg_trgm、pgvector、pg_dump/pg_restore、应用非 root、Helmet/CSP、短时签名和 guest/user/owner/admin 四级权限逐项验证。当前 Dockerfile 未复制 LICENSE，补入最终镜像并核验 PolyForm Noncommercial 1.0.0。
- [ ] 单容器完成空卷初始化、存量卷升级、重复启动、故障恢复和播放。Compose 另测外部 PG16；当前入口会覆盖 DATABASE_URL，且只读容器、独立库扩展与内置初始化有冲突。拟用显式外部库模式、匹配扩展及备份目的卷，禁止误连空库。
- [ ] docker-build.yml 保留手动触发、Buildx、GHCR 推送和缓存。android-build.yml 当前仅手动构建 Debug Artifact，保留该流程，增设签名 Release、版本递增和 APK 发布资产校验。发布密钥仅走 CI Secrets。未经授权不推送镜像或发布版本。
- [ ] 更新 README.md、docs/API.md、docs/MCP.md，记录升级、恢复、客户端接入与版本兼容。各阶段自检通过后再推进。

## Phase 0 验证边界

本地 Node 22.20.0 下使用现有依赖，esbuild 服务端打包、Vite 生产构建和 PWA generateSW 在临时目录通过（60 个预缓存条目）。Vite 提示配置使用 __dirname 及部分压缩块超过 500 kB。此项不覆盖 Node 24 容器、类型检查、真实 HTTP 行为、数据库恢复、Gradle、电视实机或 CI 发布。未操作生产卷。后续阶段以各自验收结果为准。
