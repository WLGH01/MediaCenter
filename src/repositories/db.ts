import { getDatabase } from '../db';
import { sql, type SQL } from 'drizzle-orm';
export { sql };
export type Actor = NonNullable<Express.Request['user']>;
export async function rows(q: SQL, db: Pick<ReturnType<typeof getDatabase>, 'execute'> = getDatabase()) {
    return (await db.execute(q)).rows as Record<string, any>[];
}
export const transaction = <T>(fn: (run: (q: SQL) => ReturnType<typeof rows>) => Promise<T>) => getDatabase().transaction((tx) => fn((q) => rows(q, tx)));
export class Failure extends Error {
    constructor(
        public status: number,
        message: string
    ) {
        super(message);
    }
}
export function requireRow<T>(row: T | undefined): T {
    if (!row) throw new Failure(404, 'error.notFound');
    return row;
}
export const visible = (a: Actor) =>
    sql`m.deleted_at is null and (${a.role}='admin' or m.min_role='guest' or (${a.id}::uuid is not null and (m.min_role='user' or (m.min_role='owner' and m.uploader_id=${a.id}))))`;
