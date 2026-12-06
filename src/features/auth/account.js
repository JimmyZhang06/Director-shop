import './account.css';
import { session } from '../../app/session.js';
import { brandLink, skyBackground } from '../../app/appearance.js';
import { state } from '../../app/state.js';
import { auth, temporaryAuthFailure } from '../../services/auth-api.js';
import { currentRoute, loginReturn, updateRoute, watchRoute } from '../../app/router.js';

const views = {
  login: { title: '登录', password: '密码', next: ['register', 'verify', 'forgot'] },
  register: { title: '注册账号', submit: '发送注册验证码', password: '设置密码', next: ['login', 'verify'] },
  verify: { title: '验证邮箱', submit: '确认验证', code: true, password: '注册时设置的密码', next: ['login', 'register'] },
  forgot: { title: '找回密码', submit: '发送重置验证码', next: ['login', 'reset'] },
  reset: { title: '重置密码', submit: '保存新密码', code: true, password: '新密码', next: ['forgot', 'login'] },
};

const adminRoles = ['platform_super_admin', 'platform_operator'];
const capabilities = {
  'llm.chat': '导演对话', 'video.generate': '视频生成', 'image.generate': '图片生成',
  'speech.stt': '语音识别', 'speech.tts': '语音合成', 'vision.analyze': '参考片分析',
};

export function initAccount(root, workbench, { syncTools, refreshCloudStoryboardTools, resetCloud }) {
  const desktopAccount = workbench.querySelector('#btnAccount');
  const mobileAccount = workbench.querySelector('#btnMobileAccount');
  const mobileMenu = workbench.querySelector('#btnMobileTools');
  const desktopAdmin = workbench.querySelector('#btnAdmin');
  const page = document.createElement('div');
  page.className = 'account-page';
  page.hidden = true;
  page.innerHTML = `
    ${skyBackground}
    <header class="account-page-header relative z-10 mx-auto flex max-w-5xl items-center justify-between gap-3">
      ${brandLink}
      <a href="/" class="floating-pill inline-flex min-h-11 shrink-0 items-center px-4 text-sm text-ink-primary">返回工作台</a>
    </header>
    <main class="account-page-content relative z-10 mx-auto w-full">
      <section data-login-panel class="milk-card rounded-[28px] p-6 sm:p-9" hidden>
        <h1 class="font-serif text-3xl font-normal" tabindex="-1"></h1>
        <p data-login-context class="mt-2 text-ink-secondary" hidden>登录后继续查看历史记录。</p>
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
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h1 class="font-serif text-3xl font-normal" tabindex="-1">我的账号</h1>
          <a href="/admin" class="floating-pill inline-flex min-h-11 shrink-0 items-center px-3 text-sm text-ink-primary lg:hidden" data-account-admin hidden>管理后台</a>
        </div>
        <dl class="mt-6 space-y-5">
          <div>
            <dt class="text-sm text-ink-secondary">显示名称</dt>
            <dd class="mt-1">
              <form data-name-form class="flex flex-wrap items-center gap-2">
                <input class="tool-input min-w-0 flex-1" name="display_name" aria-label="显示名称" maxlength="80" required>
                <button class="account-option" type="submit">保存名称</button>
              </form>
            </dd>
          </div>
          <div>
            <dt class="text-sm text-ink-secondary">账号 ID</dt>
            <dd data-id class="mt-1 break-all font-mono text-sm text-ink-primary"></dd>
          </div>
          <div>
            <dt class="text-sm text-ink-secondary">登录邮箱</dt>
            <dd data-address class="mt-1 break-all font-medium text-ink-primary"></dd>
          </div>
        </dl>
        <section class="account-usage mt-7 border-t border-ink-primary/10 pt-5" aria-labelledby="account-usage-title">
          <h2 id="account-usage-title" class="font-serif text-xl">今日使用额度</h2>
          <label class="account-field mt-3" data-usage-workspace>
            工作空间 <select class="tool-input" aria-label="额度工作空间"></select>
          </label>
          <p class="mt-2 text-sm text-ink-secondary" data-usage-message role="status"></p>
          <dl class="mt-2 divide-y divide-ink-primary/10" data-usage></dl>
        </section>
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
  const mobileAdmin = find('[data-account-admin]');
  const nameForm = find('[data-name-form]');
  const usageSpace = find('[data-usage-workspace] select');
  const usageMessage = find('[data-usage-message]');
  const usageList = find('[data-usage]');
  const logoutButtons = [find('[data-logout]'), find('[data-logout-all]')];
  const homeTitle = document.title;
  let route;
  let routeVersion = 0;
  let returnUrl;
  let resumePath;
  let routeMessage = '';
  let mode = 'login';
  let workspaceMessage = '';
  let usageRequest = 0;

  function clearSecrets() {
    form.elements.password.value = '';
    form.elements.code.value = '';
  }

  function showForm(view, message = '') {
    mode = view;
    const config = views[view];
    const heading = loginPanel.querySelector('h1');
    heading.textContent = config.title;
    find('[data-login-context]').hidden = view !== 'login' || resumePath !== '/history';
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

  async function loadUsage() {
    const request = ++usageRequest;
    usageList.replaceChildren();
    if (!usageSpace.value) {
      usageMessage.textContent = workspaceMessage || '当前账号没有可用的工作空间。';
      return;
    }
    usageMessage.textContent = '正在读取使用额度…';
    try {
      const {items, resets_at: resetsAt} = await auth.usage(usageSpace.value);
      if (request !== usageRequest || route !== '/account') return;
      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm';
        const label = document.createElement('dt');
        label.textContent = capabilities[item.capability] || item.capability;
        const value = document.createElement('dd');
        value.className = 'text-ink-secondary';
        value.textContent = item.limit
          ? `已用 ${item.used} / ${item.limit} 次 · 剩余 ${item.remaining} 次`
          : item.used ? `已用 ${item.used} 次 · 当前未开通` : '未开通';
        row.append(label, value);
        usageList.append(row);
      }
      const reset = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short'}).format(new Date(resetsAt));
      usageMessage.textContent = `下次重置 ${reset}`;
    } catch (error) {
      if (request === usageRequest && route === '/account') usageMessage.textContent = error.message;
    }
  }

  function showProfile() {
    document.title = 'DIRECTOR · 我的账号';
    loginPanel.hidden = true;
    profile.hidden = false;
    status.textContent = '';
    nameForm.elements.display_name.value = session.user.display_name ?? '';
    nameForm.elements.display_name.placeholder = '设置显示名称';
    find('[data-id]').textContent = session.user.id;
    find('[data-address]').textContent = session.user.email;
    const chosen = usageSpace.value || state.creationFlow?.project?.workspace_id || state.cloudProject?.workspace_id;
    usageSpace.replaceChildren(...session.workspaces.map(workspace => new Option(workspace.name, workspace.id)));
    if (session.workspaces.some(workspace => workspace.id === chosen)) usageSpace.value = chosen;
    find('[data-usage-workspace]').hidden = session.workspaces.length === 0;
    void loadUsage();
    profile.querySelector('h1').focus({ preventScroll: true });
  }

  function setAccount(user, workspaces = []) {
    const identityChanged = session.user?.id !== user?.id;
    session.user = user;
    session.workspaces = workspaces;
    const label = user ? '我的账号' : '登录';
    desktopAccount.textContent = label;
    mobileAccount.querySelector('[data-account-label]').textContent = label;
    desktopAccount.href = mobileAccount.href = user ? '/account' : '/login';
    updateAdminLinks(currentRoute());
    refreshCloudStoryboardTools();
    if (identityChanged) {
      workbench.querySelector('[data-memory-catalog]')?.remove();
      if (state.activeBubble === 'memory') syncTools();
    }
  }

  function updateAdminLinks(address) {
    const admin = adminRoles.includes(session.user?.platform_role);
    desktopAdmin.hidden = address.path !== '/' || !admin;
    mobileAdmin.hidden = !admin;
  }

  async function refreshAccount() {
    workspaceMessage = '';
    let user;
    try {
      user = await auth.me();
    } catch (error) {
      if (error.status !== 401) throw error;
      setAccount(null);
      return;
    }
    setAccount(user);
    try {
      setAccount(user, await auth.workspaces());
    } catch (error) {
      if (error.status === 401) setAccount(null);
      else workspaceMessage = error.message;
    }
  }

  const initialSession = refreshAccount().then(() => '', error => error.message);

  function navigate(url, { replace = false, message = '' } = {}) {
    if (route === '/') returnUrl = currentRoute().href;
    routeMessage = message;
    updateRoute(url, {replace});
    routeMessage = '';
  }

  async function renderRoute(address) {
    const message = routeMessage;
    updateAdminLinks(address);
    const next = address.page === 'account' ? address.path : '/';
    const resume = next === '/login' ? loginReturn(address.params.get('next')) : null;
    if (route === next && resumePath === resume) return;
    const previous = route;
    route = next;
    resumePath = resume;
    const version = ++routeVersion;
    const isWorkbench = route === '/';
    workbench.hidden = !isWorkbench;
    page.hidden = isWorkbench;
    clearSecrets();

    if (isWorkbench) {
      document.title = homeTitle;
      if (previous && !state.activeBubble) {
        const control = desktopAccount.getClientRects().length ? desktopAccount : mobileMenu;
        control.focus({ preventScroll: true });
      }
      return;
    }

    window.scrollTo(0, 0);
    page.dataset.route = route;
    document.title = route === '/account' ? 'DIRECTOR · 我的账号' : 'DIRECTOR · 登录';
    loginPanel.hidden = true;
    profile.hidden = true;
    status.textContent = '正在检查登录状态…';
    const initialMessage = await initialSession;
    if (version !== routeVersion) return;

    if (route === '/account' && !session.user) {
      navigate('/login', { replace: true, message: initialMessage });
    } else if (route === '/login' && session.user) {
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
  for (const link of [desktopAccount, mobileAccount]) {
    link.addEventListener('click', event => followLink(event, link.getAttribute('href')));
  }
  page.querySelectorAll('header a').forEach(link => {
    link.addEventListener('click', event => { if (returnUrl) followLink(event, returnUrl); });
  });
  watchRoute(renderRoute);

  usageSpace.addEventListener('change', loadUsage);
  nameForm.addEventListener('submit', async event => {
    event.preventDefault();
    const control = nameForm.querySelector('button');
    const input = nameForm.elements.display_name;
    if (control.disabled) return;
    const version = routeVersion;
    const id = session.user?.id;
    control.disabled = input.disabled = true;
    status.textContent = '';
    try {
      const updated = await auth.updateProfile({display_name: input.value.trim()});
      if (session.user?.id === id) session.user = updated;
      if (version === routeVersion) {
        input.value = updated.display_name;
        status.textContent = '名称已保存。';
      }
    } catch (error) {
      if (version === routeVersion) status.textContent = error.message;
    } finally {
      control.disabled = input.disabled = false;
    }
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
      if (action === 'login') {
        let authenticatedEmail;
        try {
          authenticatedEmail = (await auth.login(data)).email;
        } catch (error) {
          if (!temporaryAuthFailure(error)) throw error;
        }
        if (version === routeVersion) status.textContent = '正在确认登录状态…';
        await refreshAccount();
        const expectedEmail = authenticatedEmail ?? data.email.trim().toLowerCase();
        if (session.user?.email?.toLowerCase() !== expectedEmail.toLowerCase()) {
          throw new Error(authenticatedEmail ? '无法读取登录状态，请重新登录。' : '暂时无法确认本次登录，请稍后重试。');
        }
        if (version === routeVersion) {
          if (resumePath) location.replace(resumePath);
          else navigate('/account', { replace: true });
        }
        return;
      }
      await auth[action](data);
      if (version === routeVersion && mode === action) {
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

  renderRoute(currentRoute());
}
