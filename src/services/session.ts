import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { transaction, rows, sql, Failure } from '../repositories/db';
const digest = (t: string) => createHash('sha256').update(t).digest('hex');
const days = Number(process.env.TV_SESSION_DAYS || 90);
const expiry = sql`now()+make_interval(days=>${Number.isInteger(days) && days > 0 ? days : 90}::int)`;
export async function startDevice(user: string, name: string) {
    const refreshToken = randomBytes(48).toString('hex');
    return transaction(async (run) => {
        const [d] = await run(sql`insert into device_sessions(user_id,name,expires_at) values(${user},${name},${expiry}) returning id`);
        await run(sql`insert into refresh_tokens(user_id,device_id,token,expires_at) values(${user},${d.id},${digest(refreshToken)},${expiry})`);
        return { deviceId: d.id as string, refreshToken };
    });
}
export async function rotate(token: string) {
    return transaction(async (run) => {
        const [r] = await run(
            sql`select t.id,t.device_id,u.id as uid,u.username,u.role,u.banned from refresh_tokens t join users u on u.id=t.user_id where ((t.device_id is null and t.token=${token}) or (t.device_id is not null and t.token=${digest(token)})) and t.expires_at>now() for update of t`
        );
        if (!r) throw new Failure(401, 'auth.refreshTokenInvalid');
        if (r.banned) throw new Failure(403, 'auth.banned');
        if (r.device_id) {
            const [active] = await run(sql`update device_sessions set last_active=now(),expires_at=${expiry} where id=${r.device_id} and revoked_at is null and expires_at>now() returning id`);
            if (!active) throw new Failure(401, 'auth.refreshTokenInvalid');
        }
        const refreshToken = r.device_id ? randomBytes(48).toString('hex') : randomUUID() + '-' + randomUUID();
        await run(
            sql`update refresh_tokens set token=${r.device_id ? digest(refreshToken) : refreshToken},expires_at=${r.device_id ? expiry : sql`now()+interval '30 days'`} where id=${r.id}`
        );
        return { payload: { id: r.uid, username: r.username, role: r.role, deviceId: r.device_id || undefined }, refreshToken };
    });
}
export async function active(user: string, device: string, role: string) {
    return (
        (
            await rows(
                sql`select 1 from device_sessions d join users u on u.id=d.user_id join refresh_tokens t on t.device_id=d.id where d.user_id=${user} and d.id=${device} and u.role=${role} and u.banned=0 and d.revoked_at is null and d.expires_at>now() and t.expires_at>now()`
            )
        ).length > 0
    );
}
export const devices = (uid: string) =>
    rows(
        sql`select d.id,d.name,d.last_active,d.expires_at from device_sessions d join refresh_tokens t on t.device_id=d.id where d.user_id=${uid} and d.revoked_at is null and d.expires_at>now()`
    );
export const revoke = (uid: string, id: string) =>
    transaction(async (run) => {
        await run(sql`delete from refresh_tokens where device_id=${id} and user_id=${uid}`);
        await run(sql`update device_sessions set revoked_at=now() where id=${id} and user_id=${uid}`);
        return { revoked: true };
    });
