import { api } from './api-client.js';

export const projects = {
  list: workspace => api(`/workspaces/${workspace}/projects`),
  create: (workspace, body) => api(`/workspaces/${workspace}/projects`, { method: 'POST', body }),
  get: id => api(`/projects/${id}`),
  save: (id, body) => api(`/projects/${id}/storyboard`, { method: 'PUT', body }),
  chat: (id, body) => api(`/projects/${id}/chat`, { method: 'POST', body, timeout: 90000 }),
};
