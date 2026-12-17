import { rows, sql, transaction, visible, requireRow, Failure, type Actor } from '../repositories/db';
import { randomUUID } from 'node:crypto';
import { generateSignedUrl } from '../utils/signUrl';
export async function progress(a: Actor, id: string, p: { positionSec: number; durationSec?: number; completed?: boolean; sessionId?: string; revision?: number }) {
    return transaction(async (run) => {
        requireRow((await run(sql`select id from media m where id=${id} and ${visible(a)}`))[0]);
        const [r] = await run(sql`insert into watch_progress(user_id,media_id,position_sec,duration_sec,completed)
 values(${a.id},${id},${p.positionSec},${p.durationSec ?? null},${p.completed ?? false})
 on conflict(user_id,media_id) do update set position_sec=excluded.position_sec,duration_sec=coalesce(excluded.duration_sec,watch_progress.duration_sec),completed=excluded.completed,last_watched_at=now(),revision=watch_progress.revision+1
 where ${p.revision ?? null}::int is null or watch_progress.revision=${p.revision ?? null} returning *`);
        if (!r) throw new Failure(409, 'progress.stale');
        const [h] = await run(sql`insert into watch_history(session_id,user_id,media_id,position_sec,duration_sec,completed)
 values(${p.sessionId ?? randomUUID()},${a.id},${id},${r.position_sec},${r.duration_sec},${r.completed})
 on conflict(session_id) do update set position_sec=excluded.position_sec,duration_sec=excluded.duration_sec,completed=excluded.completed,last_watched_at=now()
 where watch_history.user_id=excluded.user_id and watch_history.media_id=excluded.media_id returning session_id`);
        if (!h) throw new Failure(409, 'progress.sessionMismatch');
        return { ...r, sessionId: h.session_id };
    });
}
export async function history(a: Actor, all: boolean, limit: number) {
    const items = await rows(
        sql`select p.*,m.title,m.mime_type,m.height,m.author_id as "authorId",(select name from authors where id=m.author_id) as "authorName",m.thumb_path is not null as thumb from ${all ? sql`watch_history` : sql`watch_progress`} p join media m on m.id=p.media_id where p.user_id=${a.id} and ${visible(a)} and ${all ? sql`true` : sql`not p.completed and p.position_sec>0`} order by last_watched_at desc limit ${limit}`
    );
    return {
        items: items.map((p) => ({
            ...p,
            streamUrl: generateSignedUrl(p.media_id, 'stream', a.id, { role: a.role }),
            thumbUrl: p.thumb ? generateSignedUrl(p.media_id, 'thumb', a.id, { role: a.role }) : undefined
        }))
    };
}
export async function reorder(a: Actor, id: string, ids: string[]) {
    return transaction(async (run) => {
        requireRow((await run(sql`select id from collections where id=${id} and user_id=${a.id} for update`))[0]);
        const members = await run(sql`select media_id from collection_media where collection_id=${id} for update`);
        const unique = new Set(ids);
        if (unique.size !== ids.length || members.length !== ids.length || members.some((m) => !unique.has(m.media_id))) throw new Failure(409, 'collection.membersChanged');
        await run(
            sql`update collection_media set position=t.n from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) with ordinality as t(id,n) where collection_id=${id} and media_id=t.id::uuid`
        );
        return { ordered: ids.length };
    });
}
export async function next(a: Actor, id: string, mediaId: string) {
    const [r] = await rows(
        sql`with ordered as (select m.id,lead(m.id) over(order by cm.position nulls last,cm.created_at,m.id) as next_id from collection_media cm join collections c on c.id=cm.collection_id join media m on m.id=cm.media_id where c.id=${id} and c.user_id=${a.id} and ${visible(a)} and m.mime_type like 'video/%') select next_id from ordered where id=${mediaId}`
    );
    return { nextId: requireRow(r).next_id, hasNext: !!r.next_id };
}

export async function readProgress(a: Actor, id: string) {
    const [item] = await rows(
        sql`select p.position_sec,p.duration_sec,p.completed,p.revision from watch_progress p join media m on m.id=p.media_id where p.user_id=${a.id} and m.id=${id} and ${visible(a)}`
    );
    return { item };
}
