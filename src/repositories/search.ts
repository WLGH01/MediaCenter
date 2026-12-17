import { sql, type SQL, ilike, or, desc, asc } from 'drizzle-orm';
import { schema, similarity } from '../db';
import config from '../config';
import type { Context } from '../services/context';
export function searchOptions(req: Context, conditions: SQL[], search: string | undefined, vec: number[] | null) {
    const m = schema.media;
    const q = req.query;
    for (const [key, column] of [
        ['Height', m.height],
        ['Duration', m.duration]
    ] as const) {
        const min = Number(q['min' + key]),
            max = Number(q['max' + key]);
        if (Number.isFinite(min)) conditions.push(sql`${column}>=${min}`);
        if (Number.isFinite(max)) conditions.push(sql`${column}<=${max}`);
    }
    if (!search) return;
    const keyword = or(ilike(m.title, '%' + search + '%'), ilike(m.description, '%' + search + '%'))!;
    const lexical = similarity(m.title, search);
    if (!vec || vec.length !== 1024) {
        conditions.push(keyword);
        return desc(lexical);
    }
    const weight = Number(q.semanticWeight ?? 0.5);
    const w = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0.5;
    const semantic = sql`coalesce(1-(${m.embedding} <=> ${JSON.stringify(vec)}::vector),0)`;
    conditions.push(or(keyword, sql`${semantic}>=${config.semanticMinRelevance}`)!);
    return desc(sql`((1-${w}::float8)*${lexical}+${w}::float8*${semantic})`);
}
export function extraSort(req: Context, sort: string, direction: string) {
    const column =
        sort === 'duration'
            ? schema.media.duration
            : sort === 'publishedAt'
              ? schema.media.publishedAt
              : sort === 'progress'
                ? sql`(select position_sec/nullif(duration_sec,0) from watch_progress where user_id=${req.user?.id ?? null} and media_id=${schema.media.id})`
                : null;
    return column ? sql`${direction === 'asc' ? asc(column) : desc(column)} nulls last` : undefined;
}
