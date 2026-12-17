import { videoIndex } from '../repositories/videoIndex';
import { outcome, type Context } from './context';
import { eq, and, count, isNull, like, or, sql, asc, desc, inArray, type SQL } from 'drizzle-orm';
import { getDatabase, schema } from '../db/index';
import { isString, isArray, isUndefined } from '../utils/env';
import { invalidateSearchCache } from '../utils/searchCache';

/**
 * 获取作者列表（支持分页和搜索）
 * GET /api/authors?page=1&limit=20&search=xxx
 */
export async function listAuthors(req: Context) {
    try {
        const db = getDatabase();
        const page = Math.max(1, parseInt(req.query.page as string) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
        const offset = (page - 1) * limit;
        const search = (req.query.search as string)?.trim();
        if (req.query.type === 'video') return videoIndex('authors', req, page, limit, search);
        // 排序：name | mediaCount（authors 表无 createdAt 列）
        const sortBy = isString(req.query.sortBy) ? req.query.sortBy : 'name';
        const sortOrder = isString(req.query.sortOrder) && req.query.sortOrder.toLowerCase() === 'asc' ? 'asc' : 'desc';
        let orderBy: SQL;
        if (sortBy === 'mediaCount') {
            orderBy = sortOrder === 'asc' ? sql`count(${schema.media.id}) asc` : sql`count(${schema.media.id}) desc`;
        } else {
            orderBy = sortOrder === 'asc' ? asc(schema.authors.name) : desc(schema.authors.name);
        }

        // 构建 WHERE 条件：搜索名称、别名或链接
        const where = search
            ? or(
                  like(schema.authors.name, `%${search}%`),
                  sql`EXISTS (SELECT 1 FROM unnest(${schema.authors.altNames}) AS alt WHERE alt ILIKE ${`%${search}%`})`,
                  sql`EXISTS (SELECT 1 FROM unnest(${schema.authors.urls}) AS url WHERE url ILIKE ${`%${search}%`})`
              )
            : undefined;

        // 查总数
        const [countResult] = await db.select({ total: count() }).from(schema.authors).where(where).execute();
        const total = countResult?.total ?? 0;

        const result = await db
            .select({
                id: schema.authors.id,
                name: schema.authors.name,
                altNames: schema.authors.altNames,
                urls: schema.authors.urls,
                mediaCount: count(schema.media.id)
            })
            .from(schema.authors)
            .leftJoin(schema.media, and(eq(schema.media.authorId, schema.authors.id), isNull(schema.media.deletedAt)))
            .where(where)
            .groupBy(schema.authors.id, schema.authors.name, schema.authors.altNames, schema.authors.urls)
            .orderBy(orderBy)
            .limit(limit)
            .offset(offset)
            .execute();

        return outcome(200, {
            authors: result,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (err) {
        console.error('[Authors] 获取列表失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 获取作者公开主页信息
 * GET /api/authors/:id
 * 返回作者信息 + 按「当前用户可见范围」过滤的媒体统计
 */
export async function getAuthor(req: Context) {
    try {
        const db = getDatabase();
        const { id } = req.params;
        if (!isString(id) || !id) {
            return outcome(400, { error: 'author.invalidId' });
        }

        const [author] = await db
            .select({
                id: schema.authors.id,
                name: schema.authors.name,
                altNames: schema.authors.altNames,
                urls: schema.authors.urls
            })
            .from(schema.authors)
            .where(eq(schema.authors.id, id))
            .limit(1)
            .execute();

        if (!author) {
            return outcome(404, { error: 'author.notFound' });
        }

        // 媒体统计：authorId = id 且按当前用户可见性过滤（与 listMedia 一致）
        const userRole = req.user?.role ?? 'guest';
        const conditions = [eq(schema.media.authorId, id)];
        if (userRole !== 'admin') {
            if (req.user?.id) {
                conditions.push(or(inArray(schema.media.minRole, ['guest', 'user']), and(eq(schema.media.minRole, 'owner'), eq(schema.media.uploaderId, req.user.id)))!);
            } else {
                conditions.push(eq(schema.media.minRole, 'guest'));
            }
        }
        const where = and(...conditions);

        const [agg] = await db.select({ total: count() }).from(schema.media).where(where).execute();

        const typeRows = await db.select({ mimeType: schema.media.mimeType, c: count() }).from(schema.media).where(where).groupBy(schema.media.mimeType).execute();
        let video = 0;
        let audio = 0;
        let image = 0;
        for (const r of typeRows) {
            const m = (r.mimeType || '').toLowerCase();
            const c = Number(r.c || 0);
            if (m.startsWith('video/')) video += c;
            else if (m.startsWith('audio/')) audio += c;
            else if (m.startsWith('image/')) image += c;
        }

        return outcome(200, {
            author: {
                ...author,
                mediaCount: Number(agg?.total || 0)
            },
            stats: {
                total: Number(agg?.total || 0),
                video,
                audio,
                image
            }
        });
    } catch (err) {
        console.error('[Authors] 获取作者失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 创建作者
 * POST /api/authors
 * Body: { name: string; altNames?: string[]; urls?: string[] }
 */
export async function createAuthor(req: Context) {
    try {
        const { name, altNames, urls }: { name?: string; altNames?: string[]; urls?: string[] } = req.body;
        if (!isString(name)) {
            return outcome(400, { error: 'author.nameEmpty' });
        }

        const trimmed = name.trim();
        const db = getDatabase();

        // 检查是否已存在
        const existing = await db.select({ id: schema.authors.id }).from(schema.authors).where(eq(schema.authors.name, trimmed)).limit(1).execute();

        if (existing[0]) {
            return outcome(409, { error: 'author.exists' });
        }

        const [author] = await db
            .insert(schema.authors)
            .values({
                name: trimmed,
                altNames: isArray(altNames) ? altNames : [],
                urls: isArray(urls) ? urls : []
            })
            .returning()
            .execute();

        return outcome(201, { author });
    } catch (err) {
        console.error('[Authors] 创建失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 更新作者
 * PUT /api/authors/:id
 * Body: { name?: string; altNames?: string[]; urls?: string[] }
 */
export async function updateAuthor(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id)) {
            return outcome(400, { error: 'author.invalidParam' });
        }
        const { name, altNames, urls }: { name?: string; altNames?: string[]; urls?: string[] } = req.body;
        const db = getDatabase();

        const existing = await db.select({ id: schema.authors.id }).from(schema.authors).where(eq(schema.authors.id, id)).limit(1).execute();

        if (!existing[0]) {
            return outcome(404, { error: 'author.notFound' });
        }

        const updates: Record<string, unknown> = {};
        if (isString(name)) {
            updates.name = name.trim();
        }
        if (!isUndefined(altNames)) {
            updates.altNames = isArray(altNames) ? altNames : [];
        }
        if (!isUndefined(urls)) {
            updates.urls = isArray(urls) ? urls : [];
        }

        if (Object.keys(updates).length === 0) {
            return outcome(400, { error: 'author.noUpdate' });
        }

        await db.update(schema.authors).set(updates).where(eq(schema.authors.id, id)).execute();

        const [author] = await db.select().from(schema.authors).where(eq(schema.authors.id, id)).limit(1).execute();

        return outcome(200, { author });
    } catch (err) {
        console.error('[Authors] 更新失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 删除作者
 * DELETE /api/authors/:id
 */
export async function deleteAuthor(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id)) {
            return outcome(400, { error: 'author.invalidParam' });
        }
        const db = getDatabase();

        const existing = await db.select({ id: schema.authors.id }).from(schema.authors).where(eq(schema.authors.id, id)).limit(1).execute();

        if (!existing[0]) {
            return outcome(404, { error: 'author.notFound' });
        }

        await db.delete(schema.authors).where(eq(schema.authors.id, id)).execute();

        invalidateSearchCache();
        return outcome(200, { message: 'admin.authorDeleted' });
    } catch (err) {
        console.error('[Authors] 删除失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}
