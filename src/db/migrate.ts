import type pg from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { baseline } from './baseline';

export const upgrade = `
CREATE TABLE IF NOT EXISTS schema_migrations(version text primary key, checksum text not null, applied_at timestamptz default now());
ALTER TABLE media ADD COLUMN IF NOT EXISTS width integer, ADD COLUMN IF NOT EXISTS height integer, ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS kind text DEFAULT 'favorite';
ALTER TABLE collection_media ADD COLUMN IF NOT EXISTS position integer;
CREATE TABLE IF NOT EXISTS device_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,name text NOT NULL,last_active timestamptz DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz);
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES device_sessions ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS refresh_device_idx ON refresh_tokens(device_id);
CREATE TABLE IF NOT EXISTS watch_progress(user_id uuid REFERENCES users ON DELETE CASCADE,media_id uuid REFERENCES media ON DELETE CASCADE,position_sec float8 NOT NULL DEFAULT 0,duration_sec float8,completed boolean NOT NULL DEFAULT false,last_watched_at timestamptz NOT NULL DEFAULT now(),revision int NOT NULL DEFAULT 1, PRIMARY KEY(user_id,media_id));
CREATE INDEX IF NOT EXISTS resume_idx ON watch_progress(user_id,last_watched_at DESC);
CREATE TABLE IF NOT EXISTS watch_history(session_id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,media_id uuid NOT NULL REFERENCES media ON DELETE CASCADE,position_sec float8 DEFAULT 0,duration_sec float8,completed boolean DEFAULT false,last_watched_at timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS history_idx ON watch_history(user_id,last_watched_at DESC);
CREATE TABLE IF NOT EXISTS media_subtitles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), media_id uuid NOT NULL REFERENCES media ON DELETE CASCADE,filename text NOT NULL,format text NOT NULL, language text,mtime float8,UNIQUE(media_id,filename));
CREATE TABLE IF NOT EXISTS jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL REFERENCES users ON DELETE CASCADE,kind text NOT NULL,args jsonb NOT NULL,dedupe text NOT NULL,status text NOT NULL DEFAULT 'pending',progress int DEFAULT 0,attempts int DEFAULT 0,available_at timestamptz DEFAULT now(),lease_until timestamptz,result jsonb,error text,created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS jobs_active ON jobs(dedupe) WHERE status IN ('pending','running');
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status,available_at);
`;

export function backup(url: string, exec: (file: string, args: string[], options: object) => unknown = execFileSync) {
    const dir = process.env.MC_BACKUP_DIR;
    if (!dir) throw Error('Set MC_BACKUP_DIR to a persistent directory before upgrading an existing database');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, 'mc-' + Date.now() + '-' + randomUUID() + '.dump');
    const tmp = file + '.partial';
    const u = new URL(url);
    const env = {
        ...process.env,
        PGUSER: decodeURIComponent(u.username),
        PGPASSWORD: decodeURIComponent(u.password),
        PGHOST: u.hostname,
        PGPORT: u.port || '5432',
        PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
        PGSSLMODE: u.searchParams.get('sslmode') || process.env.PGSSLMODE
    };
    exec('pg_dump', ['-Fc', '-f', tmp], { env, windowsHide: true });
    if (!statSync(tmp).size) throw Error('Empty dump');
    exec('pg_restore', ['--list', tmp], { stdio: 'ignore', windowsHide: true });
    renameSync(tmp, file);
    const archives = readdirSync(dir)
        .filter((n) => /^mc-\d{13}-[a-f0-9-]{36}\.dump$/.test(n))
        .sort()
        .reverse();
    for (const old of archives.slice(5)) unlinkSync(join(dir, old));
}

export async function migrate(pool: pg.Pool, url: string, dump: (url: string) => void = backup) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        await c.query('SELECT pg_advisory_xact_lock(67211002)');
        const checksum = createHash('sha256')
            .update((baseline + upgrade).replaceAll('\r', ''))
            .digest('hex');
        const [{ ledger, empty }] = (await c.query("select to_regclass('public.schema_migrations') as ledger, not exists(select from pg_tables where schemaname='public') as empty")).rows;
        if (ledger) {
            const [row] = (await c.query("SELECT checksum FROM schema_migrations WHERE version='001'")).rows;
            if (row) {
                if (row.checksum !== checksum) throw Error('Migration checksum mismatch');
                await c.query('COMMIT');
                return;
            }
        }
        if (empty && process.env.MC_DB_MODE === 'external' && process.env.MC_ALLOW_EMPTY_DB !== 'true') {
            throw Error('Empty external database. Confirm its identity before setting MC_ALLOW_EMPTY_DB=true for first initialization.');
        }
        if (!empty) dump(url);
        await c.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        const vector = (await c.query("select 1 from pg_available_extensions where name='vector'")).rows.length > 0;
        if (process.env.MC_DB_MODE && !vector) throw Error('Container requires pgvector');
        if (vector) await c.query('CREATE EXTENSION IF NOT EXISTS vector');
        if (empty) await c.query(vector ? baseline : baseline.replace(/^.*(?:vector\(1024\)|media_embedding_hnsw_idx).*$/gm, ''));
        else {
            // Fail closed for unrecognised snapshots, without attempting an inferred schema diff.
            for (const [, table, body] of baseline.matchAll(/CREATE TABLE "([a-z_]+)" \(([^;]+)\);/g)) {
                const cols = Array.from(body.matchAll(/^\s*"([a-z_]+)"/gm), (m) => m[1]).filter((name) => name !== 'embedding');
                await c.query('select ' + cols.join(',') + ' from public.' + table + ' limit 0');
            }
        }
        if (vector && !empty) {
            await c.query('ALTER TABLE media ADD COLUMN IF NOT EXISTS embedding vector(1024)');
            await c.query('CREATE INDEX IF NOT EXISTS media_embedding_hnsw_idx ON media USING hnsw(embedding vector_cosine_ops)');
        }
        await c.query(upgrade);
        await c.query("INSERT INTO schema_migrations(version,checksum) VALUES ('001',$1)", [checksum]);
        await c.query('COMMIT');
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}
