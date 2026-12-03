import { api } from './api-client.js';

export const projects = {
  list: (workspace, {history = false} = {}) => api(`/workspaces/${workspace}/projects${history ? '?history=true' : ''}`),
  removeFromHistory: id => api(`/projects/${id}/history`, { method: 'DELETE' }),
  restoreToHistory: id => api(`/projects/${id}/history`, { method: 'PUT' }),
  create: (workspace, body) => api(`/workspaces/${workspace}/projects`, { method: 'POST', body }),
  get: id => api(`/projects/${id}`),
  save: (id, body) => api(`/projects/${id}/storyboard`, { method: 'PUT', body }),
  chat: (id, body) => api(`/projects/${id}/chat`, { method: 'POST', body, timeout: 90000 }),
};

export const creation = {
  start: (workspace, body) => api(`/workspaces/${workspace}/creation`, { method: 'POST', body }),
  get: id => api(`/projects/${id}/creation`),
  details: (id, body) => api(`/projects/${id}/creation/details`, { method: 'PUT', body }),
  generate: (id, body) => api(`/projects/${id}/creation/generate`, { method: 'POST', body, timeout: 90000 }),
  revise: (id, artifact, body) => api(`/projects/${id}/creation/artifacts/${artifact}`, { method: 'PUT', body }),
  confirm: (id, artifact, body) => api(`/projects/${id}/creation/artifacts/${artifact}/confirm`, { method: 'POST', body }),
  products: workspace => api(`/workspaces/${workspace}/products`),
};
