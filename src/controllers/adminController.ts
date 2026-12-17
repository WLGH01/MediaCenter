import { adapt } from './adapter';
import * as service from '../services/admin';
export const resetDatabase: import('express').RequestHandler = async (req, res) => {
    req.app.set('maintenance', true);
    try {
        const result = await service.resetDatabase({ params: {}, query: {}, body: {}, user: req.user });
        res.status(result.status).json(result.body);
    } finally {
        req.app.set('maintenance', false);
    }
};
export const deleteUser = adapt(service.deleteUser);
export const toggleBan = adapt(service.toggleBan);
export const listUsers = adapt(service.listUsers);
export const createUser = adapt(service.createUser);
export const updateUserRole = adapt(service.updateUserRole);
export const listMediaByPath = adapt(service.listMediaByPath);
export const batchDeleteMedia = adapt(service.batchDeleteMedia);
export const listApiTokens = adapt(service.listApiTokens);
export const createApiToken = adapt(service.createApiToken);
export const deleteApiToken = adapt(service.deleteApiToken);
