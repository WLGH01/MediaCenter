import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import rateLimit from 'express-rate-limit';
import { apiUserId } from '../db';
import { Failure } from '../repositories/db';
import * as media from '../services/media';
import * as collections from '../services/collection';
import { listAuthors } from '../services/authors';
import { listTags } from '../services/tags';
import { merge, manageTags } from '../services/governance';
import { duplicates } from '../services/processing';
import { submit, status } from '../jobs';
import type { Context } from '../services/context';

const token = process.env.MCP_TOKEN?.trim() || process.env.API_TOKEN;
export const enabled = process.env.MCP_ENABLED === 'true' && !!token;
const hash = (s: string) => createHash('sha256').update(s).digest();
const id = z.uuid(),
    name = z.string().trim().min(1).max(128);
const ids = z.array(id).min(1).max(100);
const pagination = { page: z.number().int().positive().optional(), limit: z.number().int().min(1).max(100).optional() };
const rename = z.strictObject({ id, targetId: id.optional(), name: name.optional() }).refine((p) => !!p.targetId !== !!p.name);
function createServer(actor: string) {
    const server = new McpServer({ name: 'MediaCenter', version: '2.0.0' });
    const user = { id: actor, username: 'api', role: 'admin' };
    const invoke = async (run: (c: Context) => Promise<{ status: number; body: unknown }>, params = {}, body = {}, query = {}) => {
        const result = await run({ user, params, body, query: Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])) });
        if (result.status >= 400) throw new Failure(result.status, 'operation rejected');
        return result.body;
    };
    const stats = () => invoke(media.getStats);
    const taxonomy = async (q = {}) => ({ authors: await invoke(listAuthors, {}, {}, q), tags: await invoke(listTags, {}, {}, q) });
    const recent = () => invoke(media.listMedia, {}, {}, { type: 'video', activeOnly: true, limit: 12 });
    function tool<T extends z.ZodObject>(key: string, description: string, input: T, run: (p: z.infer<T>) => Promise<unknown>, write = false) {
        server.registerTool(key, { description, inputSchema: input as z.ZodObject, annotations: { readOnlyHint: !write } }, async (args: unknown) => {
            const requestId = randomUUID();
            let ok = false;
            try {
                const result = await run(input.parse(args));
                ok = true;
                return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
            } catch (e) {
                return { isError: true, content: [{ type: 'text' as const, text: e instanceof Failure ? e.message : 'operation failed' }] };
            } finally {
                if (write)
                    console.info(
                        JSON.stringify({
                            event: 'mcp.write',
                            requestId,
                            actor,
                            tool: key,
                            ok,
                            time: new Date().toISOString(),
                            targets: Object.entries(args as object)
                                .filter(([k]) => /^(id|targetId|mediaIds?|collectionId)$/.test(k))
                                .map(([, v]) => v)
                        })
                    );
            }
        });
    }
    tool(
        'search_media',
        '关键词及向量混合检索视频，支持标签与作者表达式、分辨率和时长范围',
        z.strictObject({
            ...pagination,
            search: name.optional(),
            tags: name.optional(),
            authorExpr: name.optional(),
            authorId: id.optional(),
            minHeight: z.number().nonnegative().optional(),
            maxHeight: z.number().positive().optional(),
            minDuration: z.number().nonnegative().optional(),
            maxDuration: z.number().positive().optional(),
            semanticWeight: z.number().min(0).max(1).optional()
        }),
        (p) => invoke(media.listMedia, {}, {}, { ...p, type: 'video', activeOnly: true, sortBy: 'relevance', hybrid: true })
    );
    tool('get_media_detail', '按媒体 UUID 读取详情', z.strictObject({ id }), (p) => invoke(media.getMedia, p));
    tool('list_authors_and_tags', '分页检索作者和标签', z.strictObject({ ...pagination, search: name.optional() }), taxonomy);
    tool('get_library_stats', '获取媒体库汇总', z.strictObject({}), stats);
    tool('find_duplicate_videos', '按已有文件哈希分组，不删除文件', z.strictObject({ limit: pagination.limit }), (p) => duplicates(p.limit));
    tool(
        'update_media_metadata',
        '更新指定视频标题、简介、作者或可见等级',
        z.strictObject({ id, title: name.optional(), description: z.string().max(5000).optional(), author: name.optional(), minRole: z.enum(['guest', 'user', 'owner', 'admin']).optional() }),
        ({ id, ...body }) => invoke(media.updateMedia, { id }, body),
        true
    );
    tool(
        'manage_media_tags',
        '为指定媒体批量添加、移除或替换标签',
        z.strictObject({ mediaIds: ids, tags: z.array(name).min(1).max(100), mode: z.enum(['add', 'remove', 'replace']) }),
        (p) => manageTags(p.mediaIds, p.tags, p.mode),
        true
    );
    for (const kind of ['tags', 'authors'] as const)
        tool('merge_or_rename_' + kind, '指定 name 重命名，或指定 targetId 合并关联与别名', rename, (p) => merge(kind, p.id, p.targetId, p.name), true);
    tool(
        'manage_collections',
        '创建合集、添加成员、移除单个成员，保留媒体文件',
        z.strictObject({ action: z.enum(['create', 'add', 'remove']), name: name.optional(), collectionId: id.optional(), mediaIds: ids.optional(), mediaId: id.optional() }),
        (p) => {
            if (p.action === 'create') return invoke(collections.createCollection, {}, { name: name.parse(p.name), kind: 'series' });
            const params = { id: id.parse(p.collectionId) };
            return p.action === 'add'
                ? invoke(collections.addMediaToCollection, params, { mediaIds: ids.parse(p.mediaIds) })
                : invoke(collections.removeMediaFromCollection, { ...params, mediaId: id.parse(p.mediaId) });
        },
        true
    );
    tool('trigger_directory_scan', '提交受管根目录内的扫描任务', z.strictObject({ path: z.string().min(1).max(2048) }), (p) => submit(actor, { kind: 'scan', path: p.path }), true);
    tool('rebuild_embeddings', '为单个媒体或全部视频重建语义向量', z.strictObject({ mediaId: id.optional() }), (p) => submit(actor, { kind: 'embedding', mediaId: p.mediaId }), true);
    tool('get_job_status', '按任务 UUID 查看当前服务账户的进度', z.strictObject({ id }), (p) => status(p.id, actor));
    for (const [key, read] of Object.entries({ stats, taxonomies: taxonomy, recent })) {
        server.registerResource(key, 'media://' + key, { mimeType: 'application/json' }, async (uri) => ({
            contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await read()) }]
        }));
    }
    return server;
}
export function mount(app: Express) {
    app.all('/mcp', rateLimit({ windowMs: 60000, limit: 120 }), async (req, res) => {
        if (!enabled || !token || !apiUserId) {
            res.sendStatus(404);
            return;
        }
        const origin = req.get('origin');
        if (origin && origin !== req.protocol + '://' + req.get('host')) {
            res.sendStatus(403);
            return;
        }
        if (!timingSafeEqual(hash(req.get('authorization') || ''), hash('Bearer ' + token))) {
            res.sendStatus(401);
            return;
        }
        if (req.method !== 'POST') {
            res.set('Allow', 'POST').sendStatus(405);
            return;
        }
        const server = createServer(apiUserId);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on('close', () => {
            void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res);
    });
}
