import { api } from './api-client.js';

export const admin = {
  get: path => api(`/admin/${path}`),
  save: (path, body, method = 'PUT') => api(`/admin/${path}`, { method, body, timeout: 45000 }),
};
