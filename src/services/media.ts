import { searchOptions, extraSort } from '../repositories/search';
import { isEmbeddingColumnAvailable, getQueryEmbedding } from '../utils/embedding';
import { outcome, type Context } from './context';
import { isUuid, uuidv4 } from '../utils/uuid';
import { basename, extname, dirname, join } from 'path';
import { rename, stat } from 'fs/promises';
import { eq, ilike, and, or, desc, count, sum, inArray, notInArray, isNull, type SQL } from 'drizzle-orm';
import { getDatabase, schema } from '../db/index';

import { deleteFile, getMediaCategory, isSupportedMimeType } from '../utils/storage';
import { ensureAudioThumbnail, ensureVideoThumbnail } from '../utils/thumbnail';
import mime from 'mime-types';
import { generateSignedUrl } from '../utils/signUrl';
import { hasMinRole, ALL_ROLES, USER_ROLES } from '../utils/roles';
import { parseExpr } from '../utils/exprParser';

import { computeFileHash } from '../utils/hash';
import { probeMedia, serializeMediaInfo, type MediaInfo } from '../utils/ffprobe';
import { resolveBestMimeType } from '../utils/mimeType';
import config from '../config';
import { isString, isNumber, isArray, isNotEmpty, isPresent, isNullOrUndefined, isUndefined, toNumberOrNull, toStringOrNull, createPicker, prune, checkFileExists } from '../utils/env';
import { serverEvents } from '../utils/serverEvents';

import { evaluateTagAst, evaluateAuthorAst, syncMediaTags, loadTagsForMedia, resolveAuthorId } from '../repositories/taxonomy';
/**
 * 获取媒体列表（支持分页和过滤）
 * GET /api/media?page=1&limit=20&type=video&search=keyword&sortBy=title&sortOrder=asc
 */
export async function listMedia(req: Context) {
    try {
        const db = getDatabase();
        const qPage = isString(req.query.page) ? parseInt(req.query.page, 10) : NaN;
        const page = Math.max(1, qPage || 1);
        const qLimit = isString(req.query.limit) ? parseInt(req.query.limit, 10) : NaN;
        const rawLimit = qLimit;
        const noLimit = rawLimit === 0;
        const limit = noLimit ? 0 : Math.min(100, Math.max(1, rawLimit || 20));
        const offset = noLimit ? 0 : (page - 1) * limit;
        const type = isString(req.query.type) ? req.query.type : undefined;
        const search = isString(req.query.search) ? req.query.search : undefined;
        const fileHash = isString(req.query.fileHash) ? req.query.fileHash : undefined;
        const filePath = isString(req.query.filePath) ? req.query.filePath : undefined;
        const fileName = isString(req.query.fileName) ? req.query.fileName : undefined;
        const tagsExpr = isString(req.query.tags) ? req.query.tags : undefined;
        const authorExpr = isString(req.query.authorExpr) ? req.query.authorExpr : undefined;
        const uploaderId = isString(req.query.uploaderId) ? req.query.uploaderId : undefined;
        const authorId = isString(req.query.authorId) ? req.query.authorId : undefined;
        const sortBy = isString(req.query.sortBy) ? req.query.sortBy : 'createdAt';
        const sortOrder = isString(req.query.sortOrder) && req.query.sortOrder.toLowerCase() === 'asc' ? 'asc' : 'desc';

        // 构建查询条件
        const conditions: SQL[] = [];
        // 非管理员看不到已软删除的内容，管理员可见全部
        if (req.user?.role !== 'admin' || req.query.activeOnly === 'true') {
            conditions.push(isNull(schema.media.deletedAt));
        }

        if (type) {
            conditions.push(ilike(schema.media.mimeType, `${type}/%`));
        }

        const vector = search && req.query.hybrid === 'true' && config.embeddingBaseUrl && (await isEmbeddingColumnAvailable()) ? await getQueryEmbedding(search) : null;
        const rank = searchOptions(req, conditions, search, vector);
        const extra = extraSort(req, sortBy, sortOrder);

        if (fileHash) {
            // 仅管理员允许通过 fileHash 精确查找媒体
            if (req.user?.role !== 'admin') {
                return outcome(403, { error: 'admin.required' });
            }
            conditions.push(eq(schema.media.fileHash, fileHash));
        }

        if (filePath) {
            // 仅管理员允许通过 filePath 精确查找媒体
            if (req.user?.role !== 'admin') {
                return outcome(403, { error: 'admin.required' });
            }
            conditions.push(ilike(schema.media.filePath, `%${filePath}%`));
        }

        if (fileName) {
            // 仅管理员允许通过 fileName 精确查找媒体
            if (req.user?.role !== 'admin') {
                return outcome(403, { error: 'admin.required' });
            }
            conditions.push(ilike(schema.media.fileName, `%${fileName}%`));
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
                            conditions.push(notInArray(schema.media.id, ids));
                        }
                    } else {
                        const idSet = await evaluateTagAst(ast);
                        const ids = [...idSet];
                        if (ids.length === 0) {
                            return outcome(200, { items: [], pagination: { page, limit, total: 0, totalPages: 0, sortBy, sortOrder } });
                        }
                        conditions.push(inArray(schema.media.id, ids));
                    }
                }
            } catch {
                return outcome(400, { error: 'media.invalidTagExpr' });
            }
        }

        // 作者表达式筛选：?authorExpr=A&(B|C)|D  支持 ! 排除
        if (authorExpr) {
            try {
                const ast = parseExpr(authorExpr);
                if (ast) {
                    if (ast.type === 'not') {
                        const idSet = await evaluateAuthorAst(ast.child);
                        const ids = [...idSet];
                        if (ids.length > 0) {
                            conditions.push(notInArray(schema.media.id, ids));
                        }
                    } else {
                        const idSet = await evaluateAuthorAst(ast);
                        const ids = [...idSet];
                        if (ids.length === 0) {
                            return outcome(200, { items: [], pagination: { page, limit, total: 0, totalPages: 0, sortBy, sortOrder } });
                        }
                        conditions.push(inArray(schema.media.id, ids));
                    }
                }
            } catch {
                return outcome(400, { error: 'media.invalidAuthorExpr' });
            }
        }

        if (uploaderId) {
            conditions.push(eq(schema.media.uploaderId, uploaderId));
        }

        if (authorId) {
            conditions.push(eq(schema.media.authorId, authorId));
        }

        // 按角色过滤可见的媒体
        // guest → 仅公开；user → 公开 + 登录用户 + 自己的 owner；admin → 全部
        const userRole = req.user?.role ?? 'guest';
        if (userRole === 'admin') {
            // 管理员看到全部（包括 owner）
        } else if (req.user?.id) {
            // 已登录用户：可看 guest/user 以及自己的 owner 媒体
            conditions.push(or(inArray(schema.media.minRole, ['guest', 'user']), and(eq(schema.media.minRole, 'owner'), eq(schema.media.uploaderId, req.user.id)))!);
        } else {
            // 未登录访客：仅公开媒体
            conditions.push(eq(schema.media.minRole, 'guest'));
        }

        const where = conditions.length > 0 ? and(...conditions) : undefined;

        // 查询总数
        const countResult = await db.select({ total: count() }).from(schema.media).where(where).execute();

        const total = Number(countResult[0]?.total || 0);

        // 排序：始终按客户端指定的排序字段和顺序
        let orderBy: SQL;
        if (extra) orderBy = extra;
        else if (sortBy === 'relevance' && rank) {
            orderBy = rank;
        } else {
            const sortMap: Record<string, any> = {
                title: schema.media.title,
                createdAt: schema.media.createdAt,
                fileSize: schema.media.fileSize,
                mimeType: schema.media.mimeType
            };
            const orderColumn = sortMap[sortBy] || schema.media.createdAt;
            orderBy = sortOrder === 'asc' ? orderColumn : desc(orderColumn);
        }

        // 查询列表（仅返回列表渲染必需字段）
        let query = db
            .select({
                id: schema.media.id,
                title: schema.media.title,
                fileSize: schema.media.fileSize,
                mimeType: schema.media.mimeType,
                width: schema.media.width,
                height: schema.media.height,
                publishedAt: schema.media.publishedAt,
                duration: schema.media.duration,
                thumbPath: schema.media.thumbPath,
                fileHash: schema.media.fileHash,
                deletedAt: schema.media.deletedAt,
                createdAt: schema.media.createdAt,
                uploaderId: schema.media.uploaderId,
                uploaderName: schema.users.username,
                authorId: schema.media.authorId,
                authorName: schema.authors.name
            })
            .from(schema.media)
            .leftJoin(schema.users, eq(schema.media.uploaderId, schema.users.id))
            .leftJoin(schema.authors, eq(schema.media.authorId, schema.authors.id))
            .where(where)
            .orderBy(orderBy);

        if (!noLimit) {
            query = query.limit(limit).offset(offset) as typeof query;
        }

        const allItems = await query.execute();

        // 批量加载标签
        const tagMap = await loadTagsForMedia(allItems.map((i) => i.id));

        // 为每个媒体生成签名访问链接并附加标签
        const itemsWithUrls = allItems.map((item) => {
            const { thumbPath, ...rest } = item;
            return prune({
                ...rest,
                streamUrl: generateSignedUrl(item.id, 'stream', req.user?.id || null, { role: req.user?.role }),
                thumbUrl: thumbPath
                    ? generateSignedUrl(item.id, 'thumb', req.user?.id || null, {
                          expiresIn: 24 * 3600,
                          role: req.user?.role
                      })
                    : null,
                tags: tagMap.get(item.id) || []
            });
        });

        // filteredTotal 在无 limit 时返回总数，否则返回当前页过滤后的数量（近似）
        const filteredTotal = noLimit ? allItems.length : total;

        return outcome(200, {
            items: itemsWithUrls,
            pagination: {
                page,
                limit,
                total: filteredTotal,
                totalPages: noLimit ? 1 : Math.ceil(filteredTotal / limit),
                sortBy,
                sortOrder
            }
        });
    } catch (err) {
        console.error('[Media] 获取列表失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 获取单个媒体详情
 * GET /api/media/:id
 */
export async function getMedia(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }

        const db = getDatabase();
        const result = await db
            .select({
                id: schema.media.id,
                title: schema.media.title,
                description: schema.media.description,
                fileName: schema.media.fileName,
                filePath: schema.media.filePath,
                fileSize: schema.media.fileSize,
                fileHash: schema.media.fileHash,
                mimeType: schema.media.mimeType,
                minRole: schema.media.minRole,
                width: schema.media.width,
                height: schema.media.height,
                publishedAt: schema.media.publishedAt,
                duration: schema.media.duration,
                thumbPath: schema.media.thumbPath,
                mediaInfo: schema.media.mediaInfo,
                sourceMeta: schema.media.sourceMeta,
                uploaderId: schema.media.uploaderId,
                deletedAt: schema.media.deletedAt,
                createdAt: schema.media.createdAt,
                updatedAt: schema.media.updatedAt,
                uploaderName: schema.users.username,
                authorId: schema.media.authorId,
                authorName: schema.authors.name,
                authorAltNames: schema.authors.altNames,
                authorUrls: schema.authors.urls
            })
            .from(schema.media)
            .leftJoin(schema.users, eq(schema.media.uploaderId, schema.users.id))
            .leftJoin(schema.authors, eq(schema.media.authorId, schema.authors.id))
            .where(and(eq(schema.media.id, id), req.user?.role !== 'admin' ? isNull(schema.media.deletedAt) : undefined))
            .limit(1)
            .execute();

        const mediaRecord = result[0];

        if (!mediaRecord) {
            return outcome(404, { error: 'media.notFound' });
        }

        // 权限检查：用户角色必须满足媒体的最低角色要求
        // owner 级别的媒体允许上传者和管理员访问
        const minRole = mediaRecord.minRole ?? 'guest';
        if (minRole === 'owner') {
            if (req.user!.role !== 'admin' && req.user!.id !== mediaRecord.uploaderId) {
                return outcome(403, { error: 'media.permissionDenied' });
            }
        } else if (!hasMinRole(req.user!.role ?? 'guest', minRole)) {
            return outcome(403, { error: 'media.permissionDenied' });
        }

        // 生成带签名的临时访问链接（供原生媒体标签使用）
        const streamUrl = generateSignedUrl(mediaRecord.id, 'stream', req.user?.id || null, { role: req.user?.role });
        const downloadUrl = generateSignedUrl(mediaRecord.id, 'download', req.user?.id || null, { role: req.user?.role });
        const thumbUrl = mediaRecord.thumbPath
            ? generateSignedUrl(mediaRecord.id, 'thumb', req.user?.id || null, {
                  expiresIn: 24 * 3600,
                  role: req.user?.role
              })
            : null;

        // 加载标签
        const tagMap = await loadTagsForMedia([mediaRecord.id]);
        const tags = tagMap.get(mediaRecord.id) || [];

        const { authorId, authorName, authorAltNames, authorUrls, thumbPath, ...mediaData } = mediaRecord;

        const isAdmin = req.user?.role === 'admin';

        const response: Record<string, unknown> = {
            ...mediaData,
            streamUrl,
            downloadUrl,
            thumbUrl,
            tags,
            author: authorId
                ? {
                      id: authorId,
                      name: authorName,
                      altNames: authorAltNames,
                      urls: authorUrls
                  }
                : null
        };

        // 非管理员不返回内部路径和详细元数据
        if (!isAdmin) {
            delete response.filePath;
            delete response.fileName;
            delete response.mediaInfo;
            delete response.fileHash;
        }

        return outcome(200, { media: response });
    } catch (err) {
        console.error('[Media] 获取详情失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 刷新流媒体签名令牌（前端定期调用，避免长视频签名过期）
 * GET /api/media/:id/stream-token
 */
export async function refreshStreamToken(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }

        const db = getDatabase();
        const result = await db
            .select({ minRole: schema.media.minRole, uploaderId: schema.media.uploaderId })
            .from(schema.media)
            .where(and(eq(schema.media.id, id), req.user?.role !== 'admin' ? isNull(schema.media.deletedAt) : undefined))
            .limit(1)
            .execute();

        const mediaRecord = result[0];
        if (!mediaRecord) {
            return outcome(404, { error: 'media.notFound' });
        }

        // 权限检查
        const minRole = mediaRecord.minRole ?? 'guest';
        if (minRole === 'owner') {
            if (req.user!.role !== 'admin' && req.user!.id !== mediaRecord.uploaderId) {
                return outcome(403, { error: 'media.permissionDenied' });
            }
        } else if (!hasMinRole(req.user!.role ?? 'guest', minRole)) {
            return outcome(403, { error: 'media.permissionDenied' });
        }

        const streamUrl = generateSignedUrl(id, 'stream', req.user?.id || null, { role: req.user?.role });
        const downloadUrl = generateSignedUrl(id, 'download', req.user?.id || null, { role: req.user?.role });

        // 防止 Express 的 ETag 缓存导致同一秒内的请求返回 304

        return outcome(200, { streamUrl, downloadUrl });
    } catch (err) {
        console.error('[Media] 刷新签名令牌失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

// ========== 媒体记录创建（uploadMedia / createMedia 共享）==========

/** 检查文件是否已存在，是则返回 409 */
async function checkDuplicate(fileHash: string | null): Promise<{ id: string; title: string } | null> {
    if (!fileHash) return null;
    const db = getDatabase();
    const [row] = await db.select({ id: schema.media.id, title: schema.media.title }).from(schema.media).where(eq(schema.media.fileHash, fileHash)).limit(1).execute();
    return row ?? null;
}

/** 解析 uploaderId：无用户 ID 时（如流式签名身份/异常场景）回退为首个管理员 */
async function resolveUploaderId(req: Context): Promise<string> {
    if (req.user!.id) return req.user!.id;
    const db = getDatabase();
    const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, 'admin')).limit(1).execute();
    return u!.id; // ensureDefaultUsers 保证管理员存在
}

/** 探测媒体文件，返回归一化后的 probe 结果；失败返回 null */
async function probeMediaFile(filePath: string, currentMimeType: string): Promise<{ info: MediaInfo; bestMimeType: string; serialized: string } | null> {
    const info = await probeMedia(filePath);
    if (!info) return null;
    return {
        info,
        bestMimeType: resolveBestMimeType(currentMimeType, info.videoCodec),
        serialized: serializeMediaInfo(info)!
    };
}

/** 探测媒体 → 写入 DB → 返回新记录的 id */
async function createMediaRecord(
    req: Context,
    params: {
        originalname: string;
        filePath: string;
        fileHash: string | null;
        fileSize: number;
        mimeType: string;
        sourceMeta?: string | null;
        id?: string;
    }
): Promise<string> {
    const db = getDatabase();

    const id = params.id ?? uuidv4();
    const uploaderId = await resolveUploaderId(req);

    const probe = await probeMediaFile(params.filePath, params.mimeType);
    if (!probe) {
        throw new Error('无法识别媒体类型');
    }

    // 注意：创建记录时文件可能仍在下载中（仅部分写入），此时 stat 会得到不完整大小，
    // 且非 0 的部分大小不会被 streamController 的 fileSize===0 修正逻辑覆盖，
    // 因此这里不 stat，保持调用方传入值（缺失时为 0），由下载完成后的 updateMedia 兜底修正。
    await db
        .insert(schema.media)
        .values({
            id,
            title: basename(params.originalname, extname(params.originalname)).slice(0, config.maxTitleLength),
            description: '',
            fileName: params.originalname,
            filePath: params.filePath,
            fileHash: params.fileHash,
            fileSize: params.fileSize,
            width: probe.info.width,
            height: probe.info.height,
            duration: probe.info.duration,
            mimeType: probe.bestMimeType,
            mediaInfo: probe.serialized,
            sourceMeta: params.sourceMeta ?? null,
            uploaderId,
            minRole: 'owner'
        } satisfies typeof schema.media.$inferInsert)
        .execute();

    // 新增媒体（上传/导入）默认 owner 可见：推送给管理员（触发者本人除外）
    serverEvents.emit('media.updated', {
        type: 'created',
        actorId: req.user?.id,
        mediaId: id,
        visibility: { uploaderId, minRole: 'owner' }
    });

    return id;
}

/** 探测媒体文件并更新数据库记录（探针失败时静默返回原值） */
export async function updateMediaInfo(mediaId: string, filePath: string, currentMimeType: string): Promise<{ duration: number | null; mimeType: string; mediaInfo: string | null }> {
    const probe = await probeMediaFile(filePath, currentMimeType);
    if (!probe) {
        return { duration: null, mimeType: currentMimeType, mediaInfo: null };
    }

    const db = getDatabase();
    await db
        .update(schema.media)
        .set({
            width: probe.info.width,
            height: probe.info.height,
            duration: probe.info.duration,
            mimeType: probe.bestMimeType,
            mediaInfo: probe.serialized
        })
        .where(eq(schema.media.id, mediaId))
        .execute();

    return { duration: probe.info.duration, mimeType: probe.bestMimeType, mediaInfo: probe.serialized };
}

/**
 * 上传媒体文件（Multer multipart/form-data）
 * POST /api/media/upload
 */
export async function uploadMedia(req: Context) {
    try {
        if (!req.file) {
            return outcome(400, { error: 'media.noFile' });
        }

        const filePath = req.file.path;
        const fileHash = await computeFileHash(filePath);

        // 检查重复（在 rename 前，以便清理临时文件）
        const dup = await checkDuplicate(fileHash);
        if (dup) {
            try {
                deleteFile(filePath);
            } catch {
                /* ignore */
            }
            return outcome(409, { error: 'media.duplicateFile', existingId: dup.id, existingTitle: dup.title });
        }

        const id = uuidv4();
        const ext = extname(filePath);
        const finalPath = join(dirname(filePath), `${id}${ext}`);
        await rename(filePath, finalPath);

        await createMediaRecord(req, {
            originalname: req.file.originalname,
            filePath: finalPath,
            fileHash,
            fileSize: req.file.size,
            mimeType: req.file.mimetype,
            id
        });

        return outcome(201, { message: 'media.uploadSuccess', id });
    } catch (err) {
        console.error('[Media] 上传失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 导入本地媒体文件（管理员指定服务器本地路径）
 * POST /api/media
 */
export async function createMedia(req: Context) {
    try {
        if (req.user?.role !== 'admin') {
            return outcome(403, { error: 'media.forbiddenLocalPath' });
        }

        const filePath = req.body.filePath;
        if (!isString(filePath)) {
            return outcome(400, { error: 'media.noFilePath' });
        }

        let mimeType: string;
        if (isString(req.body.mimeType)) {
            mimeType = req.body.mimeType;
        } else {
            const detected = mime.lookup(filePath) || 'application/octet-stream';
            if (!isSupportedMimeType(detected)) {
                return outcome(415, { error: `不支持的媒体类型: ${detected}` });
            }
            mimeType = detected;
        }

        const fileHash = isString(req.body.fileHash) ? req.body.fileHash : null;
        const dup = await checkDuplicate(fileHash);
        if (dup) {
            return outcome(409, { error: 'media.duplicateFile', existingId: dup.id, existingTitle: dup.title });
        }

        const id = await createMediaRecord(req, {
            originalname: basename(filePath),
            filePath,
            fileHash,
            fileSize: isNumber(req.body.fileSize) ? req.body.fileSize! : 0,
            mimeType,
            sourceMeta: isString(req.body.sourceMeta) ? req.body.sourceMeta : null
        });

        return outcome(201, { message: 'media.importSuccess', id });
    } catch (err) {
        console.error('[Media] 导入本地文件失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 更新媒体元数据
 * PUT /api/media/:id
 */
export async function updateMedia(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }
        const db = getDatabase();
        // 查询现有记录（需要 filePath 和 mimeType 用于更新前 probe）
        const existing = await db
            .select({
                uploaderId: schema.media.uploaderId,
                filePath: schema.media.filePath,
                mimeType: schema.media.mimeType,
                authorId: schema.media.authorId
            })
            .from(schema.media)
            .where(and(eq(schema.media.id, id), req.user?.role !== 'admin' ? isNull(schema.media.deletedAt) : undefined))
            .limit(1)
            .execute();
        const mediaRecord = existing[0];
        if (!mediaRecord) {
            return outcome(404, { error: 'media.notFound' });
        }
        // 权限检查：仅管理员或上传者可修改
        if (req.user!.role !== 'admin' && mediaRecord.uploaderId !== req.user!.id) {
            return outcome(403, { error: 'media.modifyDenied' });
        }

        const body = req.body as Record<string, unknown>;
        const isAdmin = req.user!.role === 'admin';
        const updates: Record<string, unknown> = {};

        const pick = createPicker(body, updates);

        // ── 通用字段（管理员/上传者均可修改）──
        pick('title', isString, (v) => v.slice(0, config.maxTitleLength));
        pick('description', isString, (v) => v.slice(0, config.maxDescLength));

        const minRole = body.minRole;
        if (isString(minRole)) {
            const allowed = isAdmin ? ALL_ROLES : USER_ROLES;
            if (allowed.some((r) => r === minRole)) updates.minRole = minRole;
        }

        // ── 管理员专属字段 ──
        if (isAdmin) {
            pick('fileName', isString);
            pick('mimeType', isString);
            pick('uploaderId', isString);
            pick('createdAt', isString);
            if (typeof body.publishedAt === 'string' && Number.isFinite(Date.parse(body.publishedAt))) updates.publishedAt = new Date(body.publishedAt);
            pick('updatedAt', isString);
            pick('source', isString);
            pick('sourceMeta', isString);
            pick('mediaInfo', isString);
            pick('fileSize', isPresent, (v) => Number(v));
            pick('fileHash', isPresent, toStringOrNull);
            pick('thumbPath', isPresent, toStringOrNull);
            pick('duration', isPresent, toNumberOrNull);

            // filePath 需额外检查文件是否存在
            const filePath = body.filePath;
            if (isString(filePath) && (await checkFileExists(filePath))) {
                updates.filePath = filePath;
            }

            // author 需异步解析为 authorId
            const author = body.author;
            if (isString(author)) {
                updates.authorId = await resolveAuthorId(author, req.user!.role!);
            }

            // 作者别名：同步到作者记录（外部工具推送时附带；合并去重，不覆盖已有别名）
            if (!isNullOrUndefined(body.altNames)) {
                const altRaw = isArray(body.altNames) ? body.altNames : [body.altNames];
                const altNames = altRaw
                    .filter(isString)
                    .map((a) => a.trim())
                    .filter(isNotEmpty);
                const targetAuthorId: string | undefined = (updates.authorId as string | undefined) ?? mediaRecord.authorId ?? undefined;
                if (targetAuthorId && altNames.length > 0) {
                    const [authorRow] = await db.select({ altNames: schema.authors.altNames }).from(schema.authors).where(eq(schema.authors.id, targetAuthorId)).limit(1).execute();
                    if (authorRow) {
                        const merged = [...new Set([...(authorRow.altNames ?? []), ...altNames])];
                        if (merged.length !== (authorRow.altNames ?? []).length) {
                            await db.update(schema.authors).set({ altNames: merged }).where(eq(schema.authors.id, targetAuthorId)).execute();
                        }
                    }
                }
            }
        }

        const hasTagUpdate = isArray(body.tags);

        if (Object.keys(updates).length === 0 && !hasTagUpdate) {
            return outcome(400, { error: 'media.noUpdate' });
        }

        // 探测媒体信息并并入 updates（先 probe，再一次 DB 写入）
        const targetFilePath = (updates.filePath as string) ?? mediaRecord.filePath;
        const targetMimeType = (updates.mimeType as string) ?? mediaRecord.mimeType;
        const probe = await probeMediaFile(targetFilePath, targetMimeType);
        if (probe) {
            updates.width = probe.info.width;
            updates.height = probe.info.height;
            updates.duration = probe.info.duration;
            updates.mimeType = probe.bestMimeType;
            updates.mediaInfo = probe.serialized;
        }

        // 以本地实际文件为准：stat 读取真实大小（调用方传入的 fileSize 可能不准）
        try {
            const fileStat = await stat(targetFilePath);
            updates.fileSize = fileStat.size;
        } catch {
            /* 文件不存在或不可读时保持原值 */
        }

        // 执行更新
        if (Object.keys(updates).length > 0) {
            if (isUndefined(updates.updatedAt)) updates.updatedAt = new Date().toISOString();
            await db.update(schema.media).set(updates).where(eq(schema.media.id, id)).execute();
        }

        // 处理标签（上传者也可以管理标签）
        if (hasTagUpdate) {
            await syncMediaTags(db, id, body.tags as string[], req.user!.role!);
        }

        // 查询更新后的完整记录
        const updatedResult = await db
            .select({
                id: schema.media.id,
                title: schema.media.title,
                description: schema.media.description,
                fileName: schema.media.fileName,
                filePath: schema.media.filePath,
                fileSize: schema.media.fileSize,
                mimeType: schema.media.mimeType,
                minRole: schema.media.minRole,
                width: schema.media.width,
                height: schema.media.height,
                publishedAt: schema.media.publishedAt,
                duration: schema.media.duration,
                thumbPath: schema.media.thumbPath,
                mediaInfo: schema.media.mediaInfo,
                uploaderId: schema.media.uploaderId,
                deletedAt: schema.media.deletedAt,
                createdAt: schema.media.createdAt,
                updatedAt: schema.media.updatedAt,
                uploaderName: schema.users.username,
                authorId: schema.media.authorId,
                authorName: schema.authors.name,
                authorAltNames: schema.authors.altNames,
                authorUrls: schema.authors.urls
            })
            .from(schema.media)
            .leftJoin(schema.users, eq(schema.media.uploaderId, schema.users.id))
            .leftJoin(schema.authors, eq(schema.media.authorId, schema.authors.id))
            .where(and(eq(schema.media.id, id), req.user?.role !== 'admin' ? isNull(schema.media.deletedAt) : undefined))
            .limit(1)
            .execute();

        // 加载标签
        const tagMap = await loadTagsForMedia([id]);
        const tags = tagMap.get(id) || [];

        // 服务端缩略图：更新完成后主动生成（未开启 SERVER_THUMBNAILS 时跳过，前端生成兜底）
        if (config.serverThumbnails) {
            const category = getMediaCategory(updatedResult[0].mimeType);
            let thumbPath: string | null = null;
            if (category === 'video') {
                thumbPath = await ensureVideoThumbnail(updatedResult[0].filePath, id, updatedResult[0].duration);
            } else if (category === 'audio') {
                thumbPath = await ensureAudioThumbnail(updatedResult[0].filePath, id);
            }
            if (thumbPath && thumbPath !== updatedResult[0].thumbPath) {
                await db.update(schema.media).set({ thumbPath }).where(eq(schema.media.id, id)).execute();
                updatedResult[0].thumbPath = thumbPath;
            }
        }

        // 推送更新事件（按更新后的可见性过滤；不推回给触发者本人）
        serverEvents.emit('media.updated', {
            type: 'updated',
            actorId: req.user?.id,
            mediaId: id,
            visibility: {
                uploaderId: updatedResult[0].uploaderId,
                minRole: updatedResult[0].minRole
            }
        });

        const { authorId: resId, authorName: resName, authorAltNames: resAlt, authorUrls: resUrls, thumbPath: resThumb, ...mediaData } = updatedResult[0];

        return outcome(200, {
            message: 'media.updateSuccess',
            media: {
                ...mediaData,
                thumbUrl: resThumb
                    ? generateSignedUrl(id, 'thumb', req.user?.id || null, {
                          expiresIn: 24 * 3600,
                          role: req.user?.role
                      })
                    : null,
                tags,
                author: resId ? { id: resId, name: resName, altNames: resAlt, urls: resUrls } : null
            }
        });
    } catch (err) {
        console.error('[Media] 更新失败:', err);
        const message = err instanceof Error ? err.message : 'error.internal';
        const forbidden = ['media.forbiddenTag', 'media.forbiddenAuthor'];
        if (forbidden.includes(message)) {
            return outcome(403, { error: message });
        } else {
            return outcome(500, { error: 'error.internal' });
        }
    }
}

/**
 * 删除媒体文件
 * DELETE /api/media/:id
 */
export async function deleteMedia(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }

        const db = getDatabase();

        const existing = await db
            .select({
                uploaderId: schema.media.uploaderId,
                minRole: schema.media.minRole,
                filePath: schema.media.filePath,
                thumbPath: schema.media.thumbPath
            })
            .from(schema.media)
            .where(and(eq(schema.media.id, id), req.user?.role !== 'admin' ? isNull(schema.media.deletedAt) : undefined))
            .limit(1)
            .execute();

        const mediaRecord = existing[0];
        if (!mediaRecord) {
            return outcome(404, { error: 'media.notFound' });
        }

        // 权限检查：只有管理员或上传者本人可以删除
        if (req.user!.role !== 'admin' && mediaRecord.uploaderId !== req.user!.id) {
            return outcome(403, { error: 'media.deleteDenied' });
        }

        if (req.user!.role === 'admin') {
            // 管理员：硬删除 — 删除物理文件 + 数据库记录
            deleteFile(mediaRecord.filePath);
            if (mediaRecord.thumbPath) {
                deleteFile(mediaRecord.thumbPath);
            }
            await db.delete(schema.media).where(eq(schema.media.id, id)).execute();
        } else {
            // 普通用户：软删除 — 仅标记 deletedAt，保留数据库记录和物理文件
            await db.update(schema.media).set({ deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }).where(eq(schema.media.id, id)).execute();
        }

        // 推送删除事件（按删除前的可见性过滤；不推回给触发者本人）
        serverEvents.emit('media.updated', {
            type: 'deleted',
            actorId: req.user?.id,
            mediaId: id,
            visibility: {
                uploaderId: mediaRecord.uploaderId,
                minRole: mediaRecord.minRole
            }
        });

        return outcome(200, { message: 'media.deleteSuccess' });
    } catch (err) {
        console.error('[Media] 删除失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * 恢复已软删除的媒体（仅管理员）
 * 注：因 JSON body prune 中间件会过滤 null 值，无法通过 updateMedia 传递 deletedAt=null，故设独立路由
 * PUT /api/media/:id/restore
 */
export async function restoreMedia(req: Context) {
    try {
        const id = req.params.id;
        if (!isString(id) || !isUuid(id)) {
            return outcome(404, { error: 'media.notFound' });
        }

        if (req.user?.role !== 'admin') {
            return outcome(403, { error: 'media.permissionDenied' });
        }

        const db = getDatabase();
        const [existing] = await db
            .select({
                deletedAt: schema.media.deletedAt,
                minRole: schema.media.minRole,
                uploaderId: schema.media.uploaderId
            })
            .from(schema.media)
            .where(eq(schema.media.id, id))
            .limit(1)
            .execute();

        if (!existing) {
            return outcome(404, { error: 'media.notFound' });
        }

        if (!existing.deletedAt) {
            return outcome(400, { error: 'media.notDeleted' });
        }

        await db.update(schema.media).set({ deletedAt: null, updatedAt: new Date().toISOString() }).where(eq(schema.media.id, id)).execute();

        // 推送恢复事件（恢复后媒体重新可见 → 按可见性过滤；不推回给触发者本人）
        serverEvents.emit('media.updated', {
            type: 'restored',
            actorId: req.user?.id,
            mediaId: id,
            visibility: { uploaderId: existing.uploaderId, minRole: existing.minRole }
        });

        return outcome(200, { message: 'media.restoreSuccess' });
    } catch (err) {
        console.error('[Media] 恢复失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}

/**
 * GET /api/media/stats
 * 概览统计（媒体总数/按类型/总大小/标签/作者/用户数/最近上传）。
 * 媒体维度按当前用户可见范围过滤（与 listMedia 一致）；
 * 敏感字段（总大小/标签/作者/用户数）仅管理员可见，其余角色返回 null。
 */
export async function getStats(req: Context) {
    try {
        const db = getDatabase();
        // 与 listMedia 一致的可见性条件
        const conditions: SQL[] = [];
        if (req.user?.role !== 'admin') {
            conditions.push(isNull(schema.media.deletedAt));
        }
        const userRole = req.user?.role ?? 'guest';
        if (userRole !== 'admin') {
            if (req.user?.id) {
                // 已登录用户：guest + user + 自己的 owner
                conditions.push(or(inArray(schema.media.minRole, ['guest', 'user']), and(eq(schema.media.minRole, 'owner'), eq(schema.media.uploaderId, req.user.id)))!);
            } else {
                // 访客：仅公开媒体
                conditions.push(eq(schema.media.minRole, 'guest'));
            }
        }
        const where = conditions.length > 0 ? and(...conditions) : undefined;

        // 媒体总数（按可见性过滤）；总大小仅管理员可见（存储规模属敏感信息）
        const [agg] = await db
            .select({ total: count(), totalSize: sum(schema.media.fileSize) })
            .from(schema.media)
            .where(where)
            .execute();
        const total = Number(agg?.total || 0);
        const totalSize = Number(agg?.totalSize || 0);
        const isAdmin = userRole === 'admin';

        // 按类型计数（mimeType 前缀聚合）
        const typeRows = await db.select({ mimeType: schema.media.mimeType, c: count() }).from(schema.media).where(where).groupBy(schema.media.mimeType).execute();
        let video = 0;
        let audio = 0;
        let image = 0;
        for (const row of typeRows) {
            const m = (row.mimeType || '').toLowerCase();
            const c = Number(row.c || 0);
            if (m.startsWith('video/')) video += c;
            else if (m.startsWith('audio/')) audio += c;
            else if (m.startsWith('image/')) image += c;
        }

        // 标签 / 作者 / 用户数：仅管理员可见（全局规模信息，对非管理员敏感）
        let tags: number | null = null;
        let authors: number | null = null;
        let users: number | null = null;
        if (isAdmin) {
            const [tagAgg, authorAgg, userAgg] = await Promise.all([
                db.select({ total: count() }).from(schema.tags).execute(),
                db.select({ total: count() }).from(schema.authors).execute(),
                db.select({ total: count() }).from(schema.users).execute()
            ]);
            tags = Number(tagAgg?.[0]?.total || 0);
            authors = Number(authorAgg?.[0]?.total || 0);
            users = Number(userAgg?.[0]?.total || 0);
        }

        // 最近上传（可见范围内，最新 8 条，生成签名链接 + 标签）
        const recentRows = await db
            .select({
                id: schema.media.id,
                title: schema.media.title,
                mimeType: schema.media.mimeType,
                fileSize: schema.media.fileSize,
                width: schema.media.width,
                height: schema.media.height,
                publishedAt: schema.media.publishedAt,
                duration: schema.media.duration,
                thumbPath: schema.media.thumbPath,
                createdAt: schema.media.createdAt
            })
            .from(schema.media)
            .where(where)
            .orderBy(desc(schema.media.createdAt))
            .limit(8)
            .execute();

        // 批量加载标签
        const recentTagMap = await loadTagsForMedia(recentRows.map((i) => i.id));
        const recent = recentRows.map((item) => {
            const { thumbPath, ...rest } = item;
            return prune({
                ...rest,
                tags: recentTagMap.get(item.id) || [],
                streamUrl: generateSignedUrl(item.id, 'stream', req.user?.id || null, { role: req.user?.role }),
                thumbUrl: thumbPath ? generateSignedUrl(item.id, 'thumb', req.user?.id || null, { expiresIn: 24 * 3600, role: req.user?.role }) : null
            });
        });

        return outcome(200, {
            media: { total, video, audio, image, totalSize: isAdmin ? totalSize : null },
            tags,
            authors,
            users,
            recent
        });
    } catch (err) {
        console.error('[Media] 获取统计失败:', err);
        return outcome(500, { error: 'error.internal' });
    }
}
