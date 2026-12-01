import { state } from './state.js';
import { renderEditor } from '../features/storyboard/editor.js';
import { renderChat } from '../features/chat/chat.js';
import { renderBubbleDockState } from '../features/panels/panels.js';
import { renderProduction } from '../features/production/production.js';
import { renderIcons } from '../shared/icons.js';

export function renderAll() {
  renderBubbleDockState();
  document.getElementById('topBudgetText').textContent = `¥${state.budgetUsed.toFixed(0)} / ¥100`;

  ['chat', 'editor', 'production'].forEach(st => {
    const el = document.getElementById(`stage-${st}`);
    if (!state.activeBubble && st === state.stage) { el.classList.remove('hidden'); el.classList.add('flex'); }
    else { el.classList.add('hidden'); el.classList.remove('flex'); }
  });

  document.querySelectorAll('.stage-btn').forEach(btn => {
    const active = !state.activeBubble && btn.dataset.stage === state.stage;
    btn.className = `stage-btn px-4 py-1.5 rounded-full text-xs transition-all ${
      active ? 'bg-ink-primary text-white font-medium shadow-sm' : 'text-ink-secondary hover:text-ink-primary'
    }`;
  });

  document.getElementById('heroShopTag').textContent = `MORNING STUDIO · ${state.shopName}`;
  document.querySelectorAll('.preset-btn').forEach(btn => {
    const active = btn.dataset.preset === state.presetKey;
    btn.className = `preset-btn px-3.5 py-1.5 rounded-full text-xs border transition-all ${
      active ? 'bg-ink-primary border-ink-primary text-white' : 'bg-white/65 border-ink-primary/10 text-ink-secondary hover:bg-white hover:text-ink-primary'
    }`;
  });

  if (!state.activeBubble && state.stage === 'chat') renderChat(renderAll);
  if (!state.activeBubble && state.stage === 'editor') renderEditor();
  if (!state.activeBubble && state.stage === 'production') renderProduction();
  renderIcons();
}
