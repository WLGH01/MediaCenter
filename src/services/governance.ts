import { transaction, sql, requireRow, Failure } from '../repositories/db';
import { serverEvents } from '../utils/serverEvents';
import { invalidateSearchCache } from '../utils/searchCache';
export async function manageTags(ids: string[], names: string[], mode: 'add' | 'remove' | 'replace') {
    const result = await transaction(async (run) => {
        const media = sql`select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)`;
        const tags = sql`select distinct value as name from jsonb_array_elements_text(${JSON.stringify(names)}::jsonb)`;
        const members = await run(sql`select id from media where id in (${media}) and deleted_at is null order by id for update`);
        if (members.length !== new Set(ids).size) throw new Failure(404, 'media.notFound');
        if (mode !== 'add')
            await run(sql`delete from media_tags where media_id in (${media}) and ${mode === 'replace' ? sql`true` : sql`tag_id in (select id from tags where name in (${tags}))`}`);
        if (mode !== 'remove') {
            await run(sql`insert into tags(name) ${tags} on conflict(name) do nothing`);
            await run(sql`insert into media_tags(media_id,tag_id) select m.id,t.id from media m cross join tags t where m.id in (${media}) and t.name in (${tags}) on conflict do nothing`);
        }
        return { updated: members.length };
    });
    invalidateSearchCache();
    for (const mediaId of ids) serverEvents.emit('media.updated', { type: 'updated', mediaId, visibility: { minRole: 'admin', uploaderId: null } });
    return result;
}
export async function merge(kind: 'authors' | 'tags', id: string, targetId?: string, name?: string) {
    if (id === targetId || !!targetId === !!name) throw new Failure(400, 'invalid target');
    const table = kind === 'authors' ? sql`authors` : sql`tags`;
    const result = await transaction(async (run) => {
        const items = await run(sql`select * from ${table} where id in (${id},${targetId ?? id}) order by id for update`);
        const from = requireRow(items.find((x) => x.id === id));
        const to = requireRow(items.find((x) => x.id === (targetId ?? id)));
        const aliases = JSON.stringify([...new Set([...from.alt_names, ...to.alt_names, from.name])].filter((x) => x !== (name ?? to.name)));
        await run(sql`update ${table} set name=${name ?? to.name},alt_names=array(select jsonb_array_elements_text(${aliases}::jsonb)) where id=${to.id}`);
        if (targetId) {
            if (kind === 'authors') {
                await run(sql`update authors set urls=array(select distinct unnest(urls||(select urls from authors where id=${id}))) where id=${targetId}`);
                await run(sql`update media set author_id=${targetId} where author_id=${id}`);
            } else await run(sql`insert into media_tags(media_id,tag_id) select media_id,${targetId} from media_tags where tag_id=${id} on conflict do nothing`);
            await run(sql`delete from ${table} where id=${id}`);
        }
        return { id: to.id, name: name ?? to.name };
    });
    invalidateSearchCache();
    return result;
}
