import { basename, dirname, extname, join } from 'node:path';
import { realpath, readdir, lstat, readFile } from 'node:fs/promises';
import { createHmac, timingSafeEqual } from 'node:crypto';
import config from '../config';
import { rows, visible, sql, requireRow, Failure, type Actor } from '../repositories/db';
function sign(id: string, track: string, expires: number, path: string, role: string, owner: string) {
    return createHmac('sha256', config.jwtSecret)
        .update(JSON.stringify(['subtitle', id, track, expires, path, role, owner]))
        .digest('hex');
}
async function file(path: string, name: string) {
    const dir = await realpath(dirname(path));
    const target = join(dir, name);
    const stem = basename(path, extname(path));
    if (
        basename(name) !== name ||
        !name.startsWith(stem + '.') ||
        !/^(\.[\w-]+)?\.(srt|ass|vtt)$/i.test(name.slice(stem.length)) ||
        !(await lstat(target)).isFile() ||
        dirname(await realpath(target)) !== dir
    )
        throw new Failure(404, 'subtitle.missing');
    return target;
}
export async function tracks(a: Actor, id: string) {
    const m = requireRow((await rows(sql`select file_path,min_role,uploader_id from media m where id=${id} and ${visible(a)}`))[0]);
    const stem = basename(m.file_path, extname(m.file_path));
    const result = [];
    for (const name of await readdir(dirname(m.file_path))) {
        if (!name.startsWith(stem + '.') || !/^(\.[\w-]+)?\.(srt|ass|vtt)$/i.test(name.slice(stem.length))) continue;
        const target = await file(m.file_path, name).catch(() => null);
        if (!target) continue;
        const format = extname(name).slice(1).toLowerCase();
        const language = name.slice(stem.length + 1, -format.length - 1) || null;
        const [t] = await rows(
            sql`insert into media_subtitles(media_id,filename,format,language,mtime) values(${id},${name},${format},${language},${(await lstat(target)).mtimeMs}) on conflict(media_id,filename) do update set mtime=excluded.mtime returning id`
        );
        const expires = Math.floor(Date.now() / 1000) + config.defaultExpiresSeconds;
        const sig = sign(id, t.id, expires, m.file_path, m.min_role, m.uploader_id);
        result.push({ id: t.id, language, format, url: '/api/stream/' + id + '/subtitles/' + t.id + '?expires=' + expires + '&sig=' + sig });
    }
    return { tracks: result };
}
export async function subtitle(id: string, track: string, expires: number, sig: string, vtt: boolean) {
    const m = requireRow(
        (
            await rows(
                sql`select m.file_path,m.min_role,m.uploader_id,t.filename,t.format from media m join media_subtitles t on m.id=t.media_id where m.id=${id} and t.id=${track} and m.deleted_at is null`
            )
        )[0]
    );
    const expected = sign(id, track, expires, m.file_path, m.min_role, m.uploader_id);
    if (expires < Date.now() / 1000 || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) throw new Failure(403, 'signUrl.invalid');
    const path = await file(m.file_path, m.filename);
    if ((await lstat(path)).size > 16 * 1024 * 1024) throw new Failure(413, 'subtitle.large');
    let text = await readFile(path, 'utf8');
    if (vtt && m.format === 'srt') text = 'WEBVTT\n\n' + text.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2');
    if (vtt && m.format === 'ass') {
        const time = (s: string) => s.padStart(10, '0') + '0';
        text =
            'WEBVTT\n\n' +
            text
                .split(/\r?\n/)
                .filter((l) => l.startsWith('Dialogue:'))
                .map((l) => l.split(','))
                .filter((p) => p.length >= 10)
                .map(
                    (p) =>
                        time(p[1]) +
                        ' --> ' +
                        time(p[2]) +
                        '\n' +
                        p
                            .slice(9)
                            .join(',')
                            .replace(/\{[^}]*\}/g, '')
                            .replace(/\\N/g, '\n')
                )
                .join('\n\n');
    }
    return { text, type: vtt || m.format === 'vtt' ? 'text/vtt' : 'text/plain' };
}
