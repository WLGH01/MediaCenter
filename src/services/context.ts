import type { Actor } from '../repositories/db';
export interface Context {
    user?: Actor;
    params: Record<string, string | string[]>;
    body: any;
    query: Record<string, unknown>;
    file?: Express.Multer.File;
}
export function outcome<T>(status: number, body: T) {
    return { status, body };
}
