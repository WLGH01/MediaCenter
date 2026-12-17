import { rows, sql, requireRow } from './db';
import { createHash } from 'node:crypto';
export async function enqueue(actor: string, kind: string, args: object) {
    const data = JSON.stringify(args);
    const key = createHash('sha256')
        .update(actor + kind + data)
        .digest('hex');
    const [job] = await rows(sql`insert into jobs(actor,kind,args,dedupe) values(${actor},${kind},${data}::jsonb,${key})
 on conflict(dedupe) where status in ('pending','running') do update set dedupe=excluded.dedupe returning id,status`);
    return job;
}
export async function claim() {
    const [job] = await rows(sql`update jobs set status='running',lease_until=now()+interval '2 minutes',attempts=attempts+1
 where id=(select id from jobs where (status='pending' and available_at<=now()) or (status='running' and lease_until<now()) order by created_at for update skip locked limit 1) returning *`);
    return job;
}
export async function status(id: string, actor: string) {
    return requireRow((await rows(sql`select id,kind,status,progress,attempts,error,result from jobs where id=${id} and actor=${actor}`))[0]);
}
export const heartbeat = (id: string, attempt: number, progress: number) =>
    rows(sql`update jobs set lease_until=now()+interval '2 minutes',progress=${progress} where id=${id} and attempts=${attempt} and status='running' returning id`);
export async function finish(id: string, attempt: number, state: string, result: unknown) {
    return rows(sql`update jobs set status=${state},lease_until=null,progress=case when ${state}='done' then 100 else progress end,
 error=${state === 'done' ? null : 'job.executionFailed'},result=${JSON.stringify(result)}::jsonb,available_at=now()+make_interval(secs=>${attempt * 5}::int)
 where id=${id} and attempts=${attempt} and status='running' returning id`);
}
