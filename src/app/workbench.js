import '../styles/workbench.css';
import '../shared/conversation.css';
import { state, loadPreset } from './state.js';
import { editorState } from '../features/storyboard/state.js';
import { mountShell } from './shell.js';
import { renderAll } from './render.js';
import { currentRoute, goToStage, loginUrl, rememberProjectStage, updateRoute, watchRoute, workbenchUrl } from './router.js';
import { initMobileKeyboard } from './mobile-keyboard.js';
import { showToast } from '../shared/dom.js';
import { initCustomSelects } from '../shared/select.js';
import { homepageIdeaKey } from '../shared/conversation.js';
import { initAccount } from '../features/auth/account.js';
import { initChat } from '../features/chat/chat.js';
import { openCreationFlow } from '../features/creation/artifacts.js';
import { stopCreationView } from '../features/creation/flow.js';
import { sendCreationMessage } from '../features/creation/operations.js';
import { stopCreationTasks } from '../features/creation/tasks.js';
import { shiguangProject } from '../features/cases/shiguang.js';
import { initPanels, setToolPage } from '../features/panels/panels.js';
import { initMobileTools } from '../features/panels/mobile-tools.js';
import { cancelProductionRun, initProduction, stopPlayback } from '../features/production/production.js';
import { closeCloudVideos } from '../features/production/cloud-video.js';
import {
  canLeaveCloudProject, clearEditorDrafts, currentStoryboardDraft, hasSavedStoryboard, initCloudStoryboardTools,
  openSavedProject, openStoryboardDraft, refreshCloudStoryboardTools, rememberEditorDraft,
} from '../features/projects/cloud.js';
import { initEditor } from '../features/storyboard/editor.js';
import { initVoice } from '../features/voice/voice.js';
import { creation } from '../services/project-api.js';

export function mountWorkbench(root) {
  const workbench = document.createElement('div');
  mountShell(workbench);
  root.replaceChildren(workbench);
  loadPreset('cafe');
  const voice = initVoice(renderAll);
  const closeChat = initChat(renderAll, voice.openDictation);
  initEditor(renderAll);
  initProduction(renderAll);
  initPanels();
  const closeMobileTools = initMobileTools();
  initMobileKeyboard(workbench.querySelector('.app-shell'));
  initCustomSelects(root);
  const closePlanner = initCloudStoryboardTools(renderAll, closeProjectView);
  document.getElementById('heroDateText').textContent = new Date().toLocaleDateString('zh-CN',
    {month: 'short', day: 'numeric', weekday: 'short'});

  let opening;
  let surface;
  let projectView;
  const input = document.getElementById('chatInput');
  const ideas = new Map();
  const projectsWithCreation = new Set();

  function closeProjectView() {
    closeMobileTools();
    voice.close(false);
    closeChat();
    stopCreationView();
    workbench.querySelector('#editorPreview video')?.pause();
    stopCreationTasks();
    cancelProductionRun();
    stopPlayback();
    closeCloudVideos();
    closePlanner();
  }

  function setProjectView(key) {
    if (projectView === key) return;
    if (projectView) ideas.set(projectView, input.value);
    projectView = key;
    input.value = ideas.get(key) ?? '';
    input.dispatchEvent(new Event('input', {bubbles: true}));
  }

  function setSurface(next, tool) {
    if (next === surface) return;
    if (surface) closeProjectView();
    surface = next;
    setToolPage(tool, {refresh: Boolean(tool)});
  }

  function openLinkedShot({board, shot}) {
    const flow = state.creationFlow;
    if (!board || !shot || !flow?.project?.director_chat) return;
    const artifact = flow.project.records.find(item => item.id === board && item.kind === 'storyboard' && item.status === 'ready');
    if (!artifact?.result.shots?.some(item => item.id === shot)) return;
    flow.selected = board;
    flow.reading = true;
    flow.readingTalk = flow.boardAdvanced = flow.edit = false;
    flow.scriptEdit = flow.promptEdit = null;
    flow.viewedShots.set(board, shot);
    flow.linkedShot = shot;
  }

  function openBoardForReview(project, {replace = false} = {}) {
    const draft = currentStoryboardDraft(project);
    if (draft) {
      updateRoute(workbenchUrl({project: project.id, stage: 'editor', draft: draft.id}), {replace});
    } else {
      showToast('请在聊想法里为当前剧本生成分镜。');
      updateRoute(workbenchUrl({project: project.id, cloud: true}), {replace});
    }
  }

  async function openProject(route) {
    opening?.abort();
    const request = opening = new AbortController();
    const {project, stage, cloud, brief, draft} = route;
    const previousFlow = state.creationFlow?.project?.id === project ? state.creationFlow : null;
    rememberEditorDraft();
    loadPreset(state.presetKey);
    openCreationFlow();
    state.creationFlow.busy = '正在打开项目…';
    state.stage = 'chat';
    renderAll();
    try {
      if (stage === 'editor' && draft) {
        const detail = await creation.get(project, {signal: request.signal});
        if (request.signal.aborted) return;
        const artifact = currentStoryboardDraft(detail);
        if (!artifact) {
          updateRoute(workbenchUrl({project, stage: detail.storyboard && !detail.storyboard_needs_confirmation ? 'editor' : 'chat'}), {replace: true});
          return;
        }
        if (artifact.id !== draft) {
          showToast('已打开最新分镜草稿。');
          openBoardForReview(detail, {replace: true});
          return;
        }
        openStoryboardDraft(detail, artifact);
        if (previousFlow?.project.revision === detail.revision) state.creationFlow = previousFlow;
        else openCreationFlow({project: detail});
      } else if (stage !== 'chat') {
        const saved = await openSavedProject(project, {signal: request.signal});
        if (request.signal.aborted) return;
        if (!saved) {
          updateRoute(workbenchUrl({...route, cloud: true, stage: 'chat'}), {replace: true});
          return;
        }
        if (previousFlow?.project?.director_chat && previousFlow.project.revision === state.cloudProject.revision) {
          state.creationFlow = previousFlow;
        } else {
          const detail = await creation.get(project, {signal: request.signal}).catch(() => null);
          if (request.signal.aborted) return;
          if (detail?.director_chat) openCreationFlow({project: detail});
        }
        const activeProject = state.creationFlow?.project ?? state.cloudProject;
        if (state.cloudProject.storyboard_needs_confirmation || activeProject.storyboard_needs_confirmation ||
            (stage === 'production' && currentStoryboardDraft(activeProject))) {
          openBoardForReview(activeProject, {replace: true});
          return;
        }
      } else {
        const detail = await creation.get(project, {signal: request.signal});
        if (request.signal.aborted) return;
        if (cloud || detail.director_chat || !detail.storyboard || detail.idea || detail.records.length) {
          openCreationFlow({project: detail, showBrief: brief});
          projectsWithCreation.add(project);
        } else {
          const saved = await openSavedProject(project, {signal: request.signal});
          if (!saved && !request.signal.aborted) openCreationFlow({project: detail, showBrief: brief});
        }
        if (request.signal.aborted) return;
      }
      state.stage = stage;
      if (stage === 'chat') openLinkedShot(route);
      rememberProjectStage(project, stage);
      renderAll();
    } catch (error) {
      if (request.signal.aborted) return;
      if (error.status === 401) {
        location.replace(loginUrl(currentRoute().href));
      } else {
        const flow = state.creationFlow ?? openCreationFlow();
        flow.busy = '';
        flow.error = error.message;
        renderAll();
      }
    } finally {
      if (opening === request) opening = null;
    }
  }

  function sync(route) {
    if (route.page === 'account') {
      opening?.abort();
      opening = null;
      setSurface('account');
      return;
    }
    if (route.page !== 'workbench') {
      location.replace(route.href);
      return;
    }
    const key = route.project ?? (route.archive ? 'shiguang' : route.path === '/example' ? 'example' : route.cloud ? 'new' : 'local');
    const loaded = state.cloudProject?.id ?? state.creationFlow?.project?.id;
    if (state.creationFlow?.project && !state.creationFlow.example) projectsWithCreation.add(state.creationFlow.project.id);
    const projectChanged = Boolean(route.project && loaded !== route.project);
    const board = state.creationFlow?.project?.storyboard;
    const needsSaved = route.stage !== 'chat' && Boolean(route.project) && (!state.cloudProject ||
      (state.cloudProject.draftArtifact ?? null) !== route.draft ||
      (!route.draft && (state.creationFlow?.project?.storyboard_needs_confirmation ||
        (route.stage === 'production' && currentStoryboardDraft(state.creationFlow?.project)) ||
        (board && board.number > state.cloudProject.versions.at(-1)?.number))));
    const needsCreation = route.stage === 'chat' && ((!state.creationFlow && (route.cloud || projectsWithCreation.has(route.project))) ||
      (state.creationFlow?.project?.director_chat && state.cloudProject?.revision > state.creationFlow.project.revision));
    const tool = route.archive && route.tool !== 'sky' ? null : route.tool;
    workbench.querySelector('.app-shell').toggleAttribute('data-archive', route.archive);
    setSurface([key, tool ?? route.stage].join('/'), tool);
    if (route.project && (projectChanged || needsSaved || needsCreation)) {
      setProjectView(key);
      void openProject(route);
      return;
    }
    opening?.abort();
    opening = null;
    if (!route.project && (state.cloudProject || (projectView !== key && projectView))) {
      rememberEditorDraft();
      loadPreset(state.presetKey);
    }
    setProjectView(key);
    if (key === 'example' && !state.creationFlow) openCreationFlow({example: true});
    if (route.archive && !state.creationFlow?.archive) {
      const project = structuredClone(shiguangProject);
      openCreationFlow({project, archive: true});
      state.projectTitle = project.title;
      state.brief = project.brief;
      editorState.shots = project.storyboard.shots;
      editorState.activeShotId = editorState.shots[0].id;
      editorState.storyboardVersion = `v${project.storyboard.number}`;
      editorState.versions = [{version: editorState.storyboardVersion, label: `${editorState.storyboardVersion} · 已确认分镜`,
        shots: editorState.shots}];
    }
    if (key === 'new' && !state.creationFlow) openCreationFlow();
    state.stage = route.stage;
    if (route.stage === 'chat') openLinkedShot(route);
    rememberProjectStage(route.project, route.stage);
    renderAll();
    if (key === 'new') {
      const queued = sessionStorage.getItem(homepageIdeaKey);
      if (queued) {
        sessionStorage.removeItem(homepageIdeaKey);
        input.value = queued;
        void sendCreationMessage(queued, renderAll);
      }
    }
  }

  document.getElementById('btnBrandHome').addEventListener('click', () => {
    if (state.creationFlow?.busy || !canLeaveCloudProject()) return;
    if (state.creationFlow || state.cloudProject) updateRoute('/');
    else goToStage('chat');
  });
  document.querySelectorAll('.stage-btn').forEach(button => button.addEventListener('click', () => {
    const stage = button.dataset.stage;
    const flow = state.creationFlow;
    const project = flow?.project;
    if (state.cloudProject?.busy) return;
    if (stage === 'production' && state.stage === 'editor' && state.cloudProject?.draftArtifact) {
      showToast('请先确认分镜，再看成片。');
      return;
    }
    if (stage !== 'chat' && flow && !flow.archive && (!project?.storyboard || project.storyboard_needs_confirmation ||
        currentStoryboardDraft(project))) {
      if (project && !flow.example) openBoardForReview(project);
      else showToast('先在聊想法里写剧本并生成分镜。');
      return;
    }
    if (stage === 'production' && state.cloudProject && !hasSavedStoryboard()) {
      showToast(state.cloudProject.draftArtifact ? '请先确认分镜，再看成片。' : '请先保存分镜，再看成片。');
      return;
    }
    goToStage(stage, project?.id);
  }));
  document.querySelectorAll('.preset-btn').forEach(button => button.addEventListener('click', () => {
    if (!canLeaveCloudProject()) return;
    closeProjectView();
    rememberEditorDraft();
    loadPreset(button.dataset.preset);
    showToast('已切换为「' + state.shopName + '」灵感');
    if (currentRoute().project) updateRoute('/workbench');
    else renderAll();
  }));

  initAccount(root, workbench, {
    syncTools: () => setToolPage(state.activeBubble, {refresh: true}),
    refreshCloudStoryboardTools,
    resetCloud() {
      clearEditorDrafts();
      if (!state.cloudProject && !state.creationFlow?.project) return;
      closeProjectView();
      loadPreset(state.presetKey);
    },
  });
  watchRoute(sync);
  sync(currentRoute());
  window.addEventListener('pagehide', () => {
    opening?.abort();
    closeProjectView();
    setToolPage(null);
    surface = null;
  });
  window.addEventListener('pageshow', event => { if (event.persisted) sync(currentRoute()); });
}
