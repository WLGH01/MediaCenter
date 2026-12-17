import { adapt } from './adapter';
import * as service from '../services/tags';
export const listTags = adapt(service.listTags);
export const createTag = adapt(service.createTag);
export const deleteTag = adapt(service.deleteTag);
export const updateTag = adapt(service.updateTag);
