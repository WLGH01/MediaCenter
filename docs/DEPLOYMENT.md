# MediaCenter 升级、验收和恢复

## 先区分构建、发布和部署

向 main 推送源码不会自动发布。Actions 中的 Docker 和 Android TV 工作流均需手动触发。两个 publish 选项默认关闭。验证通过后仍需另外确认发布与上线。验证用的 mediacenter:verify 只存在于临时运行器中。Docker 构建记录不包含可供部署的镜像。

## Unraid 单容器

沿用 [mediacenter.xml](../mediacenter.xml) 的 Container v2 模板、bridge、非特权模式、容器 3000/tcp 和 WebUI。镜像仍为 `ghcr.io/wlgh01/mediacenter:latest`。示例宿主端口 3023 只映射到容器的 3000，旧映射保持不变。

| 路径 | 模板默认宿主路径 | 用途 |
| --- | --- | --- |
| /media | /mnt/user/resource/MediaCenter | 受管媒体库，rw |
| /app/uploads | /mnt/user/appdata/mediacenter/uploads | 上传与衍生文件，rw |
| /var/lib/postgresql/data | /mnt/user/appdata/mediacenter/postgres | PGDATA 与 backups，rw |

1. 记录当前镜像摘要、模板、端口、网络、环境变量和实际卷源。核对三个源目录都已挂载。老库目录的 PG_VERSION 必须为 18。空挂载可能是阵列未就绪或目录拼错，不能凭目录为空判断是新装。
2. 保留 JWT_SECRET、ADMIN_USERNAME、ADMIN_PASSWORD、UPLOAD_DIR、PORT、POSTGRES_USER、POSTGRES_PASSWORD、POSTGRES_DB、API_TOKEN 及所有现有代理、SSL 和向量参数。管理员账号在启动时由环境变量同步。已有库请勿更换数据库名或密码。不要将含密钥的配置提交到仓库。
3. 在停止写入后记录用户、媒体、收藏和标签数量。额外保存一份离机逻辑备份和媒体文件快照。检查备份所在卷的剩余空间。保留旧镜像摘要用于回退。
4. 内置数据库在容器内监听回环地址。全新空目录初始化 PG18；非空无 PG_VERSION、主版本不匹配、原数据库不存在或迁移校验和异常会停止。已有卷不递归修改所有者，不删除 postmaster.pid。Node 应用以 UID 10001 运行。若旧数据权限异常，应先离线检查原 UID 和 ACL。
5. 升级在事务内取得 advisory lock。有待执行迁移且 public 非空时先运行 `pg_dump -Fc`，写入 `$PGDATA/backups/*.partial`，检查文件非空和 `pg_restore --list`，成功后改名为 `mc-时间戳-UUID.dump`。按名称保留最近五份匹配的归档；同一备份目录仅供一个库使用。迁移失败回滚，保留归档。重复启动无待执行迁移时不新增归档。
6. 放行写入前检查 `GET /api/version`、首页、管理员和普通用户访问、API_TOKEN、旧脚本、签名播放与 Range 206。复核原行数、抽样路径、收藏夹、历史以及挂载点。非 localhost 的 PWA 需要可信 HTTPS。

## 外置数据库与 Compose

- Compose 显式选择 `MC_DB_MODE=external`，使用 PostgreSQL 16 及 pgvector，保留 pgdata 卷名。独立容器还需提供指向现有目标库的 DATABASE_URL、持久化 MC_BACKUP_DIR 和可写上传目录，以 UID 10001 运行。无凭据、数据库不存在或连接失败即停止。不要将原 PG16 卷直接交给 PG18，也不要直接切换既有集群的系统库、排序规则或数据库发行版。
- 旧 Compose 部署需先确认实际业务数据在内置库还是 db 服务。以前的入口覆盖 DATABASE_URL，不能仅凭服务名判定。检查项目名与实际卷名，对旧库先逻辑导出，恢复到独立匹配的 PG16 实例，再核对数据。新的 db 镜像基于 pgvector/pgvector:pg16，既有 Alpine 数据目录建议走逻辑迁移。
- 默认从 POSTGRES_PASSWORD 构造连接串；显式 DATABASE_URL 优先，用户名与密码须 URL 编码。备份和迁移应直连同一库，避免代理分流。独立库须提供 pg_trgm 与 vector 及创建权限，已有扩展可预先由 DBA 安装。外置模式根文件系统只读，使用 /tmp 临时文件系统和独立的 /backups 持久卷。
- 空外置库默认拒绝。仅首次新装并核对目标后临时使用 MC_ALLOW_EMPTY_DB=true。下次启动恢复默认。不要执行 `docker compose down -v` 清理存量环境。

## 故障恢复

保持旧卷不变，先在隔离环境中演练。遇到校验和不符、归档损坏、主版本不符或空间不足，停止升级，记录日志并排除原因。不要通过改迁移台账或删除锁文件跳过检查。

在已配置 PostgreSQL 客户端认证的隔离主机上，使用具有匹配扩展与所需角色的全新恢复集群。以下变量指向已确认的归档及新库名。确认 PGHOST、PGPORT、PGUSER 指向恢复环境。使用与归档兼容的客户端，避免把密码放进命令行。

```sh
set -eu
: "${ARCHIVE:?}" "${RESTORE_DB:?}" "${PGHOST:?}" "${PGUSER:?}"
pg_restore --list "$ARCHIVE" > restore-contents.txt
createdb --template=template0 "$RESTORE_DB"
pg_restore --exit-on-error --single-transaction --dbname="$RESTORE_DB" "$ARCHIVE"
psql -X -v ON_ERROR_STOP=1 -d "$RESTORE_DB" -c 'SELECT count(*) FROM users; SELECT count(*) FROM media; SELECT count(*) FROM collections;'
```

恢复过程不要使用 --clean。逻辑备份不包含角色、媒体或上传文件，需单独还原匹配的角色及文件快照。用旧镜像摘要连接恢复副本，验证后才考虑切换。若升级后已有写入，应先停止服务并导出增量，避免回退时覆盖新数据。切换、发布及线上部署须单独确认。

## GitHub Actions 与 TV 升级

- Docker 默认只校验，包含一次性 PG18 库、旧库哨兵记录、阻断备份的故障注入、空库恢复、重复启动、PG16 Compose 重建、API 及媒体回归。容器脚本要求 GitHub 托管的临时运行器。仅 main 显式选择发布后才将本次验证过的镜像打包交给独立发布任务，使用 GITHUB_TOKEN 写入 GHCR。
- TV 保留 debug artifact；普通验证运行 JDK 17、Gradle 8.10.2、SDK 35、Release 编译和一次性签名校验。测试密钥不可用于发布。正式发布前修改 android-tv/app/build.gradle.kts 的 versionName 和 versionCode，确保均递增。Release 使用 tv-vX.Y.Z 标签，说明中包含 versionCode，客户端按版本及签名检查。
- 生产签名仅在 GitHub Secrets 配置 TV_KEYSTORE_B64、TV_KEY_ALIAS、TV_STORE_PASSWORD、TV_KEY_PASSWORD、TV_CERT_SHA256。指纹为不含冒号的小写 64 位十六进制。发布任务校验签名、包名和版本，上传草稿并下载比对资产后才正式发布。验证运行不会访问正式密钥。
- 旧 Debug 包若签名不一致，不能原地覆盖。先确认服务器端进度已同步，记录地址与本机偏好。仅在用户确认本机数据处理方式后迁移至正式签名版本。后续升级保持同一签名，Android 安装仍需用户在系统界面确认。

## Phase 4 验收记录

| 验证 | 结果与范围 |
| --- | --- |
| [Docker #18](https://github.com/WLGH01/MediaCenter/actions/runs/50147373941) | 7f0bb22 通过镜像构建、Unraid XML 契约、隔离容器及数据库恢复测试、类型检查和 API 回归。发布跳过。 |
| [Android TV #32](https://github.com/WLGH01/MediaCenter/actions/runs/50148539542) | 844c15e 通过 Debug 和 Release 编译、临时证书签名、包名与版本检查、页面与焦点测试。已生成 Debug APK 和预览，发布跳过。 |

本次使用临时测试数据。未对真实 Unraid 主机、生产卷副本或物理断电进行演练。正式签名、镜像发布和线上切换未执行。上线前仍需核对实际挂载、PG_VERSION、备份与恢复可用性。
