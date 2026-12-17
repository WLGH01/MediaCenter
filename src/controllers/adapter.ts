import type { RequestHandler } from 'express';
import type { Context } from '../services/context';
export function adapt(run: (input: Context) => Promise<{ status: number; body: unknown }>): RequestHandler {
    return async (req, res) => {
        const result = await run({ user: req.user, params: req.params, body: req.body, query: req.query, file: req.file });
        res.status(result.status).json(result.body);
    };
}
