# Phase 1 后端接口与升级说明

所有路径相对于 /api。旧接口见 [冻结清单](../REFACTOR_PLAN.md)。沿用 Bearer 认证、四级权限与 JSON 清理规则，空数组或 null 字段可能省略。客户端按空数组和缺省值兼容。旧的音频和图片默认行为不变。

| 方法与路径 | 约定 |
|---|---|
| POST /auth/login | 在 username、password 之外传可选 deviceName 启用设备会话。JWT 默认 7 天，设备刷新有效期 TV_SESSION_DAYS 默认 90 天，普通登录仍为 30 天。 |
| POST /auth/refresh | 不带过期 Authorization，传 refreshToken。事务轮换，成功时同时替换 token 和 refreshToken。客户端串行刷新，网络错误不清除本地登录。 |
| GET /auth/devices、DELETE /auth/devices/:id | 查看及撤销本人设备。设备访问令牌在后续请求复核，已发出的签名地址保持短时有效。旧 logout 仍清除该账户的所有刷新凭据。 |
| PUT /media/:id/progress | 登录用户传 positionSec，可选 durationSec、completed、revision、sessionId。首次响应返回 sessionId 和 revision，后续心跳回传这两个值。同一会话合并历史，版本冲突返回 409。 |
| GET /me/continue、GET /me/history | 仅本人当前可见媒体，按最近观看排序，limit 为 1–100。续播排除播放完成和零进度。 |
| GET /media | 可选 minHeight、maxHeight、minDuration、maxDuration、activeOnly=true、hybrid=true、semanticWeight。混合搜索配合 search 和 sortBy=relevance，需 1024 维向量。新增排序 duration、progress、publishedAt。 |
| POST /collections | 可选 kind 为 series 或 playlist，默认 favorite。原成员增删接口不变。 |
| PUT /collections/:id/order | 提交完整且不重复的 mediaIds 数组，成员变更返回 409。成员列表用 sortBy=position。 |
| GET /collections/:id/next?mediaId=… | 仅本人合集，按位置、加入时间和 ID 选下一条可见视频，返回 hasNext 和可选 nextId。 |
| GET /media/:id/subtitles | 同目录同名 SRT、VTT、ASS，可带语言后缀。返回 tracks。使用返回的 /stream/:id/subtitles/:trackId 签名地址，可追加 &format=vtt。ASS 转换仅保留基础文本和时间。 |
| POST /admin/jobs | 管理员提交 kind。scan 传 path，probe、thumbnail、sprite、transcode 传 mediaId，embedding 可省略 mediaId，duplicates 无参数。返回 202 和 id。transcode 生成 15 秒预览。 |
| GET /admin/jobs/:id | 仅管理任务提交者，状态 pending、running、done、failed。/events 追加 job.progress，任务事件只向同身份推送。单实例每次处理一个任务，租约 2 分钟、30 秒心跳、最多执行三次。旧 /admin/scan 仍等待结果。 |
| GET /version | APP_VERSION 或当前默认 1.0.0。 |

## 升级边界

单容器保持 PG18。entrypoint 在匹配数据库主版本并启动 PostgreSQL 后，以 postgres 运行迁移预检；应用以 mediacenter 身份运行。存量库首次登记前先备份至 PGDATA/backups，使用 pg_dump -Fc、pg_restore --list 和原子改名，保留本程序最近五份。空库直接建表。重复启动比对版本与校验和；不再运行自动 pushSchema。单独运行 Node 升级已有数据库时，需配置持久目录 MC_BACKUP_DIR 并提供匹配版本的 pg_dump、pg_restore。

失败时不要清空数据目录或改写账本。先保留原卷，检查磁盘、权限、扩展和主版本，再用匹配版本的 pg_restore 在另一空库恢复验证。备份仅覆盖数据库，不包含媒体、上传目录、集群角色或外部配置。仍需独立快照。既有管理员 reset-db、媒体删除和批量删除保留原破坏性语义，不用于升级。严禁在生产环境运行重置测试。

## 验证

- `npm run typecheck`、`npm run build`、`npm test`。测试自建回环地址 PGlite、临时媒体目录和模拟 Embedding 服务，不使用部署地址。安装 FFmpeg 和 ffprobe 后设 `MC_REAL_VIDEO=1`，增加真实上传、导入和转码检查。
- 迁移测试覆盖存量表、模拟备份失败、重复启动、校验和异常、模拟归档轮转。PGlite 不替代真实多进程 PostgreSQL。上线前另在旧卷副本演练 Docker 启动、真实 pg_dump/pg_restore 恢复、异常断电与回滚，不直接跨大版本复用 PGDATA。
- [MCP 接入与工具](MCP.md)
