import { initPlanner } from './planner.js';
import { state, loadPreset } from '../../app/state.js';
import { ASSETS } from '../../data/assets.js';
import { creation, projects } from '../../services/project-api.js';

const motions = {
  '温柔定格': 'kb-static', '慢慢推进': 'kb-push', '柔和横移': 'kb-pan', '轻轻拉远': 'kb-pull',
};
const assetKeys = new Map(Object.entries(ASSETS).map(([key, url]) => [url, key]));
const writableRoles = ['workspace_owner', 'workspace_admin', 'creator', 'editor'];

function serializeShots() {
  return state.shots.map(({ id, role, duration, shotSize, cameraMotion, transition, lighting, script, prompt, image, altImage, image_prompt, video_prompt }) => {
    if (!assetKeys.has(image) || !assetKeys.has(altImage)) {
      throw new Error('当前分镜含本地上传图。云端分镜现阶段支持预设图，请先切换到预设画面。');
    }
    return {
      id, role, duration, shotSize, cameraMotion, transition, lighting, script, prompt,
      image: assetKeys.get(image), altImage: assetKeys.get(altImage),
      ...(image_prompt != null ? { image_prompt } : {}), ...(video_prompt != null ? { video_prompt } : {}),
    };
  });
}

function hydrateShots(shots) {
  return shots.map((shot, index) => ({
    ...shot, code: `第 ${index + 1} 镜`, image: ASSETS[shot.image], altImage: ASSETS[shot.altImage],
    kbClass: motions[shot.cameraMotion], status: 'planned', progress: 0,
  }));
}

function matches(snapshot) {
  try {
    return JSON.stringify(serializeShots()) === snapshot;
  } catch {
    return false;
  }
}

function applyProject(detail, { reset = false, preserveDraft = false } = {}) {
  if (reset) loadPreset(detail.preset);
  const latest = detail.versions.at(-1);
  state.cloudProject = { ...detail, saved: JSON.stringify(latest.shots), pending: null };
  state.projectTitle = detail.title;
  state.versions = detail.versions.map(version => ({
    version: `v1.${version.number}`, label: `v1.${version.number} · ${version.label}`, shots: hydrateShots(version.shots),
  }));
  state.storyboardVersion = state.versions.at(-1).version;
  if (!preserveDraft) {
    state.shots = hydrateShots(latest.shots);
    if (!state.shots.some(shot => shot.id === state.activeShotId)) state.activeShotId = state.shots[0].id;
  }
  state.messages = detail.turns.flatMap(turn => [
    { id: `u-${turn.revision}`, role: 'user', text: turn.prompt },
    { id: `d-${turn.revision}`, role: 'director', text: turn.mock ? `[Mock] ${turn.reply}` : turn.reply },
  ]);
  if (!state.messages.length) {
    state.messages.push({ id: 'cloud-ready', role: 'director', text: '云端项目已打开。可以输入分镜修改指令。', showCards: true });
  } else {
    state.messages.at(-1).showCards = true;
  }
}

export function hasSavedStoryboard() {
  return Boolean(state.cloudProject && matches(state.cloudProject.saved));
}

export async function openSavedProject(id, stage) {
  const detail = await projects.get(id);
  if (!detail.versions.length) {
    location.assign(`/create/${detail.id}`);
    return;
  }
  applyProject(detail, { reset: true });
  if (stage === 'production' || stage === 'editor') state.stage = stage;
}

export function canLeaveCloudProject() {
  const project = state.cloudProject;
  if (project?.busy) return false;
  return !project || matches(project.saved) || window.confirm('当前分镜有未保存的修改。确定离开？');
}

async function saveCurrent() {
  const project = state.cloudProject;
  if (!project || !writableRoles.includes(project.role)) throw new Error('没有保存分镜的权限');
  if (project.busy) throw new Error('请等待当前操作完成');
  if (project.draftConflict) throw new Error('草稿与 AI 更新冲突。请先保留需要的本地内容，再重新打开项目。');
  const shots = serializeShots();
  const snapshot = JSON.stringify(shots);
  project.busy = true;
  try {
    const detail = await projects.save(project.id, { shots, expected_revision: project.revision });
    if (state.cloudProject === project) applyProject(detail, { preserveDraft: !matches(snapshot) });
  } finally {
    project.busy = false;
  }
}

export async function sendCloudChat(text) {
  const project = state.cloudProject;
  if (project.busy) throw new Error('请等待当前操作完成');
  if (!writableRoles.slice(0, 3).includes(project.role)) throw new Error('当前角色不能发送 AI 对话');
  if (!matches(project.saved)) {
    throw new Error('分镜有未保存的修改，请在云端项目中保存后再发送。');
  }
  const id = project.id;
  const snapshot = JSON.stringify(serializeShots());
  const request = project.pending?.text === text ? project.pending : {
    text, request_key: crypto.randomUUID(), expected_revision: project.revision,
  };
  project.pending = request;
  project.busy = true;
  try {
    const detail = await projects.chat(id, request);
    if (state.cloudProject === project) {
      const preserveDraft = !matches(snapshot);
      applyProject(detail, { preserveDraft });
      state.cloudProject.draftConflict = preserveDraft && state.cloudProject.saved !== project.saved;
    }
  } finally {
    project.busy = false;
  }
}

export function initCloudProjects(renderAll, stopPlayback) {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog milk-card cloud-project-dialog text-ink-primary';
  dialog.setAttribute('aria-labelledby', 'cloudProjectsTitle');
  dialog.innerHTML = `
    <header class="relative pr-12">
      <h2 id="cloudProjectsTitle" class="font-serif text-2xl font-normal">云端项目</h2>
      <button type="button" data-close class="floating-pill account-close" aria-label="关闭">×</button>
    </header>

    <div class="mt-5 grid gap-4">
      <div class="grid min-w-0 gap-1.5 text-sm text-ink-secondary">
        <span>工作空间</span>
        <p data-workspace-name class="break-words rounded-xl border border-ink-primary/10 bg-white/55 px-3 py-2.5 text-base text-ink-primary"></p>
        <div data-workspace-picker hidden>
          <select data-workspace aria-label="工作空间" class="tool-input min-w-0 bg-white/85 text-base text-ink-primary sm:text-sm"></select>
        </div>
      </div>

      <section class="cloud-project-section grid gap-2.5" aria-label="打开已有项目">
        <label class="grid min-w-0 gap-1.5 text-sm text-ink-secondary"><span>已有项目</span>
          <select data-project aria-label="已有项目" class="tool-input min-w-0 bg-white/85 text-base text-ink-primary sm:text-sm"></select>
        </label>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-open class="voice-orb cloud-project-action px-4 text-sm text-white">打开项目</button>
          <button type="button" data-planner class="account-option">导演分镜规划</button>
          <button type="button" data-save class="floating-pill cloud-project-action px-4 text-sm">保存当前分镜</button>
        </div>
      </section>

      <form class="cloud-project-section grid gap-2.5" aria-label="创建云端项目">
        <label class="grid min-w-0 gap-1.5 text-sm text-ink-secondary"><span>新项目名称</span>
          <input data-title required maxlength="120" placeholder="例如：周末上新短片" class="tool-input min-w-0 bg-white/85 text-base text-ink-primary sm:text-sm">
        </label>
        <div class="flex flex-wrap gap-2">
          <button type="submit" data-create class="voice-orb cloud-project-action px-4 text-sm text-white">新建空白项目</button>
          <button type="button" data-copy class="floating-pill cloud-project-action px-4 text-sm">复制当前分镜</button>
        </div>
      </form>
    </div>
    <p data-status role="status" class="account-status"></p>`;
  document.getElementById('app').append(dialog);
  const workspace = dialog.querySelector('[data-workspace]');
  const workspaceName = dialog.querySelector('[data-workspace-name]');
  const workspacePicker = dialog.querySelector('[data-workspace-picker]');
  const list = dialog.querySelector('[data-project]');
  const title = dialog.querySelector('[data-title]');
  const status = dialog.querySelector('[data-status]');
  const create = dialog.querySelector('[data-create]');
  const duplicate = dialog.querySelector('[data-copy]');
  const open = dialog.querySelector('[data-open]');
  const save = dialog.querySelector('[data-save]');
  const planner = dialog.querySelector('[data-planner]');
  const openPlanner = initPlanner({
    saved: hasSavedStoryboard,
    async refreshProject(id) {
      const detail = await projects.get(id);
      applyProject(detail);
      renderAll();
    },
  });
  planner.addEventListener('click', () => {
    if (state.cloudProject?.busy || !hasSavedStoryboard()) {
      status.textContent = '请先保存当前分镜。';
      return;
    }
    dialog.close();
    openPlanner();
  });
  const controls = [workspace, list, create, duplicate, open, save, planner];
  let pendingCreate;

  function updateControls() {
    const role = state.workspaces.find(item => item.id === workspace.value)?.role;
    create.disabled = !writableRoles.slice(0, 3).includes(role);
    duplicate.disabled = create.disabled;
    list.disabled = list.options.length < 2;
    open.disabled = !list.value;
    save.disabled = !writableRoles.includes(state.cloudProject?.role);
    planner.disabled = !writableRoles.slice(0, 3).includes(state.cloudProject?.role);
  }

  async function refreshList() {
    const placeholder = new Option('暂无可用工作空间', '');
    placeholder.disabled = true;
    placeholder.hidden = true;
    list.replaceChildren(placeholder);
    list.value = '';
    if (!workspace.value) return;
    placeholder.text = '正在加载项目…';
    let items;
    try {
      items = await projects.list(workspace.value);
    } catch (error) {
      placeholder.text = '项目加载失败';
      throw error;
    }
    placeholder.text = items.length ? '请选择项目' : '暂无云端项目';
    list.append(...items.map(item => new Option(item.title, item.id)));
    if (state.cloudProject?.workspace_id === workspace.value && items.some(item => item.id === state.cloudProject.id)) {
      list.value = state.cloudProject.id;
    } else {
      list.value = '';
    }
  }

  async function run(work) {
    controls.forEach(control => { control.disabled = true; });
    status.textContent = '处理中…';
    try {
      status.textContent = await work() || state.cloudProject?.title || '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      workspace.disabled = false;
      updateControls();
    }
  }

  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  workspace.addEventListener('change', () => run(refreshList));
  list.addEventListener('change', updateControls);
  open.addEventListener('click', () => {
    if (!canLeaveCloudProject()) return;
    run(async () => {
      const detail = await projects.get(list.value);
      if (!detail.versions.length) {
        location.assign(`/create/${detail.id}`);
        return;
      }
      stopPlayback();
      applyProject(detail, { reset: true });
      renderAll();
    });
  });
  create.form.addEventListener('submit', event => {
    event.preventDefault();
    const name = title.value.trim();
    if (create.disabled || !canLeaveCloudProject()) return;
    if (!name) {
      status.textContent = '请输入新项目名称';
      title.focus();
      return;
    }
    const attempt = JSON.stringify([state.user?.id, workspace.value, name]);
    if (pendingCreate?.attempt !== attempt) pendingCreate = {attempt, key: crypto.randomUUID()};
    void run(async () => {
      const project = await creation.start(workspace.value, {title: name, request_key: pendingCreate.key});
      pendingCreate = null;
      location.assign('/create/' + encodeURIComponent(project.id));
    });
  });
  duplicate.addEventListener('click', () => run(async () => {
    if (state.cloudProject?.busy) throw new Error('请等待当前操作完成');
    if (!title.value.trim()) throw new Error('请输入新项目名称');
    const detail = await projects.create(workspace.value, {
      title: title.value.trim(), preset: state.presetKey, shots: serializeShots(),
    });
    stopPlayback();
    applyProject(detail, { reset: true });
    renderAll();
    await refreshList();
    return '已复制当前分镜';
  }));
  save.addEventListener('click', () => run(async () => {
    await saveCurrent();
    renderAll();
    return '分镜已保存';
  }));

  return () => {
    const currentWorkspace = state.workspaces.find(item => item.id === state.cloudProject?.workspace_id) ?? state.workspaces[0];
    const canSwitch = state.workspaces.length > 1;
    workspace.replaceChildren(...state.workspaces.map(item => new Option(item.name, item.id)));
    workspace.value = currentWorkspace?.id ?? '';
    workspacePicker.hidden = !canSwitch;
    workspaceName.hidden = canSwitch;
    workspaceName.textContent = currentWorkspace?.name ?? '暂无工作空间';
    title.value = '';
    dialog.showModal();
    run(refreshList);
  };
}
