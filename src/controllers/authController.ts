import { adapt } from './adapter';
import * as service from '../services/auth';
export const register = adapt(service.register);
export const login = adapt(service.login);
export const refreshToken = adapt(service.refreshToken);
export const logout = adapt(service.logout);
export const getProfile = adapt(service.getProfile);
export const changePassword = adapt(service.changePassword);
