import { state, loadPreset } from './app/state.js';
import { renderAll } from './app/render.js';
import { showToast } from './shared/dom.js';
import { initEditor } from './features/storyboard/editor.js';
import { initChat } from './features/chat/chat.js';
import { initPanels, leaveToolPage } from './features/panels/panels.js';
import { stopPlayback, initProduction } from './features/production/production.js';
import { initVoice } from './features/voice/voice.js';

import './styles/main.css';
import { mountShell } from './app/shell.js';
import { initCustomSelects } from './shared/select.js';
import { initMobileTools } from './features/panels/mobile-tools.js';
import { initMobileKeyboard } from './app/mobile-keyboard.js';
import { initCatalog } from './features/catalog/catalog.js';
import { initAccount } from './features/auth/account.js';
import { canLeaveCloudProject, initCloudProjects } from './features/projects/cloud.js';

const root = document.getElementById('app');

if (['/admin', '/admin/'].includes(window.location.pathname)) {
  const { mountAdmin } = await import('./features/admin/admin.js');
  mountAdmin(root);
} else {
  mountShell(document.getElementById('app'));
  const openCloud = initCloudProjects(renderAll, stopPlayback);
  initAccount(document.getElementById('btnAccount'), {
    openCloud,
    openCatalog: initCatalog(),
    resetCloud() {
      if (!state.cloudProject) return;
      stopPlayback();
      loadPreset(state.presetKey);
      state.stage = 'chat';
      leaveToolPage(renderAll);
    },
  });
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
  initPanels(renderAll, stopPlayback);
  initMobileTools();
  initCustomSelects(document.getElementById('app'));
}
