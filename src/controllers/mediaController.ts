import { adapt } from './adapter';
import * as service from '../services/media';
export const listMedia = adapt(service.listMedia);
export const getMedia = adapt(service.getMedia);
export const refreshStreamToken: import('express').RequestHandler = async (req, res) => {
    const r = await service.refreshStreamToken({ user: req.user, params: req.params, query: req.query, body: req.body });
    if (r.status === 200) res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private').set('Pragma', 'no-cache');
    res.status(r.status).json(r.body);
};
export const uploadMedia = adapt(service.uploadMedia);
export const createMedia = adapt(service.createMedia);
export const updateMedia = adapt(service.updateMedia);
export const deleteMedia = adapt(service.deleteMedia);
export const restoreMedia = adapt(service.restoreMedia);
export const getStats = adapt(service.getStats);
