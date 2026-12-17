import { isString, isNotEmpty } from '../utils/env';
import { getDatabase, schema } from '../db';
import { eq, or, sql, inArray, isNull } from 'drizzle-orm';
import { evaluateExpr, type ExprNode } from '../utils/exprParser';
// ========== 表达式求值器（标签 / 作者维度）==========

/** 获取所有未删除的媒体 ID（NOT 运算全集） */
export async function getAllMediaIds(): Promise<Set<string>> {
    const db = getDatabase();
    const rows = await db.select({ id: schema.media.id }).from(schema.media).where(isNull(schema.media.deletedAt)).execute();
    return new Set(rows.map((r) => r.id));
}

/** 标签维度求值：叶子 → 匹配 tags.name / altNames */
export async function evaluateTagAst(node: ExprNode): Promise<Set<string>> {
    return evaluateExpr(
        node,
        async (name) => {
            const db = getDatabase();
            const rows = await db
                .select({ mediaId: schema.mediaTags.mediaId })
                .from(schema.mediaTags)
                .innerJoin(schema.tags, eq(schema.mediaTags.tagId, schema.tags.id))
                .where(or(eq(schema.tags.name, name), sql`${name} = ANY(${schema.tags.altNames})`))
                .execute();
            return new Set(rows.map((r) => r.mediaId));
        },
        getAllMediaIds
    );
}

/** 作者维度求值：叶子 → 匹配 authors.name / altNames → 反查 media */
export async function evaluateAuthorAst(node: ExprNode): Promise<Set<string>> {
    return evaluateExpr(
        node,
        async (name) => {
            const db = getDatabase();
            const authorRows = await db
                .select({ id: schema.authors.id })
                .from(schema.authors)
                .where(or(eq(schema.authors.name, name), sql`${name} = ANY(${schema.authors.altNames})`))
                .execute();
            const authorIds = authorRows.map((a) => a.id);
            if (authorIds.length === 0) return new Set<string>();

            const mediaRows = await db.select({ id: schema.media.id }).from(schema.media).where(inArray(schema.media.authorId, authorIds)).execute();
            return new Set(mediaRows.map((r) => r.id));
        },
        getAllMediaIds
    );
}

// ========== 标签同步 ==========

/**
 * 同步媒体标签：创建不存在的标签，建立关联，移除旧关联
 * @param db - 数据库实例
 * @param mediaId - 媒体 ID
 * @param tagNames - 标签名称数组
 * @returns 标签列表 [{ id, name }]
 */
export async function syncMediaTags(db: ReturnType<typeof getDatabase>, mediaId: string, tagNames: string[], userRole: string): Promise<{ id: string; name: string }[]> {
    // 1. 批量查找已有标签
    const names = tagNames
        .map((n) => n.trim())
        .filter(isNotEmpty)
        .unique();
    if (names.length === 0) return [];

    const existingTags = await db.select({ id: schema.tags.id, name: schema.tags.name }).from(schema.tags).where(inArray(schema.tags.name, names)).execute();

    const existingMap = new Map(existingTags.map((t) => [t.name, t]));
    const tagRecords: { id: string; name: string }[] = [...existingTags];

    // 2. 检查是否有不存在的标签
    const newNames = names.filter((n) => !existingMap.has(n));
    if (newNames.length > 0) {
        if (userRole !== 'admin') {
            // 非管理员不能创建新标签（但可以关联已有标签）
            throw new Error('media.forbiddenTag');
        }
        const inserted = await db
            .insert(schema.tags)
            .values(newNames.map((name) => ({ name })))
            .returning({ id: schema.tags.id, name: schema.tags.name })
            .execute();
        tagRecords.push(...inserted);
    }

    // 2. 删除旧的关联
    await db.delete(schema.mediaTags).where(eq(schema.mediaTags.mediaId, mediaId)).execute();

    // 3. 建立新的关联
    if (tagRecords.length > 0) {
        await db
            .insert(schema.mediaTags)
            .values(tagRecords.map((t) => ({ mediaId, tagId: t.id })))
            .execute();
    }

    return tagRecords;
}

/**
 * 为媒体列表批量加载标签
 * @param mediaIds - 媒体 ID 数组
 * @returns Map<mediaId, tags[]>
 */
export async function loadTagsForMedia(mediaIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
    if (mediaIds.length === 0) return new Map();
    const db = getDatabase();
    const tagMap = new Map<string, { id: string; name: string }[]>();
    const BATCH = 5000;

    for (let i = 0; i < mediaIds.length; i += BATCH) {
        const batch = mediaIds.slice(i, i + BATCH);
        const rows = await db
            .select({
                mediaId: schema.mediaTags.mediaId,
                tagId: schema.tags.id,
                tagName: schema.tags.name
            })
            .from(schema.mediaTags)
            .innerJoin(schema.tags, eq(schema.mediaTags.tagId, schema.tags.id))
            .where(inArray(schema.mediaTags.mediaId, batch))
            .execute();

        for (const row of rows) {
            const list = tagMap.get(row.mediaId) || [];
            list.push({ id: row.tagId, name: row.tagName });
            tagMap.set(row.mediaId, list);
        }
    }
    return tagMap;
}

/**
 * 将作者名称解析为 authorId：查找已有作者，管理员可创建新作者
 */
export async function resolveAuthorId(name: string | undefined, userRole: string): Promise<string | null> {
    if (!isString(name) || !isNotEmpty(name.trim())) return null;
    const db = getDatabase();
    const trimmed = name.trim();
    // 同时匹配主名称和别名
    const [existing] = await db
        .select({ id: schema.authors.id })
        .from(schema.authors)
        .where(or(eq(schema.authors.name, trimmed), sql`${trimmed} = ANY(${schema.authors.altNames})`))
        .limit(1)
        .execute();
    if (existing) return existing.id;
    // 非管理员不能创建新作者
    if (userRole !== 'admin') {
        throw new Error('media.forbiddenAuthor');
    }
    const [created] = await db.insert(schema.authors).values({ name: trimmed }).returning({ id: schema.authors.id }).execute();
    return created.id;
}
