import { rows, sql, requireRow } from '../repositories/db';
import { scanDirectory } from '../utils/scanner';
import { probeMedia, serializeMediaInfo } from '../utils/ffprobe';
import { embedMediaTitle } from '../utils/embedding';
import { ensureVideoThumbnail, getThumbDir } from '../utils/thumbnail';
import { tracks } from './subtitles';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { enqueue } from '../repositories/jobs';
import config from '../config';
import { computeFileHash } from '../utils/hash';
export const duplicates = (limit = 50) =>
    rows(
        sql`select file_hash,array_agg(id) as ids,count(*)::int as count from media where deleted_at is null and mime_type like 'video/%' and file_hash is not null and file_hash<>'' group by file_hash having count(*)>1 order by count(*) desc limit ${limit}`
    );
export async function processJob(kind: string, args: Record<string, string>, actor: string, report: (n: number) => Promise<void>) {
    requireRow((await rows(sql`select id from users where id=${actor} and role='admin' and banned=0`))[0]);
    if (kind === 'scan') {
        const result = await scanDirectory(args.path, { uploaderId: actor, actorId: actor, onProgress: report });
        for (const path of result.files) {
            const [m] = await rows(sql`select id from media where file_path=${path} and mime_type like 'video/%' and deleted_at is null limit 1`);
            if (m) {
                for (const task of ['probe', ...(config.serverThumbnails ? ['thumbnail'] : []), ...(config.embeddingBaseUrl ? ['embedding'] : [])])
                    await enqueue(actor, task, { mediaId: m.id });
            }
        }
        return result;
    }
    if (kind === 'duplicates' || (kind === 'embedding' && !args.mediaId)) {
        const list = await rows(
            sql`select id,title,file_path from media where deleted_at is null and mime_type like 'video/%' and ${kind === 'duplicates' ? sql`file_hash is null` : sql`true`}`
        );
        let n = 0;
        for (const m of list) {
            if (kind === 'duplicates') {
                const hash = await computeFileHash(m.file_path);
                await rows(sql`update media set file_hash=${hash} where id=${m.id} and file_hash is null and file_path=${m.file_path}`);
            } else if (!(await embedMediaTitle(m.id, m.title))) throw Error('embedding unavailable');
            await report(Math.floor((99 * ++n) / list.length));
        }
        return kind === 'duplicates' ? await duplicates() : { processed: n };
    }
    const m = requireRow((await rows(sql`select id,title,duration,file_path from media where id=${args.mediaId} and deleted_at is null`))[0]);
    if (kind === 'embedding') {
        if (!(await embedMediaTitle(m.id, m.title))) throw Error('embedding unavailable');
    } else if (kind === 'probe') {
        await tracks({ id: actor, role: 'admin', username: 'worker' }, m.id);
        const info = await probeMedia(m.file_path);
        if (!info) throw Error('probe failed');
        await rows(
            sql`update media set media_info=${serializeMediaInfo(info)},duration=${info.duration},width=${info.width},height=${info.height} where id=${m.id} and file_path=${m.file_path}`
        );
    } else if (kind === 'thumbnail') {
        const path = await ensureVideoThumbnail(m.file_path, m.id, m.duration);
        if (!path) throw Error('thumbnail failed');
        await rows(sql`update media set thumb_path=${path} where id=${m.id}`);
    } else if (kind === 'sprite' || kind === 'transcode') {
        const sprite = kind === 'sprite';
        const output = join(getThumbDir(), m.id + (sprite ? '.sprite.webp' : '.preview.mp4'));
        const flags = sprite
            ? ['-vf', 'fps=16/' + Math.max(1, Math.ceil(m.duration || 60)) + ',scale=240:-2,tile=4x4', '-frames:v', '1']
            : ['-t', '15', '-an', '-vf', 'scale=640:-2', '-c:v', 'libx264', '-movflags', '+faststart'];
        await promisify(execFile)('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', m.file_path, ...flags, output], { timeout: 120000 });
    } else throw Error('unknown job');
    return { mediaId: m.id };
}
