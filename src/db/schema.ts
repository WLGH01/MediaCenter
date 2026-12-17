import { boolean, jsonb, primaryKey, pgTable, text, integer, doublePrecision, timestamp, uuid, uniqueIndex, index, bigint, vector } from 'drizzle-orm/pg-core';

// ===== users 表 =====
export const users = pgTable(
    'users',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        username: text('username').notNull().unique(),
        passwordHash: text('password_hash').notNull(),
        role: text('role').notNull().default('user'),
        banned: integer('banned').notNull().default(0),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [uniqueIndex('users_username_idx').on(table.username)]
);

// ===== media 表 =====
export const media = pgTable(
    'media',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        title: text('title').notNull(),
        description: text('description').notNull().default(''),
        fileName: text('file_name').notNull(),
        filePath: text('file_path').notNull(),
        fileHash: text('file_hash'),
        fileSize: bigint('file_size', { mode: 'number' }).notNull().default(0),
        mimeType: text('mime_type').notNull().default('application/octet-stream'),
        minRole: text('min_role').notNull().default('guest'),
        width: integer('width'),
        height: integer('height'),
        publishedAt: timestamp('published_at', { withTimezone: true }),
        duration: doublePrecision('duration'),
        thumbPath: text('thumb_path'),
        // 标题向量(语义搜索, 由 Ollama qwen3-embedding 生成, 可空=未回填)
        embedding: vector('embedding', { dimensions: 1024 }),
        mediaInfo: text('media_info'),
        sourceMeta: text('source_meta'),
        source: text('source'),
        authorId: uuid('author_id').references(() => authors.id, { onDelete: 'set null' }),
        uploaderId: uuid('uploader_id')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        deletedAt: timestamp('deleted_at', { mode: 'string', withTimezone: true }),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [
        index('media_uploader_idx').on(table.uploaderId),
        index('media_mime_type_idx').on(table.mimeType),
        index('media_title_trgm_idx').using('gin', table.title.op('gin_trgm_ops')),
        index('media_desc_trgm_idx').using('gin', table.description.op('gin_trgm_ops')),
        index('media_created_at_idx').on(table.createdAt),
        index('media_file_hash_idx').on(table.fileHash),
        index('media_embedding_hnsw_idx').using('hnsw', table.embedding.op('vector_cosine_ops'))
    ]
);

// ===== refresh_tokens 表 =====
export const refreshTokens = pgTable(
    'refresh_tokens',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        deviceId: uuid('device_id').references(() => deviceSessions.id, { onDelete: 'cascade' }),
        token: text('token').notNull().unique(),
        expiresAt: timestamp('expires_at', { mode: 'string', withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [uniqueIndex('refresh_tokens_token_idx').on(table.token), index('refresh_tokens_user_idx').on(table.userId), index('refresh_tokens_expires_idx').on(table.expiresAt)]
);

// ===== tags 表 =====
export const tags = pgTable(
    'tags',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull().unique(),
        altNames: text('alt_names').array().notNull().default([]),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [uniqueIndex('tags_name_idx').on(table.name), index('tags_alt_names_gin_idx').using('gin', table.altNames)]
);

// ===== media_tags 关联表（多对多） =====
export const mediaTags = pgTable(
    'media_tags',
    {
        mediaId: uuid('media_id')
            .notNull()
            .references(() => media.id, { onDelete: 'cascade' }),
        tagId: uuid('tag_id')
            .notNull()
            .references(() => tags.id, { onDelete: 'cascade' })
    },
    (table) => [uniqueIndex('media_tags_pk_idx').on(table.mediaId, table.tagId), index('media_tags_tag_idx').on(table.tagId)]
);

// ===== authors 表 =====
export const authors = pgTable(
    'authors',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull().unique(),
        altNames: text('alt_names').array().notNull().default([]),
        urls: text('urls').array().notNull().default([])
    },
    (table) => [uniqueIndex('authors_name_idx').on(table.name), index('authors_alt_names_gin_idx').using('gin', table.altNames)]
);

// ===== api_tokens 表（管理面板生成的静态 API 令牌） =====
export const apiTokens = pgTable(
    'api_tokens',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        token: text('token').notNull().unique(),
        description: text('description').notNull().default(''),
        role: text('role').notNull().default('admin'),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow(),
        lastUsedAt: timestamp('last_used_at', { mode: 'string', withTimezone: true })
    },
    (table) => [uniqueIndex('api_tokens_token_idx').on(table.token)]
);

// ===== collections 表（收藏夹） =====
export const collections = pgTable(
    'collections',
    {
        kind: text('kind').default('favorite'),
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        description: text('description').notNull().default(''),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [index('collections_user_idx').on(table.userId)]
);

// ===== collection_media 表（收藏夹 ↔ 媒体 多对多） =====
export const collectionMedia = pgTable(
    'collection_media',
    {
        position: integer('position'),
        collectionId: uuid('collection_id')
            .notNull()
            .references(() => collections.id, { onDelete: 'cascade' }),
        mediaId: uuid('media_id')
            .notNull()
            .references(() => media.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at', { mode: 'string', withTimezone: true }).notNull().defaultNow()
    },
    (table) => [uniqueIndex('collection_media_pk_idx').on(table.collectionId, table.mediaId), index('collection_media_media_idx').on(table.mediaId)]
);

// ===== 类型导出 =====
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Media = typeof media.$inferSelect;
export type NewMedia = typeof media.$inferInsert;
export type RefreshToken = typeof refreshTokens.$inferSelect;
export type NewRefreshToken = typeof refreshTokens.$inferInsert;
export type Tag = typeof tags.$inferSelect;
export type NewTag = typeof tags.$inferInsert;
export type MediaTag = typeof mediaTags.$inferSelect;
export type NewMediaTag = typeof mediaTags.$inferInsert;
export type Author = typeof authors.$inferSelect;
export type NewAuthor = typeof authors.$inferInsert;
export type ApiToken = typeof apiTokens.$inferSelect;
export type NewApiToken = typeof apiTokens.$inferInsert;
export type Collection = typeof collections.$inferSelect;
export type NewCollection = typeof collections.$inferInsert;
export type CollectionMedia = typeof collectionMedia.$inferSelect;
export type NewCollectionMedia = typeof collectionMedia.$inferInsert;

const time = (name: string) => timestamp(name, { withTimezone: true });
const key = () => uuid('id').primaryKey().defaultRandom();
const uid = () =>
    uuid('user_id')
        .notNull()
        .references(() => users.id, { onDelete: 'cascade' });
const mid = () =>
    uuid('media_id')
        .notNull()
        .references(() => media.id, { onDelete: 'cascade' });
export const deviceSessions = pgTable('device_sessions', {
    id: key(),
    userId: uid(),
    name: text('name').notNull(),
    lastActive: time('last_active').defaultNow(),
    expiresAt: time('expires_at').notNull(),
    revokedAt: time('revoked_at')
});
const watching = () => ({
    userId: uid(),
    mediaId: mid(),
    positionSec: doublePrecision('position_sec').default(0),
    durationSec: doublePrecision('duration_sec'),
    completed: boolean('completed').default(false),
    lastWatchedAt: time('last_watched_at').defaultNow()
});
export const watchHistory = pgTable('watch_history', { ...watching(), sessionId: uuid('session_id').primaryKey() });
export const watchProgress = pgTable(
    'watch_progress',
    {
        ...watching(),
        positionSec: doublePrecision('position_sec').notNull().default(0),
        completed: boolean('completed').notNull().default(false),
        lastWatchedAt: time('last_watched_at').notNull().defaultNow(),
        revision: integer('revision').notNull().default(1)
    },
    (t) => [primaryKey({ columns: [t.userId, t.mediaId] })]
);
export const mediaSubtitles = pgTable(
    'media_subtitles',
    { id: key(), mediaId: mid(), filename: text('filename').notNull(), format: text('format').notNull(), language: text('language'), mtime: doublePrecision('mtime') },
    (t) => [uniqueIndex('media_subtitles_media_id_filename_key').on(t.mediaId, t.filename)]
);
export const jobs = pgTable('jobs', {
    id: key(),
    actor: uuid('actor')
        .notNull()
        .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    args: jsonb('args').notNull(),
    dedupe: text('dedupe').notNull(),
    status: text('status').notNull().default('pending'),
    progress: integer('progress').default(0),
    attempts: integer('attempts').default(0),
    availableAt: time('available_at').defaultNow(),
    leaseUntil: time('lease_until'),
    result: jsonb('result'),
    error: text('error'),
    createdAt: time('created_at').defaultNow()
});
export const migrations = pgTable('schema_migrations', { version: text('version').primaryKey(), checksum: text('checksum').notNull(), appliedAt: time('applied_at').defaultNow() });
