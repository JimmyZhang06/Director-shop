import { state, loadPreset } from './app/state.js';
import { renderAll } from './app/render.js';
import { showToast } from './shared/dom.js';
import { initEditor } from './features/storyboard/editor.js';
import { initChat } from './features/chat/chat.js';
import { initPanels, leaveToolPage } from './features/panels/panels.js';
import { stopPlayback, initProduction } from './features/production/production.js';
import { initVoice } from './features/voice/voice.js';

import './styles/main.css';
import './shared/conversation.css';
import { mountShell } from './app/shell.js';
import { initCustomSelects } from './shared/select.js';
import { initMobileTools } from './features/panels/mobile-tools.js';
import { initMobileKeyboard } from './app/mobile-keyboard.js';
import { initAccount } from './features/auth/account.js';
import { canLeaveCloudProject, initCloudStoryboardTools, openSavedProject, refreshCloudStoryboardTools } from './features/projects/cloud.js';
import { openCreationFlow, sendCreationMessage } from './features/creation/flow.js';
import { creation } from './services/project-api.js';
import { homepageIdeaKey } from './shared/conversation.js';

const root = document.getElementById('app');
if (/^\/projects\/?$/.test(location.pathname) || (location.pathname === '/' && location.hash === '#history')) {
  history.replaceState(null, '', '/history');
}
if (/^\/tools\/memory\/?$/.test(location.pathname)) history.replaceState(null, '', '/#/tools/memory');
const oldCreationRoute = /^\/create(?:\/([a-f0-9-]{36}))?\/?$/i.exec(location.pathname);
if (oldCreationRoute) {
  const params = new URLSearchParams(location.search);
  if (oldCreationRoute[1]) params.set('project', oldCreationRoute[1]);
  params.set('mode', 'cloud');
  history.replaceState(null, '', '/workbench?' + params);
}

if (/^\/admin(?:\/|$)/.test(window.location.pathname)) {
  const { mountAdmin } = await import('./features/admin/admin.js');
  mountAdmin(root);
} else if (/^\/history\/?$/.test(location.pathname)) {
  const { mountProjectHistory } = await import('./features/projects/library.js');
  mountProjectHistory(root);
} else {
  window.addEventListener('hashchange', () => {
    if (location.pathname === '/' && location.hash === '#history') location.replace('/history');
  });
  const workbench = document.createElement('div');
  mountShell(workbench);
  root.replaceChildren(workbench);
  initCloudStoryboardTools(renderAll, stopPlayback);
  initMobileKeyboard(document.querySelector('.app-shell'));

  const d = new Date();
  document.getElementById('heroDateText').textContent = d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', weekday: 'short' });

  document.getElementById('btnBrandHome').addEventListener('click', () => {
    if (state.creationFlow || state.cloudProject) {
      if (!state.creationFlow?.busy && canLeaveCloudProject()) location.assign('/');
      return;
    }
    state.stage = 'chat';
    stopPlayback();
    leaveToolPage(renderAll);
  });

  document.querySelectorAll('.stage-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.creationFlow && btn.dataset.stage !== 'chat') {
        const project = state.creationFlow.project;
        if (!project?.storyboard || state.creationFlow.example) {
          showToast('先在对话里生成并确认分镜。');
          return;
        }
        location.assign('/workbench?project=' + encodeURIComponent(project.id) + '&stage=' + btn.dataset.stage);
        return;
      }
      state.stage = btn.dataset.stage;
      if (state.stage !== 'production') stopPlayback();
      leaveToolPage(renderAll);
    });
  });
  const openCloudDictation = initVoice(renderAll);
  initChat(renderAll, openCloudDictation);
  initEditor(renderAll);
  initProduction(renderAll);

  document.querySelectorAll('.preset-btn').forEach(button => {
    button.addEventListener('click', () => {
      if (!canLeaveCloudProject()) return;
      loadPreset(button.dataset.preset);
      showToast(`已切换为「${state.shopName}」灵感`);
      renderAll();
    });
  });

  loadPreset('cafe');
  const syncTools = initPanels(renderAll, stopPlayback);
  initMobileTools();
  initCustomSelects(root);
  initAccount(root, workbench, {
    syncTools,
    stopPlayback,
    refreshCloudStoryboardTools,
    resetCloud() {
      if (!state.cloudProject) return;
      stopPlayback();
      loadPreset(state.presetKey);
      state.stage = 'chat';
      syncTools();
    },
  });
  if (/^\/example\/?$/.test(location.pathname)) {
    openCreationFlow({example: true});
    renderAll();
  } else if (location.pathname === '/workbench') {
    const params = new URLSearchParams(window.location.search);
    const project = params.get('project');
    const stage = params.get('stage');
    const wantsCloud = params.get('mode') === 'cloud';
    if (project) {
      openCreationFlow();
      state.creationFlow.busy = '正在打开项目…';
      renderAll();
      (async () => {
        try {
          if (stage === 'editor' || stage === 'production') {
            await openSavedProject(project, stage);
          } else {
            const detail = await creation.get(project);
            if (wantsCloud || !detail.storyboard || detail.idea || detail.records.length) {
              openCreationFlow({project: detail, showBrief: params.get('panel') === 'brief'});
            } else await openSavedProject(project, 'chat');
          }
          renderAll();
        } catch (error) {
          if (error.status === 401) location.replace('/login?next=' + encodeURIComponent('/create/' + project));
          else {
            if (state.creationFlow) {
              state.creationFlow.busy = '';
              state.creationFlow.error = error.message;
            } else showToast(error.message);
            renderAll();
          }
        }
      })();
    } else if (wantsCloud) {
      openCreationFlow();
      renderAll();
      const queued = sessionStorage.getItem(homepageIdeaKey);
      if (queued) {
        sessionStorage.removeItem(homepageIdeaKey);
        document.getElementById('chatInput').value = queued;
        void sendCreationMessage(queued, renderAll);
      }
    }
  }
}
