import { claim, enqueue, finish, heartbeat, status } from '../repositories/jobs';
import { processJob } from '../services/processing';
import { serverEvents } from '../utils/serverEvents';
import { setTimeout as delay } from 'node:timers/promises';
import { realpath } from 'node:fs/promises';
import { relative, isAbsolute } from 'node:path';
import { Failure } from '../repositories/db';
import { z } from 'zod';
export { status };
export const jobInput = z.union([
    z.strictObject({ kind: z.literal('scan'), path: z.string().min(1) }),
    z.strictObject({ kind: z.literal('duplicates') }),
    z.strictObject({ kind: z.literal('embedding'), mediaId: z.uuid().optional() }),
    z.strictObject({ kind: z.enum(['probe', 'thumbnail', 'sprite', 'transcode']), mediaId: z.uuid() })
]);
export async function submit(actor: string, input: z.infer<typeof jobInput>) {
    const { kind, ...args } = input;
    if ('path' in args) {
        const root = await realpath(process.env.MC_SCAN_ROOT || '/media');
        args.path = await realpath(args.path);
        const rel = relative(root, args.path);
        if (rel.startsWith('..') || isAbsolute(rel)) throw new Failure(403, 'scan.outsideRoot');
    }
    return enqueue(actor, kind, args);
}
export async function legacyScan(actor: string, path: string) {
    const job = await enqueue(actor, 'scan', { path });
    while (true) {
        const result = await status(job.id, actor);
        if (result.status === 'done') return result.result;
        if (result.status === 'failed') throw Error('scan failed');
        await delay(350);
    }
}
let stopping = false;
export function stopJobs() {
    stopping = true;
}
export async function worker() {
    while (!stopping) {
        try {
            const job = await claim();
            if (!job) {
                await delay(1000);
                continue;
            }
            const { id, actor, args, kind, attempts } = job;
            let progress = 0;
            const emit = (status: string) => serverEvents.emit('job.progress', { id, actor, status, progress });
            const report = async (n: number) => {
                if (n === progress) return;
                progress = n;
                if (!(await heartbeat(id, attempts, n)).length) throw Error('lease lost');
                emit('running');
            };
            const timer = setInterval(() => heartbeat(id, attempts, progress).catch(() => console.warn('Job heartbeat failed')), 30000);
            try {
                emit('running');
                if (attempts > 3) throw Error('retry limit');
                const result = await processJob(kind, args, actor, report);
                if ((await finish(id, attempts, 'done', result)).length) {
                    progress = 100;
                    emit('done');
                }
            } catch {
                const state = attempts >= 3 ? 'failed' : 'pending';
                if ((await finish(id, attempts, state, null)).length) emit(state);
            } finally {
                clearInterval(timer);
            }
        } catch {
            console.warn('Queue temporarily unavailable');
            await delay(5000);
        }
    }
}
