import { migrate } from './migrate';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { sql, eq, type SQL } from 'drizzle-orm';
import { uuidv4 } from '../utils/uuid';
import { randomBytes, createHash } from 'node:crypto';
import * as schema from './schema';
import config from '../config';
import { hashPassword } from '../utils/hash';

const { Pool } = pg;

let pool: pg.Pool | null = null;
let db: ReturnType<typeof drizzle> | null = null;

/**
 * 从 DATABASE_URL 中提取数据库名
 */
function parseDatabaseName(url: string): string {
    try {
        const u = new URL(url);
        const name = u.pathname.slice(1);
        return name || 'mediacenter';
    } catch {
        return 'mediacenter';
    }
}

/**
 * 替换 DATABASE_URL 中的数据库名
 */
function replaceDatabaseName(url: string, newDb: string): string {
    try {
        const u = new URL(url);
        u.pathname = `/${newDb}`;
        return u.href;
    } catch {
        return url;
    }
}

/**
 * 确保数据库已存在，不存在则自动创建
 */
async function ensureDatabaseExists(): Promise<void> {
    const targetDb = parseDatabaseName(config.databaseUrl);
    const adminUrl = replaceDatabaseName(config.databaseUrl, 'postgres');

    const tempPool = new Pool({ connectionString: adminUrl, max: 1 });
    try {
        const result = await tempPool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [targetDb]);
        if (result.rowCount === 0) {
            await tempPool.query(`CREATE DATABASE "${targetDb}"`);
            console.log(`[DB] 数据库 "${targetDb}" 已创建`);
        }
    } finally {
        await tempPool.end();
    }
}

/**
 * 初始化数据库连接池并自动运行迁移
 */
export async function initDatabase(): Promise<ReturnType<typeof drizzle>> {
    if (db) return db;

    console.log('[DB] 初始化');

    // 自动创建数据库（如不存在）
    if (!process.env.MC_DB_MODE) await ensureDatabaseExists();

    pool = new Pool({
        connectionString: (() => {
            const u = new URL(config.databaseUrl);
            u.searchParams.set('options', '-c timezone=UTC');
            return u.href;
        })(),
        max: config.dbPoolSize,
        // 闲置 30s 断开，防止连接堆积
        idleTimeoutMillis: 30_000,
        // 连接最大存活时间，避免长时间连接被 PGBouncer 等中间件断开
        maxLifetimeSeconds: 60 * 30
    });

    await syncSchemaInternal();
    db = drizzle({ client: pool });
    if (!process.argv.includes('--migrate-only')) await pool.query('DELETE FROM refresh_tokens WHERE expires_at < now()');
    return db;
}
export async function syncSchemaInternal() {
    if (!pool) throw Error('Pool unavailable');
    await migrate(pool, config.databaseUrl);
}
/**
 * 获取数据库实例
 */
export function getDatabase(): ReturnType<typeof drizzle> {
    if (!db) {
        throw new Error('数据库尚未初始化，请先调用 initDatabase()');
    }
    return db;
}

/**
 * 根据环境变量配置创建/更新管理员账户
 * 每次启动都会用最新的 ADMIN_USERNAME / ADMIN_PASSWORD 覆盖
 */
export async function ensureDefaultUsers(): Promise<void> {
    const db = getDatabase();
    const { admin } = config.defaultUsers;
    const hash = hashPassword(admin.password);

    const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, admin.username)).limit(1).execute();

    if (existing.length > 0) {
        await db.update(schema.users).set({ passwordHash: hash, role: 'admin' }).where(eq(schema.users.id, existing[0].id)).execute();
        console.log(`[DB] 管理员 ${admin.username} 已更新`);
        return;
    }

    await db
        .insert(schema.users)
        .values({
            id: uuidv4(),
            username: admin.username,
            passwordHash: hash,
            role: 'admin'
        })
        .execute();
    console.log(`[DB] 管理员账号已创建: ${admin.username}`);
}

/** API 服务账户的保留用户名（静态 API 令牌对应的系统账号，不可密码登录） */
export const API_USERNAME = 'api';
/** API 服务账户的用户 id（启动时创建/解析后填充，供 auth 中间件映射） */
export let apiUserId: string | null = null;

/**
 * 确保 API 服务账户存在（仅当配置了 API_TOKEN 时调用），返回其 id。
 * - 该账户对应静态 API 令牌，授予管理员权限
 * - 密码为随机不可知哈希 → 无法通过用户名密码登录
 * - 用户名保留，防止被注册占用
 */
export async function ensureApiUser(): Promise<string> {
    const db = getDatabase();
    const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, API_USERNAME)).limit(1).execute();
    if (existing) {
        // 服务账户始终为管理员（防止被降权）
        await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, existing.id)).execute();
        apiUserId = existing.id;
        return existing.id;
    }
    const id = uuidv4();
    await db
        .insert(schema.users)
        .values({
            id,
            username: API_USERNAME,
            passwordHash: hashPassword(randomBytes(32).toString('hex')),
            role: 'admin'
        })
        .execute();
    apiUserId = id;
    console.log(`[DB] API 服务账户已创建: ${API_USERNAME}`);
    return id;
}

/** pg_trgm 相似度函数：similarity(column, 'keyword') */
export function similarity(column: any, value: string): SQL {
    return sql`similarity(${column}, ${value})`;
}

/** 计算 API 令牌的 SHA-256 哈希（数据库只存哈希，不存明文） */
export function hashApiToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

/**
 * 从数据库中查找 API 令牌（管理面板生成），返回对应的服务账户身份。
 * 找到则更新 lastUsedAt；未找到返回 null。
 */
export async function resolveDbApiToken(token: string): Promise<Express.Request['user'] | null> {
    if (!db) return null;
    try {
        const rows = await db
            .select({ id: schema.apiTokens.id, role: schema.apiTokens.role })
            .from(schema.apiTokens)
            .where(eq(schema.apiTokens.token, hashApiToken(token)))
            .limit(1)
            .execute();
        const row = rows[0];
        if (!row) return null;

        // 异步更新 lastUsedAt（失败不阻塞认证）
        db.update(schema.apiTokens)
            .set({ lastUsedAt: new Date().toISOString() })
            .where(eq(schema.apiTokens.id, row.id))
            .execute()
            .catch(() => {});

        // 确保 API 服务账户存在（token 映射到该账户，角色 admin）
        let apiId = apiUserId;
        if (!apiId) {
            apiId = await ensureApiUser();
        }
        return { id: apiId, username: API_USERNAME, role: 'admin' };
    } catch (err) {
        console.warn('[DB] 查询 API 令牌失败:', err instanceof Error ? err.message : err);
        return null;
    }
}

/** pg_bigm 2-gram 相似度函数(东亚文字友好, 2 字词优于 trgm)：bigm_similarity(column, 'keyword') */
export function bigmSimilarity(column: any, value: string): SQL {
    return sql`bigm_similarity(${column}, ${value})`;
}

/** PostgreSQL 当前时间戳（SQL 标准，时区感知） */
export function currentTimestamp(): SQL {
    return sql`CURRENT_TIMESTAMP`;
}

/** PostgreSQL 时区间隔：CURRENT_TIMESTAMP + N * INTERVAL '1 day' */
export function intervalDays(days: number): SQL {
    return sql`CURRENT_TIMESTAMP + ${days} * INTERVAL '1 day'`;
}
/**
 * 关闭数据库连接池
 */
export async function closeDatabase(): Promise<void> {
    if (pool) {
        await pool.end();
        pool = null;
        db = null;
        console.log('[DB] 数据库连接池已关闭');
    }
}

export { schema };
