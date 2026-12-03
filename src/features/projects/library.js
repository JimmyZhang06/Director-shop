import { creation, projects } from '../../services/project-api.js';
import './library.css';

const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);

export function mountProjectHistory(root) {
  root.innerHTML = `
    <header class="projects-history-header">
      <h2 id="historyTitle" class="font-serif">历史记录</h2>
      <label class="projects-space" hidden>
        <span>工作空间</span>
        <select class="projects-input" aria-label="工作空间"></select>
      </label>
    </header>
    <details class="projects-new" hidden>
      <summary class="cursor-pointer font-medium">新建项目</summary>
      <form class="projects-form">
        <label class="account-field">项目名称 <input name="title" maxlength="120" placeholder="例如：周末新品短片" required disabled></label>
        <button class="voice-orb account-submit w-fit" type="submit" disabled>创建并开始</button>
        <p class="projects-feedback" role="status"></p>
      </form>
    </details>
    <div>
      <p class="projects-list-status" role="status">正在检查登录状态…</p>
      <a class="account-option projects-login" href="/login?next=%2F%23history" hidden>登录查看历史记录</a>
      <ul class="projects-list"></ul>
      <button type="button" class="floating-pill projects-retry px-4 py-2 text-sm" hidden>重试</button>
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
        location.replace('/login?next=%2F%23history');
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
  retry.addEventListener('click', () => workspace.value ? void loadProjects() : location.reload());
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
        location.replace('/login?next=%2F%23history');
        return;
      }
      creating = false;
      updateForm();
      status.textContent = error.message;
    }
  });
  return (user, spaces, message = '') => {
    listRequest++;
    list.replaceChildren();
    workspaces = spaces;
    workspace.replaceChildren(...spaces.map(item => new Option(item.name, item.id)));
    workspace.value = (spaces.find(item => creators.has(item.role)) || spaces[0])?.id ?? '';
    workspacesLabel.hidden = spaces.length < 2;
    login.hidden = Boolean(user || message);
    retry.hidden = !message;
    updateForm();
    if (!user || message) {
      listStatus.textContent = message || '';
      return;
    }
    void loadProjects();
  };
}
