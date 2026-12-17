import { evaluateTagAst } from '../repositories/taxonomy';
import { outcome, type Context } from './context';
import { eq, and, asc, desc, count, ilike, inArray, notInArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { isUuid, uuidv4 } from '../utils/uuid';
import { getDatabase, schema } from '../db/index';
import { isString, isArray } from '../utils/env';
import { generateSignedUrl } from '../utils/signUrl';
import { parseExpr } from '../utils/exprParser';

/**
 * 收藏夹控制器
 * 收藏夹（collections）是每个用户私有的媒体分组；收藏夹内媒体多对多（collection_media）。
 */

/** 确保收藏夹属于当前登录用户，否则返回错误结果 */
async function ensureOwner(req: Context, collectionId: string) {
    const db = getDatabase();
    const rows = await db.select({ id: schema.collections.id, userId: schema.collections.userId }).from(schema.collections).where(eq(schema.collections.id, collectionId)).limit(1).execute();
    const c = rows[0];
    if (!c) {
        return outcome(404, { error: 'collection.notFound' });
    }
    if (c.userId !== req.user!.id) {
        return outcome(403, { error: 'collection.forbidden' });
    }
    return null;
}

/**
 * 我的收藏夹列表（含每个收藏夹的媒体数量）
 * GET /api/collections
 */
export async function listCollections(req: Context) {
    try {
        if (!req.user!.id) {
            return outcome(401, { error: 'auth.loginRequired' });
        }
        const db = getDatabase();
        const rows = await db
            .select({
                id: schema.collections.id,
                name: schema.collections.name,
                kind: schema.collections.kind,
                description: schema.collections.description,
                createdAt: schema.collections.createdAt,
                updatedAt: schema.collections.updatedAt,
                mediaCount: count(schema.collectionMedia.mediaId)
            })
            .from(schema.collections)
            .leftJoin(schema.collectionMedia, eq(schema.collections.id, schema.collectionMedia.collectionId))
            .where(eq(schema.collections.userId, req.user!.id))
            .groupBy(schema.collections.id)
            .orderBy(desc(schema.collections.updatedAt))
            .execute();

        return outcome(200, { collections: rows });
    } catch (err) {
        console.error('[Collection] 获取收藏夹列表失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 创建收藏夹
 * POST /api/collections
 * Body: { name: string; description?: string }
 */
export async function createCollection(req: Context) {
    try {
        if (!req.user!.id) {
            return outcome(401, { error: 'auth.loginRequired' });
        }
        const { name, description } = req.body;
        if (!isString(name) || !name.trim()) {
            return outcome(400, { error: 'collection.nameRequired' });
        }
        const trimmedName = name.trim().slice(0, 64);
        const trimmedDesc = isString(description) ? description.trim().slice(0, 256) : '';

        const db = getDatabase();
        const [collection] = await db
            .insert(schema.collections)
            .values({
                id: uuidv4(),
                name: trimmedName,
                kind: ['series', 'playlist'].includes(req.body.kind) ? req.body.kind : 'favorite',
                description: trimmedDesc,
                userId: req.user!.id
            })
            .returning()
            .execute();

        return outcome(201, { collection: { ...collection, mediaCount: 0 } });
    } catch (err) {
        console.error('[Collection] 创建收藏夹失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 更新收藏夹（改名/改描述）
 * PUT /api/collections/:id
 * Body: { name?: string; description?: string }
 */
export async function updateCollection(req: Context) {
    try {
        const { id } = req.params;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'collection.notFound' });
        }
        const denied = await ensureOwner(req, id);
        if (denied) return denied;

        const { name, description } = req.body;
        const updates: Record<string, unknown> = {};
        if (isString(name) && name.trim()) updates.name = name.trim().slice(0, 64);
        if (isString(description)) updates.description = description.trim().slice(0, 256);
        if (Object.keys(updates).length === 0) {
            return outcome(400, { error: 'collection.noUpdate' });
        }
        updates.updatedAt = new Date().toISOString();

        const db = getDatabase();
        const [collection] = await db.update(schema.collections).set(updates).where(eq(schema.collections.id, id)).returning().execute();

        return outcome(200, { collection });
    } catch (err) {
        console.error('[Collection] 更新收藏夹失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 删除收藏夹（连带收藏关系，不删除媒体本身）
 * DELETE /api/collections/:id
 */
export async function deleteCollection(req: Context) {
    try {
        const { id } = req.params;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'collection.notFound' });
        }
        const denied = await ensureOwner(req, id);
        if (denied) return denied;

        const db = getDatabase();
        await db.delete(schema.collections).where(eq(schema.collections.id, id)).execute();
        return outcome(200, { message: 'collection.deleted' });
    } catch (err) {
        console.error('[Collection] 删除收藏夹失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 收藏夹内的媒体列表（支持搜索 / 类型 / 作者 / 标签筛选，分页）
 * GET /api/collections/:id/media?page=1&limit=20&search=xxx&type=video&authorId=uuid&tags=A&(B|C)
 */
export async function listCollectionMedia(req: Context) {
    try {
        const { id } = req.params;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'collection.notFound' });
        }
        const denied = await ensureOwner(req, id);
        if (denied) return denied;

        const db = getDatabase();
        const qPage = isString(req.query.page) ? parseInt(req.query.page, 10) : NaN;
        const page = Math.max(1, qPage || 1);
        const qLimit = isString(req.query.limit) ? parseInt(req.query.limit, 10) : NaN;
        const noLimit = qLimit === 0;
        const limit = noLimit ? 0 : Math.min(100, Math.max(1, qLimit || 20));
        const offset = noLimit ? 0 : (page - 1) * limit;

        const search = isString(req.query.search) ? req.query.search.trim() : undefined;
        const type = isString(req.query.type) ? req.query.type : undefined;
        const authorId = isString(req.query.authorId) ? req.query.authorId : undefined;
        const tagsExpr = isString(req.query.tags) ? req.query.tags.trim() : undefined;
        const sortBy = isString(req.query.sortBy) ? req.query.sortBy : 'createdAt';
        const sortOrder = isString(req.query.sortOrder) && req.query.sortOrder.toLowerCase() === 'asc' ? 'asc' : 'desc';

        const conditions: SQL[] = [eq(schema.collectionMedia.collectionId, id)];
        // 排除已软删除的媒体
        conditions.push(isNull(schema.media.deletedAt));
        if (req.user?.role !== 'admin') {
            conditions.push(or(inArray(schema.media.minRole, ['guest', 'user']), and(eq(schema.media.minRole, 'owner'), eq(schema.media.uploaderId, req.user!.id!)))!);
        }
        if (search) {
            conditions.push(ilike(schema.media.title, `%${search}%`));
        }
        if (type) {
            conditions.push(ilike(schema.media.mimeType, `${type}/%`));
        }
        if (authorId) {
            conditions.push(eq(schema.media.authorId, authorId));
        }
        // 标签表达式筛选：?tags=A&(B|C)|D  支持 ! 排除
        if (tagsExpr) {
            try {
                const ast = parseExpr(tagsExpr);
                if (ast) {
                    if (ast.type === 'not') {
                        // 顶层 NOT → 只求 child，用 NOT IN 避免全量补集
                        const idSet = await evaluateTagAst(ast.child);
                        const ids = [...idSet];
                        if (ids.length > 0) {
                            conditions.push(notInArray(schema.collectionMedia.mediaId, ids));
                        }
                    } else {
                        const idSet = await evaluateTagAst(ast);
                        const ids = [...idSet];
                        if (ids.length === 0) {
                            return outcome(200, { items: [], pagination: { page, limit, total: 0, totalPages: 0, sortBy, sortOrder } });
                        }
                        // 限定在收藏夹内：先求交集，再查收藏夹
                        conditions.push(inArray(schema.media.id, ids));
                    }
                }
            } catch {
                return outcome(400, { error: 'media.invalidTagExpr' });
            }
        }

        const where = and(...conditions);

        // 总数
        const [countRes] = await db.select({ total: count() }).from(schema.collectionMedia).innerJoin(schema.media, eq(schema.collectionMedia.mediaId, schema.media.id)).where(where).execute();
        const total = Number(countRes?.total || 0);

        // 排序：createdAt（收藏时间）/ title / media 的 createdAt
        let orderBy: SQL;
        if (sortBy === 'position') orderBy = sql`collection_media.position nulls last,collection_media.created_at,media.id`;
        else if (sortBy === 'title') {
            orderBy = sortOrder === 'asc' ? asc(schema.media.title) : desc(schema.media.title);
        } else if (sortBy === 'mediaCreatedAt') {
            orderBy = sortOrder === 'asc' ? asc(schema.media.createdAt) : desc(schema.media.createdAt);
        } else {
            // 默认按收藏时间
            orderBy = sortOrder === 'asc' ? asc(schema.collectionMedia.createdAt) : desc(schema.collectionMedia.createdAt);
        }

        let query = db
            .select({
                id: schema.media.id,
                title: schema.media.title,
                description: schema.media.description,
                mimeType: schema.media.mimeType,
                fileSize: schema.media.fileSize,
                duration: schema.media.duration,
                thumbPath: schema.media.thumbPath,
                createdAt: schema.media.createdAt,
                uploaderId: schema.media.uploaderId,
                uploaderName: schema.users.username,
                authorId: schema.media.authorId,
                authorName: schema.authors.name,
                favoritedAt: schema.collectionMedia.createdAt
            })
            .from(schema.collectionMedia)
            .innerJoin(schema.media, eq(schema.collectionMedia.mediaId, schema.media.id))
            .leftJoin(schema.users, eq(schema.media.uploaderId, schema.users.id))
            .leftJoin(schema.authors, eq(schema.media.authorId, schema.authors.id))
            .where(where)
            .orderBy(orderBy);

        if (!noLimit) query = query.limit(limit).offset(offset) as typeof query;
        const rows = await query.execute();

        // 生成签名链接 + 作者对象
        const items = rows.map((r) => {
            const { thumbPath, ...rest } = r;
            return {
                ...rest,
                author: r.authorId ? { id: r.authorId, name: r.authorName } : null,
                streamUrl: generateSignedUrl(r.id, 'stream', req.user?.id || null, { role: req.user?.role }),
                thumbUrl: thumbPath ? generateSignedUrl(r.id, 'thumb', req.user?.id || null, { expiresIn: 24 * 3600, role: req.user?.role }) : null
            };
        });

        return outcome(200, {
            items,
            pagination: { page, limit, total, totalPages: noLimit ? 1 : Math.ceil(total / limit), sortBy, sortOrder }
        });
    } catch (err) {
        console.error('[Collection] 获取收藏夹媒体失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 添加媒体到收藏夹（批量）
 * POST /api/collections/:id/media
 * Body: { mediaIds: string[] }
 */
export async function addMediaToCollection(req: Context) {
    try {
        const { id } = req.params;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'collection.notFound' });
        }
        const denied = await ensureOwner(req, id);
        if (denied) return denied;

        const { mediaIds } = req.body;
        const ids = isArray(mediaIds) ? mediaIds.filter(isString).filter(isUuid) : [];
        if (ids.length === 0) {
            return outcome(400, { error: 'collection.mediaRequired' });
        }

        const db = getDatabase();
        // 查询收藏夹里已存在的媒体，避免唯一冲突
        const existing = await db
            .select({ mediaId: schema.collectionMedia.mediaId })
            .from(schema.collectionMedia)
            .where(and(eq(schema.collectionMedia.collectionId, id), inArray(schema.collectionMedia.mediaId, ids)))
            .execute();
        const existingSet = new Set(existing.map((e) => e.mediaId));
        const toAdd = ids.filter((m) => !existingSet.has(m));
        if (toAdd.length > 0) {
            await db
                .insert(schema.collectionMedia)
                .values(toAdd.map((mediaId) => ({ collectionId: id, mediaId })))
                .execute();
        }

        await db.update(schema.collections).set({ updatedAt: new Date().toISOString() }).where(eq(schema.collections.id, id)).execute();

        return outcome(200, { message: 'collection.added', added: toAdd.length, skipped: ids.length - toAdd.length });
    } catch (err) {
        console.error('[Collection] 添加媒体失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 从收藏夹移除媒体
 * DELETE /api/collections/:id/media/:mediaId
 */
export async function removeMediaFromCollection(req: Context) {
    try {
        const { id, mediaId } = req.params;
        if (!isString(id) || !isUuid(id) || !isString(mediaId) || !isUuid(mediaId)) {
            return outcome(404, { error: 'collection.notFound' });
        }
        const denied = await ensureOwner(req, id);
        if (denied) return denied;

        const db = getDatabase();
        await db
            .delete(schema.collectionMedia)
            .where(and(eq(schema.collectionMedia.collectionId, id), eq(schema.collectionMedia.mediaId, mediaId)))
            .execute();

        await db.update(schema.collections).set({ updatedAt: new Date().toISOString() }).where(eq(schema.collections.id, id)).execute();

        return outcome(200, { message: 'collection.removed' });
    } catch (err) {
        console.error('[Collection] 移除媒体失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 查询某媒体被当前用户收藏在哪些收藏夹
 * GET /api/media/:id/collections
 */
export async function getMediaCollections(req: Context) {
    try {
        const { id } = req.params;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }
        if (!req.user!.id) {
            return outcome(200, { collectionIds: [] });
        }

        const db = getDatabase();
        const rows = await db
            .select({ collectionId: schema.collectionMedia.collectionId })
            .from(schema.collectionMedia)
            .innerJoin(schema.collections, eq(schema.collectionMedia.collectionId, schema.collections.id))
            .where(and(eq(schema.collectionMedia.mediaId, id), eq(schema.collections.userId, req.user!.id)))
            .execute();

        return outcome(200, { collectionIds: rows.map((r) => r.collectionId) });
    } catch (err) {
        console.error('[Collection] 查询媒体收藏状态失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}
