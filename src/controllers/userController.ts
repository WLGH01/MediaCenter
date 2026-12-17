import { adapt } from './adapter';
import * as service from '../services/user';
export const getUserPublic = adapt(service.getUserPublic);
