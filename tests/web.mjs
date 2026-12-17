import { createServer } from 'node:http';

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
    stdin: {
        contents: readFileSync('src/index.ts', 'utf8')
            .replace("process.cwd(), 'public'", "process.cwd(), 'dist/public'")
            .replace('const app = express();', "const app = express();app.get('/previous.js',(req,res)=>res.type('application/javascript').send('self.skipWaiting()'));")
            .replace('server.listen(port,', 'server.listen(port,"127.0.0.1",'),
        resolveDir: process.cwd() + '/src',
        loader: 'ts'
    },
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

    const { chromium } = await import(process.env.MC_PLAYWRIGHT || 'playwright-core');
    const browser = await chromium.launch({ executablePath: process.env.MC_CHROME, headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 970 }, locale: 'zh-CN' });
        const page = await context.newPage();
        page.setDefaultTimeout(5500);
        page.on('pageerror', (e) => console.log('JS', e.message));
        page.on('response', (r) => {
            if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname);
        });
        console.log('Screenshots:', root);
        const shot = async (name) => {
            await wait(550);
            console.log(name, await page.evaluate(() => [document.body.scrollWidth, window.innerWidth, document.body.querySelectorAll('video').length]));
            assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), name);
            await page.screenshot({ path: join(root, name + '.png') });
        };
        await page.goto(base + '/offline.html');
        await page.evaluate(async () => {
            await navigator.serviceWorker.register('/previous.js');
            await navigator.serviceWorker.ready;
        });
        await page.goto(base);
        await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'));
        console.log('SW takeover OK');
        await shot('empty');
        await page.evaluate((t) => localStorage.setItem('mediacenter_auth', t), auth.token);
        const author = (await call('authors', 'POST', { name: '远山影像' }, api, 201)).author;
        const tag = (await call('tags', 'POST', { name: '自然' }, api, 201)).tag;
        const film = join(root, 'film.mp4');
        execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=10:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', film]);
        writeFileSync(join(root, 'film.zh.srt'), '1\n00:00:00,000 --> 00:00:30,000\n字幕测试');
        const col = (await call('collections', 'POST', { name: '山海之间', kind: 'series' }, auth.token, 201)).collection;
        const titles = ['落日群山', '星河之旅', '海岸线 · 蓝色时刻', '风吹麦浪', '暮光小镇', '极地漫游', '荒野追踪', '云上的日子', '寻迹 · 远方的灯塔', '岛屿来信', '一路向北', '森林与候鸟'];
        const ids = [];
        for (let i = 0; i < titles.length; i++) {
            const id = randomUUID();
            ids.push(id);
            const thumb = join(root, i + '.svg');
            const svg = readFileSync('client/public/horizon.svg', 'utf8')
                .replace('<defs>', '<defs><filter id="hue"><feColorMatrix type="hueRotate" values="' + [0, 203, 55, 350, 310, 183, 175, 235, 23, 321, 147, 280][i] + '"/></filter>')
                .replace('<path fill="url(#sky)"', '<g filter="url(#hue)" transform="' + (i % 2 ? 'translate(1500) scale(-1 1)' : '') + '"><path fill="url(#sky)"')
                .replace('</svg>', '</g></svg>')
                .replaceAll('cy="228"', 'cy="' + (228 - i * 10) + '"')
                .replace('r="94"', 'r="' + (94 - i * 5) + '"');
            writeFileSync(thumb, svg);
            await pg.query(
                "insert into media(id,title,file_name,file_path,mime_type,uploader_id,author_id,thumb_path,duration,height,width,created_at,file_size) values($1,$2,'film.mp4',$3,'video/mp4',$4,$5,$6,40,$7,1920,now()-make_interval(days=>$8),$9)",
                [id, titles[i], film, auth.user.id, author.id, thumb, i % 2 ? 1080 : 2160, i, (await import('node:fs')).statSync(film).size]
            );
            await pg.query('insert into media_tags values($1,$2)', [id, tag.id]);
            if (i >= 1 && i <= 6) await call('media/' + id + '/progress', 'PUT', { positionSec: i * 5, durationSec: 40 }, auth.token);
        }
        await call('collections/' + col.id + '/media', 'POST', { mediaIds: ids }, auth.token);
        await call('collections/' + col.id + '/order', 'PUT', { mediaIds: ids }, auth.token);
        await page.reload();
        await page.waitForSelector('.reel');
        await shot('home');
        await page.locator('.reel .media-card').first().hover();
        await page.waitForSelector('.preview');
        await page.mouse.move(10, 20);
        await page.waitForSelector('.preview', { state: 'detached' });
        await page.locator('.rail-foot button').click();
        await page.locator('.rail.mini').waitFor();
        await page.locator('.rail-foot button').click();
        await page.locator('.finder').click();
        await page.locator('.cmd-input').fill('星河');
        await page.waitForSelector('.cmd-item');
        await page.keyboard.press('Escape');
        await page.locator('.feature-actions button').click();
        await page.waitForSelector('.modal-open');
        await page.keyboard.press('Escape');
        console.log('preview, collapse, search and detail OK');
        await page.locator('.feature-actions button').blur();
        await page.setViewportSize({ width: 390, height: 844 });
        await shot('phone');
        assert(await page.locator('.rail').evaluate((e) => e.clientHeight < 85));
        await page.locator('.nav1').click();
        await page.waitForSelector('.wall');
        await shot('mobile-library');
        await page.setViewportSize({ width: 1366, height: 860 });
        await page.locator('button[aria-expanded=false]').first().click();
        await shot('filters');
        await page.locator('.filters .picks button').last().click();
        await page.reload();
        await page.waitForSelector('.wall');
        assert(page.url().includes('tags='));
        await page.locator('.nav2').click();
        await page.waitForSelector('.directory a');
        await shot('creators');
        await page.locator('.directory a').last().click();
        await shot('author');
        await page.locator('.nav4').click();
        await page.getByText('调整顺序').click();
        await page.locator('.device button').nth(1).click();
        await page.getByText('保存', { exact: true }).click();
        await page.waitForSelector('.modal-overlay', { state: 'detached' });
        await shot('collections');
        await page.locator('.nav6').click();
        await page.locator('.experiment input').check();
        assert.equal(await page.locator('a[href*=hanime-dl]').count(), 1);
        await page.locator('.experiment input').uncheck();
        assert.equal(await page.locator('a[href*=hanime-dl]').count(), 0);
        console.log('experiment OK');
        await page.goto(base + '/view/' + ids[1] + '?collection=' + col.id);
        await page.waitForSelector('.video-js');
        await shot('player');
        console.log(
            'playback',
            await page.evaluate(() => {
                const v = document.querySelector('video');
                return [v.currentTime, v.duration, v.textTracks.length];
            })
        );
        await page.keyboard.press('t');
        await shot('theater');
        await page.keyboard.press('Escape');
        await page.waitForSelector('.rail');
        await page.locator('video').hover();
        // Keep the playhead inside the cue while the remote track loads.
        await page.locator('video').evaluate((v) => {
            v.pause();
            v.currentTime = 15;
        });
        await page.waitForFunction(() => !document.querySelector('video')?.seeking);
        await page.locator('button.vjs-subs-caps-button').hover();
        await page.locator('.vjs-subs-caps-button li').filter({ hasText: 'SRT' }).click();
        await page.locator('.vjs-text-track-display').getByText('字幕测试').first().waitFor();
        await shot('subtitle');
        await page.locator('video').evaluate((v) => {
            v.currentTime = 39.7;
            return v.play();
        });
        await page.waitForURL('**/view/' + ids[0] + '?collection=*');
        console.log('automatic next OK');
        await page.setViewportSize({ width: 390, height: 844 });
        await shot('phone-player');
        await page.getByRole('button', { name: /媒体信息/ }).click();
        await page.waitForSelector('.film-metadata');
        await shot('metadata');
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1366, height: 860 });

        await page.locator('.nav5').click();
        await page.getByText('浅色', { exact: true }).click();
        await shot('settings');
        const lang = page.locator('.preferences select');
        await lang.selectOption('en-US');
        await page.getByText('Appearance', { exact: true }).waitFor();
        await page.locator('.preferences [role=switch]').last().check();
        await page.reload();
        await page.getByText('Appearance', { exact: true }).waitFor();
        assert(await page.locator('.preferences [role=switch]').last().isChecked());
        await page.locator('.preferences [role=switch]').last().uncheck();
        await lang.selectOption('zh-CN');
        console.log('language and preferences OK');
        await page.locator('.nav0').click();
        await shot('light');
        console.log('PWA', await page.evaluate(() => !!navigator.serviceWorker.controller));
        await context.setOffline(true);
        await page.reload();
        await shot('offline');
        assert(await page.evaluate(() => !!localStorage.getItem('mediacenter_auth')));
        await context.setOffline(false);
        await wait(1000);
        await page.waitForSelector('.reel');
        await page.locator('.nav3').click();
        await page.waitForSelector('.wall .media-card');
        const signout = page.waitForResponse(r => r.url().endsWith('/api/auth/logout'));
        await page.locator('.mast .exit').click();
        assert((await signout).ok());
        await page.waitForSelector('.blank');
        assert.equal(await page.locator('.wall .media-card').count(), 0);
        console.log('guest isolation OK');
    } finally {
        await browser.close();
    }
} finally {
    app.kill();
    embedding.close();
    await wait(200);
    await server.stop();
    await pg.close();
}
