import { auth } from '../../services/auth-api.js';
import { state } from '../../app/state.js';

const views = {
  login: { title: '登录', password: '当前密码', next: ['register', 'verify', 'forgot'] },
  register: { title: '注册并发送验证码', password: '设置密码', next: ['login', 'verify'] },
  verify: { title: '验证邮箱', code: true, password: '注册时设置的密码', next: ['login', 'register'] },
  forgot: { title: '发送重置验证码', next: ['login', 'reset'] },
  reset: { title: '重置密码', code: true, password: '新密码', next: ['forgot', 'login'] },
};

export function initAccount(button, { openCloud, resetCloud }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'w-[min(92vw,26rem)] rounded-3xl border border-white/20 bg-zinc-900 p-6 text-white backdrop:bg-black/60';
  dialog.innerHTML = `
    <header class="flex items-center justify-between gap-3">
      <h2 id="accountTitle" class="text-lg font-semibold"></h2>
      <button type="button" data-close aria-label="关闭">✕</button>
    </header>
    <form class="mt-4 grid gap-3">
      <label data-email>邮箱<input class="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-800 p-2" name="email" type="email" autocomplete="email" required></label>
      <label data-password><span></span><input class="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-800 p-2" name="password" type="password" minlength="12" maxlength="128" required></label>
      <label data-code>验证码<input class="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-800 p-2" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>
      <button class="rounded-xl bg-white p-2 text-zinc-900" type="submit"></button>
    </form>
    <section data-profile hidden class="mt-4">
      <p data-address></p>
      <button type="button" class="mr-3 text-sm underline" data-cloud>云端项目</button>
      <a class="text-sm underline" href="/admin" data-admin hidden>管理后台</a>
      <ul data-workspaces class="my-3 grid gap-1 text-sm"></ul>
      <button class="mr-3 underline" type="button" data-logout>退出登录</button>
      <button class="underline" type="button" data-logout-all>退出所有设备</button>
    </section>
    <div data-nav class="mt-4 flex flex-wrap gap-3 text-sm"></div>
    <p data-status class="mt-3 text-sm text-zinc-300" role="status"></p>`;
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
    submit.textContent = config.title;
    for (const next of config.next) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'underline';
      link.textContent = views[next].title;
      link.addEventListener('click', () => show(next));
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
  });
  find('[data-cloud]').addEventListener('click', () => {
    dialog.close();
    openCloud();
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
