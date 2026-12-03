import { skyBackground } from '../../app/shell.js';
import { state } from '../../app/state.js';
import { auth } from '../../services/auth-api.js';

const views = {
  login: { title: '登录', password: '密码', next: ['register', 'verify', 'forgot'] },
  register: { title: '注册账号', submit: '发送注册验证码', password: '设置密码', next: ['login', 'verify'] },
  verify: { title: '验证邮箱', submit: '确认验证', code: true, password: '注册时设置的密码', next: ['login', 'register'] },
  forgot: { title: '找回密码', submit: '发送重置验证码', next: ['login', 'reset'] },
  reset: { title: '重置密码', submit: '保存新密码', code: true, password: '新密码', next: ['forgot', 'login'] },
};

const adminRoles = ['platform_super_admin', 'platform_operator'];

export function initAccount(root, workbench, { canLeaveCloudProject, openCatalog, syncTools, stopPlayback, refreshCloudStoryboardTools, resetCloud }) {
  const button = workbench.querySelector('#btnAccount');
  const page = document.createElement('div');
  page.className = 'account-page';
  page.hidden = true;
  page.innerHTML = `
    ${skyBackground}
    <header class="account-page-header relative z-10 mx-auto flex max-w-5xl items-center justify-between gap-3">
      <a href="/" class="flex min-h-11 items-center gap-2.5 text-ink-primary">
        <img src="/director-atelier-icon.png" alt="" width="32" height="32" class="rounded-lg">
        <span class="font-serif text-sm tracking-[.18em]">DIRECTOR</span>
        <span class="hidden text-sm text-ink-secondary sm:inline">小店导演</span>
      </a>
      <a href="/" class="floating-pill inline-flex min-h-11 shrink-0 items-center px-4 text-sm text-ink-primary">返回工作台</a>
    </header>
    <main class="account-page-content relative z-10 mx-auto w-full">
      <section data-login-panel class="milk-card rounded-[28px] p-6 sm:p-9" hidden>
        <h1 class="font-serif text-3xl font-normal" tabindex="-1"></h1>
        <form class="mt-6 grid gap-4">
          <label class="account-field">邮箱
            <input name="email" type="email" autocomplete="email" placeholder="name@example.com" required>
          </label>
          <label class="account-field" data-password><span></span>
            <input name="password" type="password" minlength="12" maxlength="128" required>
          </label>
          <label class="account-field" data-code>验证码
            <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>
          </label>
          <button class="voice-orb account-submit mt-1" type="submit"></button>
        </form>
        <nav data-nav class="account-nav mt-6" aria-label="账号操作"></nav>
      </section>
      <section data-profile class="milk-card rounded-[28px] p-6 sm:p-9" hidden>
        <h1 class="font-serif text-3xl font-normal" tabindex="-1">我的账号</h1>
        <dl class="mt-6 space-y-5">
          <div>
            <dt class="text-sm text-ink-secondary">登录邮箱</dt>
            <dd data-address class="mt-1 break-all font-medium text-ink-primary"></dd>
          </div>
          <div>
            <dt class="text-sm text-ink-secondary">工作空间</dt>
            <dd class="mt-1">
              <ul data-workspaces class="grid gap-1 text-sm text-ink-primary"></ul>
            </dd>
          </div>
        </dl>
        <nav class="account-page-actions mt-7" aria-label="工作空间入口">
          <a href="/projects" class="voice-orb account-submit inline-flex items-center justify-center" data-cloud>我的项目</a>
          <button type="button" class="account-option" data-catalog>商家与商品</button>
          <a class="account-option inline-flex items-center justify-center" href="/admin" data-admin hidden>管理后台</a>
        </nav>
        <div class="account-nav mt-6 flex flex-wrap gap-x-5 gap-y-2">
          <button class="account-link min-h-11" type="button" data-logout>退出登录</button>
          <button class="account-link min-h-11" type="button" data-logout-all>退出所有设备</button>
        </div>
      </section>
      <p data-status class="account-status" role="status"></p>
    </main>`;
  root.append(page);

  const find = selector => page.querySelector(selector);
  const form = find('form');
  const submit = find('[type="submit"]');
  const status = find('[data-status]');
  const navigation = find('[data-nav]');
  const loginPanel = find('[data-login-panel]');
  const profile = find('[data-profile]');
  const logoutButtons = [find('[data-logout]'), find('[data-logout-all]')];
  const homeTitle = document.title;
  let route;
  let routeVersion = 0;
  let returnUrl = location.pathname === '/workbench' ? location.pathname + location.search + location.hash : '/';
  const nextPath = new URLSearchParams(location.search).get('next');
  const resumePath = ['/', '/example', '/create', '/projects'].includes(nextPath) || /^\/create\/[a-f0-9-]{36}$/i.test(nextPath ?? '') ? nextPath : null;
  let mode = 'login';
  let workspaceMessage = '';

  function clearSecrets() {
    form.elements.password.value = '';
    form.elements.code.value = '';
  }

  function showForm(view, message = '') {
    mode = view;
    const config = views[view];
    const heading = loginPanel.querySelector('h1');
    heading.textContent = config.title;
    document.title = `DIRECTOR · ${config.title}`;
    loginPanel.hidden = false;
    profile.hidden = true;
    status.textContent = message;
    clearSecrets();

    find('[data-password]').hidden = !config.password;
    find('[data-password] span').textContent = config.password ?? '';
    form.elements.password.disabled = !config.password;
    form.elements.password.autocomplete = view === 'login' ? 'current-password' : 'new-password';
    find('[data-code]').hidden = !config.code;
    form.elements.code.disabled = !config.code;
    submit.textContent = config.submit ?? config.title;

    navigation.replaceChildren();
    for (const next of config.next) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'account-option';
      link.textContent = next === 'login' ? '返回登录' : views[next].title;
      link.addEventListener('click', () => showForm(next));
      navigation.append(link);
    }
    heading.focus({ preventScroll: true });
  }

  function showProfile() {
    document.title = 'DIRECTOR · 我的账号';
    loginPanel.hidden = true;
    profile.hidden = false;
    status.textContent = workspaceMessage;
    find('[data-address]').textContent = state.user.email;
    find('[data-admin]').hidden = !adminRoles.includes(state.user.platform_role);
    find('[data-workspaces]').replaceChildren(...state.workspaces.map(workspace => {
      const item = document.createElement('li');
      item.textContent = workspace.name;
      return item;
    }));
    profile.querySelector('h1').focus({ preventScroll: true });
  }

  function setAccount(user, workspaces = []) {
    state.user = user;
    state.workspaces = workspaces;
    button.textContent = user ? '我的账号' : '登录';
    button.href = user ? '/account' : '/login';
    refreshCloudStoryboardTools();
  }

  async function refreshAccount() {
    workspaceMessage = '';
    let user;
    try {
      user = await auth.me();
    } catch (error) {
      setAccount(null);
      if (error.status !== 401) throw error;
      return;
    }
    setAccount(user);
    try {
      setAccount(user, await auth.workspaces());
    } catch (error) {
      if (error.status === 401) setAccount(null);
      workspaceMessage = error.message;
    }
  }

  const initialSession = refreshAccount().then(() => '', error => error.message);

  function navigate(url, { replace = false, message = '' } = {}) {
    if (route === '/') returnUrl = location.pathname + location.search + location.hash;
    history[replace ? 'replaceState' : 'pushState'](null, '', url);
    renderRoute(message, true);
  }

  async function renderRoute(message = '', fromLink = false) {
    const path = location.pathname.replace(/\/$/, '');
    const next = path === '/login' || path === '/account' ? path : '/';
    if (route === next) return;
    const previous = route;
    route = next;
    const version = ++routeVersion;
    const isWorkbench = route === '/';
    workbench.hidden = !isWorkbench;
    page.hidden = isWorkbench;
    clearSecrets();

    if (isWorkbench) {
      document.title = homeTitle;
      if (fromLink) syncTools();
      if (previous && !state.activeBubble) button.focus({ preventScroll: true });
      return;
    }

    if (previous === '/') stopPlayback();
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    window.scrollTo(0, 0);
    page.dataset.route = route;
    document.title = route === '/account' ? 'DIRECTOR · 我的账号' : 'DIRECTOR · 登录';
    loginPanel.hidden = true;
    profile.hidden = true;
    status.textContent = '正在检查登录状态…';
    const initialMessage = await initialSession;
    if (version !== routeVersion) return;

    if (route === '/account' && !state.user) {
      navigate('/login', { replace: true, message: initialMessage });
    } else if (route === '/login' && state.user) {
      if (resumePath) { location.replace(resumePath); return; }
      navigate('/account', { replace: true });
    } else if (route === '/account') {
      showProfile();
    } else {
      showForm('login', message || initialMessage);
    }
  }

  function followLink(event, destination) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(destination);
  }
  button.addEventListener('click', event => followLink(event, button.getAttribute('href')));
  page.querySelectorAll('header a').forEach(link => {
    link.addEventListener('click', event => { if (returnUrl !== '/') followLink(event, returnUrl); });
  });
  window.addEventListener('popstate', () => renderRoute());

  find('[data-cloud]').addEventListener('click', event => {
    if (!canLeaveCloudProject()) event.preventDefault();
  });
  find('[data-catalog]').addEventListener('click', () => {
    navigate('/workbench');
    openCatalog();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const version = routeVersion;
    const action = mode;
    const data = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    status.textContent = '';
    try {
      await auth[action](data);
      if (action === 'login') {
        await refreshAccount();
        if (!state.user) throw new Error('无法读取登录状态，请重新登录。');
        if (version === routeVersion) {
          if (resumePath) location.replace(resumePath);
          else navigate('/account', { replace: true });
        }
      } else if (version === routeVersion && mode === action) {
        if (action === 'register') showForm('verify', '若该邮箱可注册，验证码将发送至邮箱。');
        else if (action === 'forgot') showForm('reset', '若该邮箱已验证，重置验证码将发送至邮箱。');
        else showForm('login', action === 'verify' ? '邮箱已验证，请登录。' : '密码已重置，请重新登录。');
      }
    } catch (error) {
      if (version === routeVersion && mode === action) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  logoutButtons.forEach((control, index) => {
    control.addEventListener('click', async () => {
      const version = routeVersion;
      const action = index === 0 ? 'logout' : 'logoutAll';
      logoutButtons.forEach(button => { button.disabled = true; });
      try {
        await auth[action]();
        setAccount(null);
        resetCloud();
        if (version === routeVersion) navigate('/login', { replace: true, message: '已退出登录。' });
      } catch (error) {
        if (version === routeVersion) status.textContent = error.message;
      } finally {
        logoutButtons.forEach(button => { button.disabled = false; });
      }
    });
  });

  renderRoute();
}
