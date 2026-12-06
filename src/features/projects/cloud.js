import { editorState } from '../storyboard/state.js';
import { session } from '../../app/session.js';
import { initPlanner } from './planner.js';
import { state, loadPreset } from '../../app/state.js';
import { showToast } from '../../shared/dom.js';
import { ASSETS } from '../../data/assets.js';
import { creation, projects } from '../../services/project-api.js';
import { updateRoute, workbenchUrl } from '../../app/router.js';
import { latest, saveFlow } from '../creation/artifacts.js';

const motions = {
  '温柔定格': 'kb-static', '慢慢推进': 'kb-push', '柔和横移': 'kb-pan', '轻轻拉远': 'kb-pull',
};
const assetKeys = new Map(Object.entries(ASSETS).map(([key, url]) => [url, key]));
const writableRoles = ['workspace_owner', 'workspace_admin', 'creator', 'editor'];
const editorDrafts = new Map();
const draftKey = project => project.draftArtifact ? `${project.id}/${project.draftArtifact}` : project.id;

export function currentStoryboardDraft(project) {
  const draft = project?.confirmed_script_id && latest({project}, 'storyboard');
  return draft?.result.shots?.length && draft.id !== project.confirmed_storyboard_id ? draft : null;
}

function serializeShots(shots = editorState.shots) {
  return shots.map(({ id, role, duration, shotSize, cameraMotion, transition, lighting, script, prompt, image, altImage, image_prompt, video_prompt }) => {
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
    ...shot, code: `第 ${index + 1} 镜`, image: ASSETS[shot.image], altImage: ASSETS[shot.altImage ?? shot.image],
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
  const draft = reset ? editorDrafts.get(draftKey(detail)) : null;
  if (reset) loadPreset(detail.preset);
  const latest = detail.versions.at(-1);
  const savedShots = hydrateShots(latest.shots);
  const saved = JSON.stringify(serializeShots(savedShots));
  state.cloudProject = {...detail, saved, pending: null};
  state.projectTitle = detail.title;
  editorState.versions = detail.versions.map(version => ({
    version: `v1.${version.number}`, label: `v1.${version.number} · ${version.label}`, shots: hydrateShots(version.shots),
  }));
  editorState.storyboardVersion = editorState.versions.at(-1).version;
  if (!preserveDraft) {
    editorState.shots = draft?.shots ?? savedShots;
    const selected = draft?.shotId ?? editorState.activeShotId;
    editorState.activeShotId = editorState.shots.some(shot => shot.id === selected) ? selected : editorState.shots[0].id;
    state.cloudProject.draftConflict = Boolean(draft?.shots && draft.saved !== saved);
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

export function rememberEditorDraft() {
  const project = state.cloudProject;
  if (!project) return;
  editorDrafts.set(draftKey(project), {
    saved: project.saved,
    shotId: editorState.activeShotId,
    shots: matches(project.saved) ? null : structuredClone(editorState.shots),
  });
}

export function clearEditorDrafts() {
  editorDrafts.clear();
}

export function hasSavedStoryboard() {
  const project = state.cloudProject;
  return Boolean(project && !project.draftArtifact && !project.storyboard_needs_confirmation && matches(project.saved));
}

export function openStoryboardDraft(detail, artifact) {
  applyProject({...detail, draftArtifact: artifact.id, turns: [], versions: [{
    number: artifact.result.version, label: '待确认分镜', shots: artifact.result.shots,
  }]}, {reset: true});
}

export async function confirmEditorStoryboard(renderAll) {
  const project = state.cloudProject;
  const flow = state.creationFlow;
  if (!project?.draftArtifact || !writableRoles.includes(project.role) || project.busy || flow?.busy) return;
  try {
    const shots = serializeShots();
    const revision = flow.project.revision;
    const signature = JSON.stringify({revision, shots});
    if (project.confirmRequest?.signature !== signature) {
      project.confirmRequest = {signature, key: crypto.randomUUID()};
    }
    project.busy = true;
    renderAll();
    const detail = await creation.confirm(project.id, project.draftArtifact, {
      shots, expected_revision: revision, request_key: project.confirmRequest.key,
    });
    if (state.cloudProject !== project) return;
    saveFlow(flow, detail);
    const confirmed = detail.storyboard.shots;
    const key = draftKey(project);
    editorDrafts.delete(key);
    const saved = JSON.stringify(serializeShots(hydrateShots(confirmed)));
    editorDrafts.set(project.id, {saved, shotId: editorState.activeShotId, shots: null});
    project.saved = JSON.stringify(serializeShots());
    updateRoute(workbenchUrl({project: project.id, stage: 'editor'}), {replace: true});
    showToast('分镜已确认。可以为需要的镜头生成关键帧。');
  } catch (error) {
    if (state.cloudProject === project) showToast(error.message);
  } finally {
    project.busy = false;
    if (state.cloudProject === project) renderAll();
  }
}

export async function openSavedProject(id, {signal} = {}) {
  const detail = await projects.get(id, {signal});
  if (signal?.aborted || !detail.versions.length) return false;
  applyProject(detail, { reset: true });
  return true;
}

export function canLeaveCloudProject() {
  const project = state.cloudProject;
  if (project?.busy) return false;
  return !project || matches(project.saved) || window.confirm('当前分镜有未保存的修改。确定离开？');
}

async function saveCurrent() {
  const project = state.cloudProject;
  if (!project || !writableRoles.includes(project.role)) throw new Error('没有保存分镜的权限');
  if (project.draftArtifact || project.storyboard_needs_confirmation) throw new Error('请先确认当前剧本的分镜。');
  if (project.busy) throw new Error('请等待当前操作完成');
  if (project.draftConflict) throw new Error('云端分镜已更新。可以把当前草稿另存为新项目。');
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
    throw new Error('分镜有未保存的修改，请在分镜编辑页保存后再发送。');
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

export function refreshCloudStoryboardTools() {
  const tools = document.getElementById('cloudStoryboardTools');
  const project = state.cloudProject;
  const archive = state.creationFlow?.archive;
  const busy = Boolean(project?.busy || tools.dataset.busy === 'true');
  const saved = hasSavedStoryboard();
  const save = tools.querySelector('[data-save]');
  const planner = tools.querySelector('[data-plan]');
  save.hidden = !writableRoles.includes(project?.role) || Boolean(project.draftArtifact || project.storyboard_needs_confirmation);
  save.disabled = busy || saved;
  planner.hidden = !writableRoles.slice(0, 3).includes(project?.role) || Boolean(project.draftArtifact || project.storyboard_needs_confirmation);
  planner.disabled = busy || !saved;
  tools.querySelector('[data-state]').textContent = archive ? '历史示例 · 已保存分镜' : project
    ? (project.draftArtifact ? '分镜草稿 · 待确认' : project.storyboard_needs_confirmation ? '当前剧本的分镜待确认' : saved ? '分镜已保存' : '分镜有未保存的修改')
    : '当前分镜是本地草稿';

  const copy = document.getElementById('copyStoryboard');
  const available = session.workspaces.filter(item => writableRoles.slice(0, 3).includes(item.role));
  copy.hidden = archive || !available.length;
  const workspace = copy.querySelector('select');
  const ids = available.map(item => item.id).join(',');
  if (workspace.dataset.workspaces !== ids) {
    workspace.replaceChildren(...available.map(item => new Option(item.name, item.id)));
    workspace.dataset.workspaces = ids;
  }
  if (workspace.dataset.project !== (project?.id ?? '')) {
    if (available.some(item => item.id === project?.workspace_id)) workspace.value = project.workspace_id;
    workspace.dataset.project = project?.id ?? '';
  }
  workspace.closest('label').hidden = available.length < 2;
  copy.querySelector('button').disabled = busy;
}

export function initCloudStoryboardTools(renderAll, closeProjectView) {
  const tools = document.getElementById('cloudStoryboardTools');
  const planner = initPlanner({
    saved: hasSavedStoryboard,
    async refreshProject(id, signal) {
      const project = state.cloudProject;
      if (project?.id !== id) return;
      const fresh = await projects.get(id, {signal});
      if (signal.aborted || state.cloudProject !== project) return;
      applyProject(fresh);
      renderAll();
    },
  });

  async function act(work) {
    if (tools.dataset.busy === 'true') return;
    tools.dataset.busy = 'true';
    refreshCloudStoryboardTools();
    try {
      showToast(await work());
    } catch (error) {
      showToast(error.message);
    } finally {
      tools.dataset.busy = 'false';
      renderAll();
    }
  }

  tools.querySelector('[data-projects]').addEventListener('click', event => {
    if (!canLeaveCloudProject()) event.preventDefault();
  });
  tools.querySelector('[data-save]').addEventListener('click', () => void act(async () => {
    await saveCurrent();
    return '分镜已保存到云端';
  }));
  tools.querySelector('[data-plan]').addEventListener('click', () => {
    if (hasSavedStoryboard() && !state.cloudProject.busy) planner.open();
  });
  const copy = document.getElementById('copyStoryboard');
  const form = copy.querySelector('form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = form.elements.title.value.trim();
    if (!title) {
      form.elements.title.focus();
      showToast('请输入副本的项目名称。');
      return;
    }
    void act(async () => {
      const source = state.cloudProject;
      const shots = serializeShots();
      const snapshot = JSON.stringify(shots);
      const detail = await projects.create(form.elements.workspace.value, {
        title, preset: state.presetKey, shots,
      });
      if (state.cloudProject !== source || !matches(snapshot)) return '已将分镜副本保存到历史记录';
      closeProjectView();
      applyProject(detail, { reset: true });
      state.stage = 'editor';
      form.elements.title.value = '';
      copy.open = false;
      updateRoute(workbenchUrl({project: detail.id, stage: 'editor'}), {replace: true});
      return '已将当前分镜保存为新项目';
    });
  });
  return planner.close;
}
