import { createServer } from 'node:http';
import './contracts.mjs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite-pgvector';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { build } from 'esbuild';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
const root = mkdtempSync(join(tmpdir(), 'mc-test-'));
mkdirSync(join(root, 'empty'));
const pg = await PGlite.create({ extensions: { vector, pg_trgm } });

const port = 30000 + Math.floor(Math.random() * 10000);
const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port, maxConnections: 8 });
await server.start();
const embedding = createServer((req, res) => {
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ index: 0, embedding: Array(1024).fill(0.1) }] }));
});
await new Promise((resolve) => embedding.listen(0, '127.0.0.1', resolve));
const api = randomUUID(),
    password = randomUUID();
const { outputFiles } = await build({
    stdin: { contents: readFileSync('src/index.ts', 'utf8').replace('server.listen(port,', 'server.listen(port,"127.0.0.1",'), resolveDir: process.cwd() + '/src', loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    write: false
});
const app = spawn(process.execPath, ['--input-type=module'], {
    env: {
        ...process.env,
        DOTENV_CONFIG_PATH: join(root, 'none'),
        JWT_SECRET: randomUUID(),
        ADMIN_USERNAME: 'tester',
        ADMIN_PASSWORD: password,
        API_TOKEN: api,
        MCP_ENABLED: 'true',
        MCP_TOKEN: api,
        ENTITY_DICT_PATH: join(process.cwd(), 'entity-dict.json'),
        ALLOW_REGISTRATION: 'false',
        MC_SCAN_ROOT: root,
        UPLOAD_DIR: root,
        PORT: String(port + 1),
        SSL_CERT: '',
        SSL_KEY: '',
        EMBEDDING_API_KEY: '',
        EMBEDDING_DIM: '1024',
        EMBEDDING_BASE_URL: 'http://127.0.0.1:' + embedding.address().port,
        DATABASE_URL: 'postgres://postgres@127.0.0.1:' + port + '/postgres'
    },
    stdio: ['pipe', 'pipe', 'inherit']
});
app.stdin.end(outputFiles[0].contents);
let ready = false;
app.stdout.on('data', (b) => {
    if (b.toString().includes('服务已开通')) ready = true;
});
const base = 'http://127.0.0.1:' + (port + 1);
async function call(path, method = 'GET', body, token = api, status = 200) {
    const r = await fetch(base + '/api/' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(body)
    });
    const data = await r.json();
    assert.equal(r.status, status, path + ' ' + JSON.stringify(data.error));
    return data;
}
try {
    for (let i = 0; !ready && app.exitCode === null && i < 200; i++) await wait(100);
    assert(ready, 'startup');
    const credentials = { username: 'tester', password };
    const auth = await call('auth/login', 'POST', credentials, null);
    assert.deepEqual(Object.keys(auth).sort(), ['message', 'refreshToken', 'token', 'user']);
    const next = await call('auth/refresh', 'POST', { refreshToken: auth.refreshToken }, null);
    assert.equal((await call('auth/profile', 'GET', undefined, next.token)).user.username, 'tester');
    await call('auth/refresh', 'POST', { refreshToken: auth.refreshToken }, null, 401);
    const list = await call('media?limit=0');
    assert.equal(list.items, undefined);
    assert.equal(list.pagination.limit, 0);
    const { collection } = await call('collections', 'POST', { name: 'test' }, api, 201);
    const { tag } = await call('tags', 'POST', { name: 'test' }, api, 201);
    assert.equal((await call('tags', 'POST', { name: 'test' })).tag.id, tag.id);
    await call('admin/users', 'GET', undefined, null, 401);
    console.log('legacy HTTP smoke passed');

    const tv = await call('auth/login', 'POST', { ...credentials, deviceName: 'Living room' }, null);
    const refreshed = await call('auth/refresh', 'POST', { refreshToken: tv.refreshToken }, null);
    const device = (await call('auth/devices', 'GET', undefined, refreshed.token)).devices[0];
    await call('auth/devices/' + device.id, 'DELETE', undefined, next.token);
    await call('auth/profile', 'GET', undefined, refreshed.token, 401);
    await call('auth/refresh', 'POST', { refreshToken: refreshed.refreshToken }, null, 401);
    const a = randomUUID(),
        b = randomUUID();
    const actor = (await pg.query("select id from users where username='api'")).rows[0].id;
    const real = process.env.MC_REAL_VIDEO === '1';
    if (real) execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=3', '-c:v', 'libx264', join(root, 'a.mp4')]);
    else writeFileSync(join(root, 'a.mp4'), 'sample');
    writeFileSync(join(root, 'a.srt'), '1\n00:00:01,000 --> 00:00:03,000\nhello');
    for (const [id, key] of [
        [a, 'a'],
        [b, 'b']
    ]) {
        await pg.query(
            "insert into media(id,title,file_name,file_path,mime_type,uploader_id,min_role,file_hash,height,duration,file_size) values($1,$2,$2,$3,'video/mp4',$4,'owner','sample',1080,60,6)",
            [id, key, join(root, key + '.mp4'), actor]
        );
    }
    const item = 'media/' + a;
    const p = await call(item + '/progress', 'PUT', { positionSec: 12, durationSec: 60 });
    assert.equal((await call('me/continue')).items[0].position_sec, 12);
    await call(item + '/progress', 'PUT', { positionSec: 9, revision: 0 }, api, 409);
    await call(item + '/progress', 'PUT', { positionSec: 60, completed: true, sessionId: p.sessionId, revision: 1 });
    assert.equal((await call('me/history')).items.length, 1);
    assert.equal((await call('me/continue')).items, undefined);
    await call(item + '/progress', 'PUT', { positionSec: 5 }, next.token);
    assert.equal((await call('me/history', 'GET', undefined, next.token)).items.length, 1);
    const c = 'collections/' + collection.id;
    await call(c + '/media', 'POST', { mediaIds: [b, a] });
    await call(c + '/order', 'PUT', { mediaIds: [a, b] });
    assert.equal((await call(c + '/next?mediaId=' + a)).nextId, b);
    assert.equal((await call(c + '/media?sortBy=position')).items[0].id, a);
    const url = (await call(item + '/subtitles')).tracks[0].url;
    assert.match(await (await fetch(base + url + '&format=vtt')).text(), /^WEBVTT/);
    assert.equal((await fetch(base + url.replace(a, b))).status, 404);
    await call(item + '/subtitles', 'GET', undefined, null, 404);
    assert.equal((await call('media?fileHash=sample&minHeight=1080&maxDuration=60&sortBy=progress')).items.length, 2);
    assert.equal((await call('media?minHeight=2160')).pagination.total, 0);
    const stream = (await call(item + '/stream-token')).streamUrl;
    assert.equal((await fetch(base + stream, { headers: { Range: 'bytes=0-2' } })).status, 206);
    const task = await call('admin/jobs', 'POST', { kind: 'duplicates' }, api, 202);
    async function poll(id) {
        for (let i = 0; i < 60; i++) {
            const r = await call('admin/jobs/' + id);
            if (r.status === 'done') return r;
            await wait(100);
        }
        assert.fail('job did not complete');
    }
    assert.equal((await poll(task.id)).result.length, 1);
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const endpoint = new URL(base + '/mcp');
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401);
    const client = new Client({ name: 'smoke', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: 'Bearer ' + api } } }));
    assert.equal((await client.listTools()).tools.length, 13);
    const resources = await client.listResources();
    assert.equal(resources.resources.length, 3);
    for (const r of resources.resources) assert((await client.readResource({ uri: r.uri })).contents.length);
    async function tool(name, args = {}) {
        const r = await client.callTool({ name, arguments: args });
        assert(!r.isError, name + ' ' + (r.isError ? r.content[0].text : ''));
        return JSON.parse(r.content[0].text);
    }
    await tool('get_library_stats');
    await tool('get_media_detail', { id: a });
    await tool('list_authors_and_tags');
    assert.equal((await tool('find_duplicate_videos')).length, 1);
    await tool('manage_media_tags', { mediaIds: [a], mode: 'add', tags: ['demo'] });
    await tool('merge_or_rename_tags', { id: tag.id, name: 'renamed' });
    const author = (await call('authors', 'POST', { name: 'writer' }, api, 201)).author;
    await tool('merge_or_rename_authors', { id: author.id, name: 'creator' });
    await tool('update_media_metadata', { id: a, title: 'episode', author: 'creator' });
    assert.equal((await tool('search_media', { search: 'episode' })).items[0].id, a);
    await tool('manage_collections', { action: 'create', name: 'series' });
    const scan = await tool('trigger_directory_scan', { path: join(root, 'empty') });
    await poll(scan.id);
    assert.equal((await tool('get_job_status', { id: scan.id })).status, 'done');
    const rebuild = await tool('rebuild_embeddings', { mediaId: a });
    await poll(rebuild.id);
    assert.equal((await tool('search_media', { search: 'semantic-only' })).items[0].id, a);
    assert((await client.callTool({ name: 'search_media', arguments: { illegal: true } })).isError);
    await client.close();
    console.log('device, playback, subtitle, queue and MCP integration passed');

    await call('media/stats');
    await call('media/' + a);
    await call('media/' + a + '/collections');
    await call('media/' + a, 'PUT', { description: 'updated', tags: ['demo'], publishedAt: '2024-01-01T00:00:00Z' });
    assert.equal((await call('media?tags=demo&sortBy=publishedAt')).items[0].id, a);
    await call('collections');
    await call(c, 'PUT', { name: 'revised' });
    await call(c + '/media/' + a, 'DELETE');
    await call(c, 'DELETE');
    await call('tags');
    await call('tags/' + tag.id, 'PUT', { altNames: ['old'] });
    await call('tags/' + tag.id, 'DELETE');
    await call('authors');
    await call('authors/' + author.id);
    await call('authors/' + author.id, 'PUT', { name: 'new name' });
    await call('authors/' + author.id, 'DELETE');
    const { user } = await call('admin/users', 'POST', { username: 'visitor', password: 'Example9000' }, api, 201);
    await call('users/' + user.id);
    await call('admin/users/' + user.id + '/role', 'PUT', { role: 'guest' });
    await call('admin/users/' + user.id + '/toggle-ban', 'POST');
    await call('admin/users/' + user.id, 'DELETE');
    const key = await call('admin/api-tokens', 'POST', { name: 'test' }, api, 201);
    await call('media', 'GET', undefined, key.token);
    const { tokens } = await call('admin/api-tokens');
    await call('admin/api-tokens/' + tokens[0].id, 'DELETE');
    await call('admin/media-by-path?prefix=' + encodeURIComponent(root));
    await call('admin/scan', 'POST', { path: join(root, 'empty') });
    await call('admin/batch-delete-media', 'POST', { pathPrefix: join(root, 'absent') });
    assert.equal((await fetch(base + '/api/csp-report', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status, 204);
    const events = await fetch(base + '/api/events?token=' + api);
    assert.match(events.headers.get('content-type'), /event-stream/);
    await events.body.cancel();
    const { downloadUrl } = await call(item + '/stream-token');
    assert.equal((await fetch(base + downloadUrl)).status, 200);
    if (real) {
        for (const kind of ['probe', 'thumbnail', 'sprite', 'transcode']) {
            const job = await call('admin/jobs', 'POST', { kind, mediaId: a }, api, 202);
            await poll(job.id);
        }
        const thumb = (await call(item)).media.thumbUrl;
        assert.equal((await fetch(base + thumb)).status, 200);
        const { id } = await call('media', 'POST', { filePath: join(root, 'a.mp4'), fileHash: 'import' }, api, 201);
        await call('media', 'POST', { filePath: join(root, 'a.mp4'), fileHash: 'import' }, api, 409);
        const form = new FormData();
        form.set('file', new Blob([readFileSync(join(root, 'a.mp4'))], { type: 'video/mp4' }), 'fixture.mp4');
        const upload = await fetch(base + '/api/media/upload', { method: 'POST', body: form, headers: { Authorization: 'Bearer ' + api } });
        assert.equal(upload.status, 201);
        const uploaded = await upload.json();
        await pg.query('update media set deleted_at=now() where id=$1', [uploaded.id]);
        await call('media/' + uploaded.id + '/restore', 'PUT');
        await call('media/' + uploaded.id, 'DELETE');
        console.log('native media processing, upload and import passed');
    }
    await call('auth/register', 'POST', { username: 'disabled', password }, null, 403);
    await call('auth/change-password', 'POST', { oldPassword: password, newPassword: 'Example9000' }, next.token);
    await call('auth/logout', 'POST', {}, next.token);
    await call('admin/reset-db', 'POST');
    await call('media');
    console.log('legacy administration and reset on disposable database passed');
} finally {
    app.kill();
    embedding.close();
    await wait(200);
    await server.stop();
    await pg.close();
}
