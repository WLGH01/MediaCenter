import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { baseline } from '../src/db/baseline.ts';
import { migrate, backup, upgrade } from '../src/db/migrate.ts';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const db = await PGlite.create({ extensions: { vector, pg_trgm } });
const pool = { connect: async () => ({ release() {}, query: async (s, p) => (p ? db.query(s, p) : (await db.exec(s)).at(-1)) }) };
try {
    await db.exec('create extension vector;create extension pg_trgm;' + baseline + "insert into users(username,password_hash) values('fixture','hash')");
    assert.doesNotMatch(upgrade, /\b(drop|rename|truncate|delete\s+from)\b/i);
    let backups = 0;
    const url = 'postgres://postgres@localhost/test';
    await assert.rejects(
        migrate(pool, url, () => {
            throw Error('disk full');
        }),
        /disk full/
    );
    assert.equal((await db.query("select to_regclass('jobs') as j")).rows[0].j, null);
    await migrate(pool, url, () => backups++);
    await migrate(pool, url, () => backups++);
    assert.equal(backups, 1);
    assert.equal((await db.query('select username from users')).rows[0].username, 'fixture');
    await db.exec("update schema_migrations set checksum='invalid'");
    await assert.rejects(
        migrate(pool, url, () => backups++),
        /checksum/
    );
    const dir = (process.env.MC_BACKUP_DIR = mkdtempSync(join(tmpdir(), 'backup-test-')));
    writeFileSync(join(dir, 'unrelated.dump'), 'keep');
    for (let i = 0; i < 6; i++)
        backup(url, (command, args) => {
            if (command === 'pg_dump') writeFileSync(args.at(-1), 'fixture');
            else assert.equal(command, 'pg_restore');
        });
    assert.equal(readdirSync(dir).filter((n) => n.startsWith('mc-')).length, 5);
    assert(readdirSync(dir).includes('unrelated.dump'));
    console.log('legacy migration, rollback, checksum, repeat startup and mocked archive rotation passed');
} finally {
    await db.close();
}
