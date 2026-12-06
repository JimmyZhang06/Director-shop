import { state } from '../../app/state.js';
import { showToast } from '../../shared/dom.js';
import { SKY_MODES } from '../../data/presets.js';

export function mount(body, {updateDock}) {
  body.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      ${SKY_MODES.map((mode, index) => `
        <button data-sky-choice="${index}" aria-pressed="${index === state.skyIndex}" class="sky-choice rounded-2xl bg-white p-3 text-left text-sm ${mode.key === 'auto' ? 'col-span-full' : ''}">
          ${mode.key === 'auto' ? `
            <span class="flex items-center gap-3">
              <span aria-hidden="true" class="sky-auto-swatch block h-11 w-16 shrink-0 rounded-xl"></span>
              <span>
                <span class="block font-medium">自动循环</span>
                <span class="mt-0.5 block text-xs text-ink-secondary">四种天光缓慢交替，暮色渐回清晨</span>
              </span>
            </span>
          ` : `
            <span class="block aspect-video rounded-xl mb-3" style="background:${mode.grad}"></span>
            ${mode.label}
          `}
        </button>
      `).join('')}
    </div>
    <div class="flex flex-wrap items-center gap-3">
      <button id="applySky" class="voice-orb rounded-full px-5 py-2 text-sm text-white">应用主题</button>
      <button id="resetSky" class="floating-pill px-5 py-2 text-sm">恢复默认</button>
    </div>
  `;
  let selected = state.skyIndex;
  const choices = body.querySelectorAll('[data-sky-choice]');
  choices.forEach(button => button.addEventListener('click', () => {
    selected = Number(button.dataset.skyChoice);
    choices.forEach((choice, index) => choice.setAttribute('aria-pressed', String(index === selected)));
  }));
  document.getElementById('applySky').addEventListener('click', () => {
    state.skyIndex = selected;
    updateDock();
    showToast(SKY_MODES[selected].key === 'auto' ? '已开启天光自动循环' : `已应用${SKY_MODES[selected].label}主题`);
  });
  document.getElementById('resetSky').addEventListener('click', () => {
    state.skyIndex = 0;
    updateDock();
    mount(body, {updateDock});
  });
}
