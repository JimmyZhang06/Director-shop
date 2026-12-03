import { auth } from '../../services/auth-api.js';
import { creation, projects } from '../../services/project-api.js';
import { initCustomSelects } from '../../shared/select.js';
import { brandLink, skyBackground } from '../../app/appearance.js';
import './library.css';

const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);

export function mountProjectLibrary(root) {
  document.title = '我的项目 · 小店导演';
  root.innerHTML = `
    <div class="projects-page">
      ${skyBackground}
      <header class="projects-wrap projects-header">
        ${brandLink}
        <a class="floating-pill inline-flex min-h-11 items-center px-4 text-sm text-ink-primary" href="/account">我的账号</a>
      </header>
      <main class="projects-wrap">
        <header class="projects-heading">
          <h1 class="font-serif">我的项目</h1>
          <p>新建一个短片项目，或打开已有项目继续创作。</p>
          <label class="projects-space" hidden>
            <span>工作空间</span>
            <select class="projects-input" aria-label="工作空间"></select>
          </label>
        </header>
        <div class="projects-layout">
          <section class="projects-card projects-new milk-card" aria-labelledby="projects-create-title">
            <div class="projects-new-body">
              <h2 id="projects-create-title" class="font-serif">开始一个新项目</h2>
              <p>起个名字，进入创作页后再告诉导演你想拍什么。</p>
              <form class="projects-form">
                <label class="account-field">项目名称 <input name="title" maxlength="120" placeholder="例如：周末新品短片" required disabled></label>
                <button class="voice-orb account-submit w-fit" type="submit" disabled>新建项目</button>
                <p class="projects-feedback" role="status"></p>
              </form>
            </div>
          </section>
          <section class="projects-card projects-list-card milk-card" aria-labelledby="projects-list-title">
            <h2 id="projects-list-title" class="font-serif">继续创作</h2>
            <p class="projects-list-status" role="status"></p>
            <ul class="projects-list"></ul>
            <button type="button" class="floating-pill projects-retry px-4 py-2 text-sm" hidden>重试</button>
          </section>
        </div>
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
  let workspaces = [];
  let listRequest = 0;
  let creating = false;
  let attempt;
  initCustomSelects(root);
  const canCreate = () => creators.has(workspaces.find(item => item.id === workspace.value)?.role);

  function updateForm() {
    const allowed = canCreate();
    submit.disabled = title.disabled = creating || !allowed;
    workspace.disabled = creating;
    submit.textContent = creating ? '正在新建…' : '新建项目';
    if (!creating) status.textContent = allowed ? '' : workspace.value ? '当前账号在此空间没有新建权限。' : '当前账号没有可用的工作空间。';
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
        action.textContent = '打开项目';
        anchor.append(name, action);
        row.append(anchor);
        list.append(row);
      }
    } catch (error) {
      if (request !== listRequest) return;
      if (error.status === 401) {
        location.replace('/login?next=%2Fprojects');
        return;
      }
      listStatus.textContent = error.message;
      retry.hidden = false;
    }
  }

  async function loadWorkspaceList() {
    listStatus.textContent = '正在加载项目…';
    retry.hidden = true;
    try {
      await auth.me();
      workspaces = await auth.workspaces();
      workspace.replaceChildren(...workspaces.map(item => new Option(item.name, item.id)));
      workspace.value = (workspaces.find(item => creators.has(item.role)) || workspaces[0])?.id ?? '';
      workspacesLabel.hidden = workspaces.length < 2;
      updateForm();
      await loadProjects();
    } catch (error) {
      if (error.status === 401) {
        location.replace('/login?next=%2Fprojects');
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
  retry.addEventListener('click', () => void (workspace.value ? loadProjects() : loadWorkspaceList()));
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
        location.replace('/login?next=%2Fprojects');
        return;
      }
      creating = false;
      updateForm();
      status.textContent = error.message;
    }
  });
  void loadWorkspaceList();
}
