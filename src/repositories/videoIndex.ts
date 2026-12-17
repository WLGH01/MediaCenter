import { rows, sql, visible } from './db';
import type { Context } from '../services/context';
export async function videoIndex(kind: 'tags' | 'authors', ctx: Context, page: number, limit: number, search?: string) {
    const from = kind === 'authors' ? sql`authors a join media m on m.author_id=a.id` : sql`tags a join media_tags t on a.id=t.tag_id join media m on m.id=t.media_id`;
    const filter = sql`from ${from} where ${visible(ctx.user!)} and m.mime_type like 'video/%' and ${search ? sql`(a.name ilike ${'%' + search + '%'} or exists(select 1 from unnest(a.alt_names) n where n ilike ${'%' + search + '%'}))` : sql`true`}`;
    const [{ total }] = await rows(sql`select count(distinct a.id)::int as total ${filter}`);
    const results = await rows(
        sql`select a.id,a.name,a.alt_names as "altNames",count(*)::int as "mediaCount" ${filter} group by a.id order by ${ctx.query.sortBy === 'name' ? sql`a.name` : sql`count(*) desc,a.name`},a.id limit ${limit} offset ${(page - 1) * limit}`
    );
    return { status: 200, body: { [kind]: results, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } } };
}
