import { creation, projects } from '../../services/project-api.js';
import { auth } from '../../services/auth-api.js';
import { brandLink, skyBackground } from '../../app/appearance.js';
import { initCustomSelects } from '../../shared/select.js';
import './library.css';

const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);
const historyLogin = '/login?next=%2Fhistory';

export function mountProjectHistory(root) {
  document.title = '历史记录 · 小店导演';
  root.innerHTML = `
    <div class="projects-history-page">
      ${skyBackground}
      <header class="projects-history-nav">
        ${brandLink}
        <a href="/" class="floating-pill inline-flex min-h-11 shrink-0 items-center px-4 text-sm text-ink-primary">返回首页</a>
      </header>
      <main class="projects-history-main" aria-labelledby="historyTitle">
        <div class="projects-history-header">
          <h1 id="historyTitle" class="font-serif">历史记录</h1>
          <label class="projects-space" hidden>
            <span>工作空间</span>
            <select class="projects-input" aria-label="工作空间"></select>
          </label>
        </div>
        <details class="projects-new" hidden>
          <summary class="floating-pill cursor-pointer px-4 py-2 text-sm font-medium">新建项目</summary>
          <form class="projects-form">
            <label class="account-field">项目名称 <input name="title" maxlength="120" placeholder="例如：周末新品短片" required disabled></label>
            <button class="voice-orb account-submit w-fit" type="submit" disabled>创建并开始</button>
            <p class="projects-feedback" role="status"></p>
          </form>
        </details>
        <p class="projects-list-status" role="status"></p>
        <a class="account-option projects-login" href="${historyLogin}" hidden>登录查看历史记录</a>
        <ul class="projects-list"></ul>
        <button type="button" class="floating-pill projects-retry px-4 py-2 text-sm" hidden>重试</button>
      </main>
    </div>`;
  const workspacesLabel = root.querySelector('.projects-space');
  const workspace = workspacesLabel.querySelector('select');
  const form = root.querySelector('.projects-form');
  const title = form.elements.title;
  const submit = form.querySelector('button');
  const status = form.querySelector('[role="status"]');
  const list = root.querySelector('.projects-list');
  const listStatus = root.querySelector('.projects-list-status');
  const retry = root.querySelector('.projects-retry');
  const login = root.querySelector('.projects-login');
  const newProject = root.querySelector('.projects-new');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium'});
  let workspaces = [];
  let listRequest = 0;
  let creating = false;
  let attempt;
  const canCreate = () => creators.has(workspaces.find(item => item.id === workspace.value)?.role);

  function updateForm() {
    const allowed = canCreate();
    submit.disabled = title.disabled = creating || !allowed;
    workspace.disabled = creating;
    newProject.hidden = !allowed;
    submit.textContent = creating ? '正在新建…' : '创建并开始';
  }

  async function loadProjects() {
    const request = ++listRequest;
    list.replaceChildren();
    retry.hidden = true;
    if (!workspace.value) {
      listStatus.textContent = '当前没有可查看的项目。';
      return;
    }
    listStatus.textContent = '正在加载项目…';
    try {
      const items = await projects.list(workspace.value);
      if (request !== listRequest) return;
      listStatus.textContent = items.length ? '' : canCreate() ? '这里还没有项目。你可以先新建一个。' : '这个工作空间还没有项目。';
      for (const project of items) {
        const row = document.createElement('li');
        const anchor = document.createElement('a');
        const name = document.createElement('strong');
        const action = document.createElement('span');
        anchor.href = '/workbench?project=' + encodeURIComponent(project.id);
        name.textContent = project.title;
        action.textContent = '继续创作';
        const summary = document.createElement('div');
        summary.className = 'projects-item-summary';
        summary.append(name);
        const date = Date.parse(project.updated_at ?? '');
        if (Number.isFinite(date)) {
          const time = document.createElement('time');
          time.dateTime = project.updated_at;
          time.textContent = dateFormat.format(date);
          summary.append(time);
        }
        anchor.append(summary, action);
        row.append(anchor);
        list.append(row);
      }
    } catch (error) {
      if (request !== listRequest) return;
      if (error.status === 401) {
        location.replace(historyLogin);
        return;
      }
      listStatus.textContent = error.message;
      retry.hidden = false;
    }
  }

  workspace.addEventListener('change', () => {
    updateForm();
    void loadProjects();
  });
  retry.addEventListener('click', () => void (workspace.value ? loadProjects() : loadWorkspaces()));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const name = title.value.trim();
    if (submit.disabled) return;
    if (!name) {
      status.textContent = '请输入项目名称。';
      title.focus();
      return;
    }
    const selectedWorkspace = workspace.value;
    if (attempt?.title !== name || attempt?.workspace !== selectedWorkspace) {
      attempt = {title: name, workspace: selectedWorkspace, key: crypto.randomUUID()};
    }
    creating = true;
    status.textContent = '';
    updateForm();
    try {
      const project = await creation.start(selectedWorkspace, {title: name, request_key: attempt.key});
      location.assign('/workbench?project=' + encodeURIComponent(project.id));
    } catch (error) {
      if (error.status === 401) {
        location.replace(historyLogin);
        return;
      }
      creating = false;
      updateForm();
      status.textContent = error.message;
    }
  });
  async function loadWorkspaces() {
    listStatus.textContent = '正在读取历史记录…';
    retry.hidden = true;
    try {
      workspaces = await auth.workspaces();
      workspace.replaceChildren(...workspaces.map(item => new Option(item.name, item.id)));
      workspace.value = (workspaces.find(item => creators.has(item.role)) || workspaces[0])?.id ?? '';
      workspacesLabel.hidden = workspaces.length < 2;
      updateForm();
      await loadProjects();
    } catch (error) {
      if (error.status === 401) {
        login.hidden = false;
        listStatus.textContent = '';
      } else {
        listStatus.textContent = error.message;
        retry.hidden = false;
      }
    }
  }

  initCustomSelects(root);
  void loadWorkspaces();
}
