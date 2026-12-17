# MediaCenter MCP

服务随 Express 启动，默认关闭。显式配置 `MCP_ENABLED=true` 和独立随机 `MCP_TOKEN`。若未设置独立令牌，服务会回退到环境变量 `API_TOKEN`。均为空时端点关闭。数据库令牌和普通 JWT 不用于 MCP。该入口具有 api 服务账户的管理员权限，使用 HTTPS 或受控本地隧道，避免把密钥写入 URL、版本库或日志。

端点为 `POST /mcp`，使用无状态 Streamable HTTP、JSON 响应，要求 `Authorization: Bearer <token>`。带 Origin 的请求仅接受同源。每个 IP 每分钟 120 次。禁用时返回 404，认证失败返回 401。示例中的域名需换成已部署新版服务的实际地址。

## Claude Desktop

使用支持 stdio 的本地桥接工具 mcp-remote 时，可在 Claude Desktop 的 MCP 配置中使用以下示例。先在运行客户端的环境中提供 MCP_TOKEN，确认桥接工具来自可信安装来源。示例依赖本地已安装并在 PATH 中可用的 mcp-remote。

```json
{
  "mcpServers": {
    "mediacenter": {
      "command": "mcp-remote",
      "args": ["https://media.example.org/mcp", "--header", "Authorization:Bearer ${MCP_TOKEN}"]
    }
  }
}
```

## Cursor

在个人 MCP 配置中使用 HTTP 端点。替换占位符并保护本地配置文件。

```json
{
  "mcpServers": {
    "mediacenter": {
      "url": "https://media.example.org/mcp",
      "headers": { "Authorization": "Bearer <MCP_TOKEN>" }
    }
  }
}
```

## 通用客户端

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const client = new Client({name:'library',version:'1'})
await client.connect(new StreamableHTTPClientTransport(new URL('https://media.example.org/mcp'), {
  requestInit:{headers:{Authorization:'Bearer '+process.env.MCP_TOKEN}}
}))
try {
  console.log(await client.listTools())
  console.log(await client.readResource({uri:'media://stats'}))
  console.log(await client.callTool({name:'search_media',arguments:{search:'海洋',minHeight:1080,limit:10}}))
} finally { await client.close() }
```

## 能力边界

- 检索工具包括 search_media、get_media_detail、list_authors_and_tags、get_library_stats、find_duplicate_videos。search_media 默认检索视频，支持 tags、authorExpr、authorId、minHeight、maxHeight、minDuration、maxDuration、semanticWeight、page、limit。未配置向量服务时回退关键词。
- 整理工具包括 update_media_metadata、manage_media_tags、merge_or_rename_tags、merge_or_rename_authors 和 manage_collections。合并会将关联转移到目标并移除来源分类记录。使用 name 重命名或 targetId 合并，二选一。移除合集成员保留媒体文件。
- trigger_directory_scan 限制在 MC_SCAN_ROOT（默认 /media）内。rebuild_embeddings 支持按 mediaId 或全库提交。get_job_status 查询本服务账户的任务。写调用记录请求 ID、服务账户、目标 ID、操作名、时间和结果。无媒体物理删除、清库或任意命令工具。
- 资源为 media://stats、media://taxonomies、media://recent。完整参数类型通过 tools/list 获取。联调用例在 tests/integration.mjs，使用本地临时数据库和官方客户端，未连接真实媒体库。

## 容器接入与升级验证

Unraid 模板无新增必填项。需要 MCP 时额外传入 MCP_ENABLED 和独立 MCP_TOKEN，在反向代理中保留 /mcp 的 POST 请求及 Authorization 请求头。Compose 使用 .env，修改后须重建应用容器才会生效。MC_SCAN_ROOT 应对应实际挂载且可读的目录；默认 Compose 未挂载 /media 时，需先单独配置扫描根目录。上传目录和数据库备份目录不能作为通用扫描根目录。

验收顺序为 initialize、tools/list、resources/list，再调用 get_library_stats。仅在一次性环境执行写入、合并和扫描测试。停用时将 MCP_ENABLED 改为 false 并重建应用容器，保留原 REST 认证配置。MCP 的 /mcp 与 /api 路径独立，旧客户端无需配置 MCP。
