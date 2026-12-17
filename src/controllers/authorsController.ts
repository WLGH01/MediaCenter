import { adapt } from './adapter';
import * as service from '../services/authors';
export const listAuthors = adapt(service.listAuthors);
export const getAuthor = adapt(service.getAuthor);
export const createAuthor = adapt(service.createAuthor);
export const updateAuthor = adapt(service.updateAuthor);
export const deleteAuthor = adapt(service.deleteAuthor);
