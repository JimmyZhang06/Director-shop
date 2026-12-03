import { api } from './api-client.js';

const post = (action, body) => api(`/auth/${action}`, { method: 'POST', body });

export function temporaryAuthFailure(error) {
  return error.status === 0 || error.status >= 500;
}

async function readSession(path) {
  for (const delay of [750, 2200, 4200]) {
    try {
      return await api(path, {timeout: 5000});
    } catch (error) {
      if (!temporaryAuthFailure(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return api(path, {timeout: 5000});
}

export const auth = {
  me: () => readSession('/auth/me'),
  updateProfile: body => api('/auth/me', { method: 'PUT', body }),
  workspaces: () => readSession('/workspaces'),
  usage: workspace => api(`/workspaces/${workspace}/usage`),
  register: body => post('register', body),
  verify: body => post('verify', body),
  login: body => post('login', body),
  forgot: body => post('forgot-password', body),
  reset: body => post('reset-password', body),
  logout: () => post('logout'),
  logoutAll: () => post('logout-all'),
};
