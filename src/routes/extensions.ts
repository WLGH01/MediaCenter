import { Router, type RequestHandler, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { apiLimiter, strictLimiter } from '../middleware/rateLimit';
import { Failure } from '../repositories/db';
import { devices, revoke } from '../services/session';
import { readProgress, progress, history, next, reorder } from '../services/playback';
import { subtitle, tracks } from '../services/subtitles';
import { submit, status, jobInput } from '../jobs';
const router = Router();
const id = (r: Request) => z.uuid().parse(r.params.id);
const uid = (r: Request) => r.user!.id!;
const limit = (r: Request) => z.coerce.number().int().min(1).max(100).default(30).parse(r.query.limit);
const handler =
    (run: (r: Request) => Promise<unknown>, code = 200): RequestHandler =>
    async (req, res) => {
        res.status(code).json(await run(req));
    };
router.get('/version', (_req, res) => res.json({ version: process.env.APP_VERSION || '1.0.0' }));
router.get(
    '/auth/devices',
    apiLimiter,
    requireAuth,
    handler(async (r) => ({ devices: await devices(uid(r)) }))
);
router.delete(
    '/auth/devices/:id',
    apiLimiter,
    requireAuth,
    handler((r) => revoke(uid(r), id(r)))
);
router.get(
    '/media/:id/progress',
    apiLimiter,
    requireAuth,
    handler((r) => readProgress(r.user!, id(r)))
);
const input = z.strictObject({
    positionSec: z.number().nonnegative(),
    durationSec: z.number().positive().optional(),
    completed: z.boolean().optional(),
    sessionId: z.uuid().optional(),
    revision: z.number().int().nonnegative().optional()
});
router.put(
    '/media/:id/progress',
    apiLimiter,
    requireAuth,
    handler((r) => progress(r.user!, id(r), input.parse(r.body)))
);
router.get(
    '/me/history',
    apiLimiter,
    requireAuth,
    handler((r) => history(r.user!, true, limit(r)))
);
router.get(
    '/me/continue',
    apiLimiter,
    requireAuth,
    handler((r) => history(r.user!, false, limit(r)))
);
router.put(
    '/collections/:id/order',
    apiLimiter,
    requireAuth,
    handler((r) => reorder(r.user!, id(r), z.array(z.uuid()).min(1).max(5000).parse(r.body?.mediaIds)))
);
router.get(
    '/collections/:id/next',
    apiLimiter,
    requireAuth,
    handler((r) => next(r.user!, id(r), z.uuid().parse(r.query.mediaId)))
);
router.get(
    '/media/:id/subtitles',
    apiLimiter,
    handler((r) => tracks(r.user!, id(r)))
);
router.get('/stream/:id/subtitles/:trackId', apiLimiter, async (r, res) => {
    const result = await subtitle(
        id(r),
        z.uuid().parse(r.params.trackId),
        z.coerce.number().int().parse(r.query.expires),
        z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .parse(r.query.sig),
        r.query.format === 'vtt'
    );
    res.set('Cache-Control', 'private,no-store').type(result.type).send(result.text);
});
router.post(
    '/admin/jobs',
    strictLimiter,
    requireAuth,
    requireAdmin,
    handler((r) => submit(uid(r), jobInput.parse(r.body)), 202)
);
router.get(
    '/admin/jobs/:id',
    apiLimiter,
    requireAuth,
    requireAdmin,
    handler((r) => status(id(r), uid(r)))
);
router.use(((err, _req, res, next) => {
    if (err instanceof z.ZodError) res.status(400).json({ error: 'error.invalidInput' });
    else if (err instanceof Failure) res.status(err.status).json({ error: err.message });
    else next(err);
}) as import('express').ErrorRequestHandler);
export default router;
