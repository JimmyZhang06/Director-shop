import { creation, projects } from '../../services/project-api.js';
import { auth } from '../../services/auth-api.js';
import { brandLink, skyBackground } from '../../app/appearance.js';
import { initCustomSelects } from '../../shared/select.js';
import { lastProjectStage, loginUrl, shiguangArchivePath, workbenchUrl } from '../../app/router.js';
import { progressLabel } from '../creation/history.js';
import './library.css';
import '../auth/account.css';

const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);
const historyLogin = () => loginUrl('/history');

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
        <section class="projects-examples" aria-labelledby="projects-examples-label">
          <h2 id="projects-examples-label">创作示例</h2>
          <a class="projects-example-card" href="${shiguangArchivePath}">
            <img src="/cases/shiguang/poster.jpg" alt="" width="56" height="70">
            <div><strong>《今天，在这儿喝》</strong><span>拾光咖啡小店 · 成片、分镜提示词、导演对话</span></div>
            <span aria-hidden="true" class="projects-example-action">查看示例 →</span>
          </a>
        </section>
        <details class="projects-new" hidden>
          <summary class="floating-pill cursor-pointer px-4 py-2 text-sm font-medium">新建项目</summary>
          <form class="projects-form">
            <label class="account-field">项目名称 <input name="title" maxlength="120" placeholder="例如：周末新品短片" required disabled></label>
            <button class="voice-orb account-submit w-fit" type="submit" disabled>创建并开始</button>
            <p class="projects-feedback" role="status"></p>
          </form>
        </details>
        <div class="projects-history-notice" data-history-notice hidden>
          <p role="status"></p>
          <button type="button" class="account-link" data-history-undo>撤销删除</button>
        </div>
        <p class="projects-list-status" role="status"></p>
        <ul class="projects-list"></ul>
        <button type="button" class="floating-pill projects-retry px-4 py-2 text-sm" hidden>重试</button>
      </main>
      <dialog class="account-dialog milk-card" aria-labelledby="history-delete-title" aria-describedby="history-delete-description">
        <h2 id="history-delete-title" class="font-serif text-xl">删除这条记录？</h2>
        <p id="history-delete-description" class="mt-3 text-sm text-ink-secondary"></p>
        <p data-history-delete-error role="alert" class="projects-feedback"></p>
        <div class="projects-confirm-actions">
          <button type="button" class="account-option" data-history-cancel autofocus>取消</button>
          <button type="button" class="account-option projects-remove" data-history-confirm>删除记录</button>
        </div>
      </dialog>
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
  const newProject = root.querySelector('.projects-new');
  const notice = root.querySelector('[data-history-notice]');
  const noticeStatus = notice.querySelector('[role="status"]');
  const undo = notice.querySelector('[data-history-undo]');
  const confirmDialog = root.querySelector('dialog');
  const confirmDescription = root.querySelector('#history-delete-description');
  const confirmError = root.querySelector('[data-history-delete-error]');
  const cancelRemove = root.querySelector('[data-history-cancel]');
  const confirmRemove = root.querySelector('[data-history-confirm]');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium'});
  let workspaces = [];
  let listRequest = 0;
  let creating = false;
  let attempt;
  let selectedRemoval;
  let lastRemoved;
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
      const items = await projects.list(workspace.value, {history: true});
      if (request !== listRequest) return;
      listStatus.textContent = items.length ? '' : canCreate() ? '这里还没有项目。你可以先新建一个。' : '这个工作空间还没有项目。';
      for (const project of items) {
        const row = document.createElement('li');
        const anchor = document.createElement('a');
        const name = document.createElement('strong');
        const action = document.createElement('span');
        anchor.href = workbenchUrl({project: project.id, stage: project.progress?.shots ? lastProjectStage(project.id) : 'chat'});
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
        if (project.progress) {
          const progress = document.createElement('span');
          progress.className = 'projects-item-progress';
          progress.textContent = progressLabel(project.progress);
          summary.append(progress);
        }
        anchor.append(summary, action);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'projects-remove';
        remove.textContent = '删除';
        remove.setAttribute('aria-label', `删除 ${project.title}`);
        remove.addEventListener('click', () => {
          selectedRemoval = project;
          confirmDescription.textContent = `「${project.title}」会从你的历史记录中移除，项目内容保存在云端。`;
          confirmError.textContent = '';
          confirmDialog.showModal();
        });
        row.append(anchor, remove);
        list.append(row);
      }
    } catch (error) {
      if (request !== listRequest) return;
      if (error.status === 401) {
        location.replace(historyLogin());
        return;
      }
      listStatus.textContent = error.message;
      retry.hidden = false;
    }
  }

  cancelRemove.addEventListener('click', () => confirmDialog.close());
  confirmDialog.addEventListener('cancel', event => {
    if (confirmRemove.disabled) event.preventDefault();
  });
  confirmRemove.addEventListener('click', async () => {
    if (!selectedRemoval || confirmRemove.disabled) return;
    confirmRemove.disabled = cancelRemove.disabled = true;
    confirmError.textContent = '';
    try {
      await projects.removeFromHistory(selectedRemoval.id);
      lastRemoved = selectedRemoval;
      noticeStatus.textContent = `已删除「${lastRemoved.title}」的历史记录。`;
      notice.hidden = undo.hidden = false;
      confirmDialog.close();
      await loadProjects();
      if (!notice.hidden) undo.focus();
    } catch (error) {
      if (error.status === 401) location.replace(historyLogin());
      else confirmError.textContent = error.message;
    } finally {
      confirmRemove.disabled = cancelRemove.disabled = false;
    }
  });
  undo.addEventListener('click', async () => {
    if (!lastRemoved || undo.disabled) return;
    const project = lastRemoved;
    undo.disabled = true;
    try {
      await projects.restoreToHistory(project.id);
      if (lastRemoved !== project) return;
      lastRemoved = null;
      undo.hidden = true;
      noticeStatus.textContent = `已恢复「${project.title}」的历史记录。`;
      await loadProjects();
    } catch (error) {
      if (error.status === 401) location.replace(historyLogin());
      else if (lastRemoved === project) noticeStatus.textContent = error.message;
    } finally {
      undo.disabled = false;
    }
  });
  workspace.addEventListener('change', () => {
    lastRemoved = null;
    notice.hidden = true;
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
      location.assign(workbenchUrl({project: project.id}));
    } catch (error) {
      if (error.status === 401) {
        location.replace(historyLogin());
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
        location.replace(historyLogin());
      } else {
        listStatus.textContent = error.message;
        retry.hidden = false;
      }
    }
  }

  initCustomSelects(root);
  void loadWorkspaces();
}
