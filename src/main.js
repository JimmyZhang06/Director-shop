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
import { initCatalog } from './features/catalog/catalog.js';
import { initAccount } from './features/auth/account.js';
import { canLeaveCloudProject, initCloudStoryboardTools, openSavedProject, refreshCloudStoryboardTools } from './features/projects/cloud.js';

const root = document.getElementById('app');

if (/^\/admin(?:\/|$)/.test(window.location.pathname)) {
  const { mountAdmin } = await import('./features/admin/admin.js');
  mountAdmin(root);
} else if (/^\/projects\/?$/.test(window.location.pathname)) {
  const { mountProjectLibrary } = await import('./features/projects/library.js');
  mountProjectLibrary(root);
} else if (window.location.pathname === '/' || /^\/(?:create(?:\/|$)|example\/?$)/.test(window.location.pathname)) {
  const { mountCreation } = await import('./features/creation/creation.js');
  mountCreation(root);
} else {
  const workbench = document.createElement('div');
  mountShell(workbench);
  root.replaceChildren(workbench);
  initCloudStoryboardTools(renderAll, stopPlayback);
  const openCatalog = initCatalog();
  initMobileKeyboard(document.querySelector('.app-shell'));

  const d = new Date();
  document.getElementById('heroDateText').textContent = d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', weekday: 'short' });

  document.getElementById('btnBrandHome').addEventListener('click', () => { state.stage = 'chat'; stopPlayback(); leaveToolPage(renderAll); });

  document.querySelectorAll('.stage-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.stage = btn.dataset.stage;
      if (state.stage !== 'production') stopPlayback();
      leaveToolPage(renderAll);
    });
  });
  initChat(renderAll);
  initVoice(renderAll);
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
    canLeaveCloudProject,
    openCatalog,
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
  if (window.location.pathname === '/workbench') {
    const params = new URLSearchParams(window.location.search);
    if (params.has('project')) {
      openSavedProject(params.get('project'), params.get('stage')).then(renderAll).catch(error => showToast(error.message));
    }
  }
}
