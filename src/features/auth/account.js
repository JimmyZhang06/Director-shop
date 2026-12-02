import { auth } from '../../services/auth-api.js';
import { state } from '../../app/state.js';

const views = {
  login: { title: '登录', password: '密码', next: ['register', 'verify', 'forgot'] },
  register: { title: '注册账号', submit: '发送注册验证码', password: '设置密码', next: ['login', 'verify'] },
  verify: { title: '验证邮箱', submit: '确认验证', code: true, password: '注册时设置的密码', next: ['login', 'register'] },
  forgot: { title: '找回密码', submit: '发送重置验证码', next: ['login', 'reset'] },
  reset: { title: '重置密码', submit: '保存新密码', code: true, password: '新密码', next: ['forgot', 'login'] },
};

export function initAccount(button, { openCloud, resetCloud, openCatalog }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog milk-card text-ink-primary';
  dialog.innerHTML = `
    <header class="relative pr-10">
      <button type="button" class="floating-pill account-close" data-close aria-label="关闭">×</button>
      <div class="mb-4 flex items-center gap-2.5">
        <img src="/director-atelier-icon.png" alt="" width="30" height="30" class="rounded-lg">
        <span class="font-serif text-xs tracking-[.24em] text-ink-secondary">DIRECTOR</span>
      </div>
      <h2 id="accountTitle" class="font-serif text-2xl font-normal"></h2>
    </header>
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
    <section data-profile hidden class="mt-5">
      <p data-address class="break-all text-sm text-ink-secondary"></p>
      <ul data-workspaces class="my-3 grid gap-1 text-sm"></ul>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="voice-orb account-submit" data-cloud>云端项目</button>
        <button type="button" class="account-option" data-catalog>商家与商品</button>
        <a class="account-link" href="/admin" data-admin hidden>管理后台</a>
      </div>
      <div class="account-nav mt-5 flex flex-wrap gap-x-4 gap-y-2">
        <button class="account-link" type="button" data-logout>退出登录</button>
        <button class="account-link" type="button" data-logout-all>退出所有设备</button>
      </div>
    </section>
    <p data-status class="account-status" role="status"></p>
    <div data-nav class="account-nav mt-5"></div>`;
  dialog.setAttribute('aria-labelledby', 'accountTitle');
  document.body.append(dialog);

  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const submit = find('[type="submit"]');
  const status = find('[data-status]');
  const navigation = find('[data-nav]');
  let mode = 'login';

  function show(view, message = '') {
    mode = view;
    const config = views[view];
    find('h2').textContent = config?.title ?? '账号与工作空间';
    form.hidden = !config;
    form.classList.toggle('grid', Boolean(config));
    find('[data-profile]').hidden = Boolean(config);
    status.textContent = message;
    form.elements.password.value = '';
    form.elements.code.value = '';
    navigation.replaceChildren();
    navigation.hidden = !config;
    if (!config) {
      find('[data-address]').textContent = state.user.email;
      find('[data-admin]').hidden = !['platform_super_admin', 'platform_operator'].includes(state.user.platform_role);
      find('[data-workspaces]').replaceChildren(...state.workspaces.map(workspace => {
        const item = document.createElement('li');
        item.textContent = workspace.name;
        return item;
      }));
      return;
    }
    find('[data-password]').hidden = !config.password;
    find('[data-password] span').textContent = config.password ?? '';
    form.elements.password.disabled = !config.password;
    form.elements.password.autocomplete = view === 'login' ? 'current-password' : 'new-password';
    find('[data-code]').hidden = !config.code;
    form.elements.code.disabled = !config.code;
    submit.textContent = config.submit ?? config.title;
    for (const next of config.next) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'account-option';
      link.textContent = next === 'login' ? '返回登录' : views[next].title;
      link.addEventListener('click', () => {
        show(next);
        form.elements.email.focus();
      });
      navigation.append(link);
    }
  }

  function setAccount(user, workspaces = []) {
    state.user = user;
    state.workspaces = workspaces;
    button.textContent = user ? '我的账号' : '登录';
  }

  async function refreshAccount() {
    const user = await auth.me();
    setAccount(user);
    try {
      setAccount(user, await auth.workspaces());
      return '';
    } catch (error) {
      return error.message;
    }
  }

  const initial = refreshAccount().catch(() => '');
  button.addEventListener('click', async () => {
    const message = await initial;
    if (dialog.open) return;
    show(state.user ? 'profile' : 'login', message);
    dialog.showModal();
    if (!state.user) form.elements.email.focus();
  });
  find('[data-cloud]').addEventListener('click', () => {
    dialog.close();
    openCloud();
  });
  find('[data-catalog]').addEventListener('click', () => {
    dialog.close();
    openCatalog();
  });
  find('[data-close]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const action = mode;
    const data = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    status.textContent = '';
    try {
      await auth[action](data);
      if (action === 'login') {
        const message = await refreshAccount();
        show('profile', message);
      } else if (action === 'register') {
        show('verify', '若该邮箱可注册，验证码将发送至邮箱。');
      } else if (action === 'forgot') {
        show('reset', '若该邮箱已验证，重置验证码将发送至邮箱。');
      } else {
        show('login', action === 'verify' ? '邮箱已验证，请登录。' : '密码已重置，请重新登录。');
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  for (const [selector, action] of [['[data-logout]', 'logout'], ['[data-logout-all]', 'logoutAll']]) {
    const control = find(selector);
    control.addEventListener('click', async () => {
      control.disabled = true;
      try {
        await auth[action]();
        setAccount(null);
        resetCloud();
        show('login', '已退出登录。');
      } catch (error) {
        status.textContent = error.message;
      } finally {
        control.disabled = false;
      }
    });
  }
}
