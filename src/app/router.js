const stages = new Set(['chat', 'editor', 'production']);
const tools = new Set(['memory', 'reference', 'library', 'performance', 'comments', 'sky']);
const legacyCreation = /^\/create(?:\/([a-f0-9-]{36}))?$/i;
const projectId = /^[a-f0-9-]{36}$/i;
const adminPaths = {
  '#admin-providers': '/admin/providers', '#admin-models': '/admin/models', '#admin-routing': '/admin/routes',
  '#admin-quotas': '/admin/quotas', '#admin-email': '/admin/email', '#admin-video': '/admin/video-usage',
  '#admin-audit': '/admin/audit',
};
const listeners = new Set();
export const shiguangArchivePath = '/history/examples/shiguang';

export function parseRoute(url) {
  let path = url.pathname.replace(/\/$/, '') || '/';
  let hash = url.hash;
  const params = new URLSearchParams(url.search);
  const legacy = legacyCreation.exec(path);
  if (path === '/projects' || (path === '/' && hash === '#history')) {
    path = '/history';
    hash = '';
  } else if (path === '/tools/memory') {
    path = '/';
    hash = '#/tools/memory';
  } else if (legacy) {
    path = '/workbench';
    if (legacy[1]) params.set('project', legacy[1]);
    params.set('mode', 'cloud');
  } else if (path === '/admin' && Object.hasOwn(adminPaths, hash)) {
    path = adminPaths[hash];
    hash = '';
  }
  if (hash === '#/tools/profile') hash = '#/tools/memory';
  const tool = hash.startsWith('#/tools/') ? hash.slice(8) : null;
  const stage = params.get('stage');
  const page = path === '/login' || path === '/account' ? 'account' :
    path === '/history' ? 'history' : /^\/admin(?:\/|$)/.test(path) ? 'admin' : 'workbench';
  return {
    path, page, params, hash, tool: tools.has(tool) ? tool : null,
    archive: path === shiguangArchivePath,
    stage: stages.has(stage) ? stage : 'chat',
    project: path === '/workbench' ? params.get('project') : null,
    draft: path === '/workbench' && stage === 'editor' && projectId.test(params.get('draft') ?? '') ? params.get('draft') : null,
    cloud: path === '/workbench' && params.get('mode') === 'cloud',
    brief: params.get('panel') === 'brief',
    board: params.get('board'),
    shot: params.get('shot'),
    href: path + (params.size ? '?' + params : '') + hash,
  };
}

export function currentRoute() {
  return parseRoute(new URL(location.href));
}

export function workbenchUrl({project, stage, cloud = false, brief = false, tool, board, shot, draft} = {}) {
  const params = new URLSearchParams();
  if (project) params.set('project', project);
  if (stage && stage !== 'chat') params.set('stage', stage);
  if (project && stage === 'editor' && draft) params.set('draft', draft);
  if (cloud) params.set('mode', 'cloud');
  if (brief) params.set('panel', 'brief');
  if (project && board && shot) {
    params.set('board', board);
    params.set('shot', shot);
  }
  return '/workbench' + (params.size ? '?' + params : '') + (tool ? '#/tools/' + tool : '');
}

export function lastProjectStage(project) {
  try {
    const stage = sessionStorage.getItem('director-stage-' + project);
    if (stages.has(stage)) return stage;
  } catch { /* The history entry can still open the project. */ }
  return 'chat';
}

export function rememberProjectStage(project, stage) {
  if (!project || !stages.has(stage)) return;
  try { sessionStorage.setItem('director-stage-' + project, stage); } catch { /* The project remains accessible. */ }
}

export function loginReturn(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  const url = new URL(next, location.origin);
  if (url.origin !== location.origin) return null;
  const route = parseRoute(url);
  if (route.path === '/workbench') {
    if (route.project !== null && !projectId.test(route.project)) return null;
    return workbenchUrl(route);
  }
  if (route.archive) return route.path + (route.stage === 'chat' ? '' : '?stage=' + route.stage);
  if (['/', '/example', '/history', '/admin/email'].includes(route.path)) {
    return route.path + (route.tool ? '#/tools/' + route.tool : '');
  }
  return null;
}

export function loginUrl(next = currentRoute().href) {
  return '/login?next=' + encodeURIComponent(loginReturn(next) ?? '/');
}

export function updateRoute(href, {replace = false, notify = true} = {}) {
  if (href !== location.pathname + location.search + location.hash) {
    history[replace ? 'replaceState' : 'pushState'](null, '', href);
  }
  if (notify) syncRoute();
}

export function goToStage(stage, project) {
  const route = currentRoute();
  if (!route.archive && project && route.project !== project) {
    updateRoute(workbenchUrl({project, stage}));
    return;
  }
  if (stage === 'chat') route.params.delete('stage');
  else route.params.set('stage', stage);
  if (stage !== 'editor') route.params.delete('draft');
  updateRoute(route.path + (route.params.size ? '?' + route.params : ''));
}

export function goToTool(tool) {
  const {path, params} = currentRoute();
  updateRoute(path + (params.size ? '?' + params : '') + (tool ? '#/tools/' + tool : ''));
}

export function watchRoute(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let previousHref;
function syncRoute() {
  const route = currentRoute();
  updateRoute(route.href, {replace: true, notify: false});
  if (route.href === previousHref) return;
  previousHref = route.href;
  listeners.forEach(listener => listener(route));
}

export function startRouter() {
  window.addEventListener('popstate', syncRoute);
  window.addEventListener('hashchange', syncRoute);
  syncRoute();
  return currentRoute();
}
