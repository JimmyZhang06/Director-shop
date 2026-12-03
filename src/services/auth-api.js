import { api } from './api-client.js';

const post = (action, body) => api(`/auth/${action}`, { method: 'POST', body });

export const auth = {
  me: () => api('/auth/me'),
  updateProfile: body => api('/auth/me', { method: 'PUT', body }),
  workspaces: () => api('/workspaces'),
  usage: workspace => api(`/workspaces/${workspace}/usage`),
  register: body => post('register', body),
  verify: body => post('verify', body),
  login: body => post('login', body),
  forgot: body => post('forgot-password', body),
  reset: body => post('reset-password', body),
  logout: () => post('logout'),
  logoutAll: () => post('logout-all'),
};
