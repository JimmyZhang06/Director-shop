import { state } from './state.js';
import { renderEditor } from '../features/storyboard/editor.js';
import { renderChat } from '../features/chat/chat.js';
import { renderBubbleDockState } from '../features/panels/panels.js';
import { renderProduction } from '../features/production/production.js';
import { renderIcons } from '../shared/icons.js';
import { syncCreationTasks } from '../features/creation/tasks.js';

const mobile = matchMedia('(max-width: 1023px)');
const pageScroll = new Map();
let visiblePage;

export function renderAll() {
  if (document.querySelector('.app-shell').parentElement.hidden) return;
  const page = state.activeBubble || state.stage;
  const changed = page !== visiblePage;
  if (mobile.matches && changed && visiblePage) pageScroll.set(visiblePage, window.scrollY);
  visiblePage = page;

  renderBubbleDockState();

  ['chat', 'editor', 'production'].forEach(st => {
    const el = document.getElementById(`stage-${st}`);
    if (!state.activeBubble && st === state.stage) { el.classList.remove('hidden'); el.classList.add('flex'); }
    else { el.classList.add('hidden'); el.classList.remove('flex'); }
  });

  document.querySelectorAll('.stage-btn').forEach(btn => {
    const active = !state.activeBubble && btn.dataset.stage === state.stage;
    btn.className = `stage-btn rounded-full transition-colors ${
      active ? 'bg-ink-primary text-white font-medium shadow-sm' : 'text-ink-secondary hover:text-ink-primary'
    }`;
    if (active) btn.setAttribute('aria-current', 'step');
    else btn.removeAttribute('aria-current');
  });

  document.getElementById('heroShopTag').textContent = `MORNING STUDIO · ${state.shopName}`;
  document.querySelectorAll('.preset-btn').forEach(btn => {
    const active = btn.dataset.preset === state.presetKey;
    btn.className = `preset-btn px-3.5 py-1.5 rounded-full text-xs border transition-all ${
      active ? 'bg-ink-primary border-ink-primary text-white' : 'bg-white/65 border-ink-primary/10 text-ink-secondary hover:bg-white hover:text-ink-primary'
    }`;
  });

  if (!state.activeBubble && state.stage === 'chat') {
    renderChat(renderAll);
  }
  if (!state.activeBubble) syncCreationTasks(renderAll);
  if (!state.activeBubble && state.stage === 'editor') renderEditor();
  if (!state.activeBubble && state.stage === 'production') renderProduction();
  renderIcons();
  if (mobile.matches && changed) window.scrollTo({top: pageScroll.get(page) ?? 0, behavior: 'instant'});
}
