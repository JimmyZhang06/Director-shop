import { ASSETS } from '../../data/assets.js';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { getTotalDuration, formatTime, getShotRanges, pushVersion, renumberShots } from './model.js';
import { applyDirectorInstruction } from './director.js';
import { openConfirmModal } from '../production/production.js';
import { renderIcons } from '../../shared/icons.js';

export function renderEditor(flash = false) {
  const ranges = getShotRanges();
  document.getElementById('editorTotalDur').textContent = `${state.shots.length} 镜 · 共 ${getTotalDuration()}s`;

  const verSel = document.getElementById('versionSelect');
  verSel.innerHTML = state.versions.map(v => `
    <option value="${v.version}" ${v.version === state.storyboardVersion ? 'selected' : ''}>${escapeHtml(v.label)}</option>
  `).join('');

  const listEl = document.getElementById('editorShotList');
  listEl.innerHTML = ranges.map(s => {
    const active = s.id === state.activeShotId;
    return `
      <button data-pick-shot="${s.id}" class="shrink-0 w-44 lg:w-full text-left p-2.5 rounded-[16px] border transition-all flex items-center gap-2.5 ${
        active ? 'bg-white border-ink-primary/25 shadow-sm' : 'bg-white/45 border-transparent hover:bg-white/75'
      }">
        <img src="${s.image}" alt="${escapeHtml(s.code)}" class="w-10 h-14 object-cover rounded-xl shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-medium text-ink-primary">${escapeHtml(s.code)}</span>
            <span class="font-mono text-[10px] text-ink-muted">${formatTime(s.start)}</span>
          </div>
          <div class="text-[11px] text-ink-secondary truncate mt-1">${escapeHtml(s.script)}</div>
          <div class="font-mono text-[10px] text-ink-muted mt-0.5">${s.duration}s</div>
        </div>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('[data-pick-shot]').forEach(btn => {
    btn.addEventListener('click', () => { state.activeShotId = btn.dataset.pickShot; renderEditor(); });
  });

  const activeIdx = state.shots.findIndex(s => s.id === state.activeShotId);
  const shot = state.shots[activeIdx] || state.shots[0];
  if (!shot) return;
  state.activeShotId = shot.id;

  const body = document.getElementById('manualEditorBody');
  body.innerHTML = `
    <div class="space-y-5 ${flash ? 'update-flash rounded-[20px] p-1' : ''}">
      <div class="flex items-center justify-between border-b border-ink-primary/8 pb-4">
        <div>
          <div class="text-[11px] text-warm-accent">${escapeHtml(shot.code)} · ${escapeHtml(shot.role)}</div>
          <h2 class="font-serif text-xl text-ink-primary font-normal mt-0.5">手动修改分镜与口播</h2>
        </div>
        <div class="flex items-center gap-1.5">
          <button id="btnMoveUp" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary disabled:opacity-30" ${activeIdx === 0 ? 'disabled' : ''} title="上移">
            <i data-lucide="arrow-up" class="w-3.5 h-3.5"></i>
          </button>
          <button id="btnMoveDown" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary disabled:opacity-30" ${activeIdx === state.shots.length - 1 ? 'disabled' : ''} title="下移">
            <i data-lucide="arrow-down" class="w-3.5 h-3.5"></i>
          </button>
          <button id="btnDeleteShot" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary hover:text-red-500 disabled:opacity-30" ${state.shots.length <= 1 ? 'disabled' : ''} title="删除">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-6">
        <div class="md:col-span-5 space-y-2.5">
          <div class="relative aspect-[3/4] rounded-[20px] overflow-hidden shadow-lg border-2 border-white/90">
            <img src="${shot.image}" alt="${escapeHtml(shot.code)}" class="w-full h-full object-cover" />
            <button id="btnSwapImg" class="absolute bottom-3 right-3 px-3 py-1 rounded-full bg-white/90 hover:bg-white text-[11px] text-ink-primary shadow-sm transition-colors">
              切换候选画面
            </button>
          </div>
        </div>

        <div class="md:col-span-7 space-y-4">
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <label class="text-xs font-medium text-ink-primary">这一镜说的话（口播 / 字幕）</label>
              <span id="charCount" class="font-mono text-[10px] text-ink-muted">${shot.script.length} 字</span>
            </div>
            <textarea id="fieldScript" rows="3" class="w-full bg-white/85 border border-ink-primary/10 focus:border-warm-accent rounded-2xl px-4 py-3 text-sm font-serif text-ink-primary leading-relaxed outline-none resize-none">${escapeHtml(shot.script)}</textarea>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs text-ink-secondary mb-1.5">画面远近</label>
              <select id="fieldShotSize" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3 py-2 text-xs text-ink-primary outline-none">
                ${['微距特写', '近景特写', '近景主视觉', '中景静物', '中景收尾'].map(o => `<option value="${o}" ${shot.shotSize === o ? 'selected' : ''}>${o}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs text-ink-secondary mb-1.5">镜头怎么动</label>
              <select id="fieldCamera" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3 py-2 text-xs text-ink-primary outline-none">
                ${['温柔定格', '慢慢推进', '柔和横移', '轻轻拉远'].map(o => `<option value="${o}" ${shot.cameraMotion === o ? 'selected' : ''}>${o}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label class="text-xs text-ink-secondary">停留时长</label>
                <span id="durReadout" class="font-mono text-xs text-warm-accent">${shot.duration} 秒</span>
              </div>
              <input id="fieldDuration" type="range" min="2" max="8" step="1" value="${shot.duration}" class="w-full mt-2" />
            </div>
            <div>
              <label class="block text-xs text-ink-secondary mb-1.5">转场方式</label>
              <select id="fieldTransition" class="w-full bg-white/85 border border-ink-primary/10 rounded-xl px-3 py-2 text-xs text-ink-primary outline-none">
                ${['软切', '叠化', '自然光过渡', '自然淡出'].map(o => `<option value="${o}" ${shot.transition === o ? 'selected' : ''}>${o}</option>`).join('')}
              </select>
            </div>
          </div>

          <div>
            <label class="block text-xs text-ink-secondary mb-1.5">光线与氛围感觉</label>
            <input id="fieldLighting" type="text" value="${escapeHtml(shot.lighting)}" class="w-full bg-white/85 border border-ink-primary/10 focus:border-warm-accent rounded-xl px-3.5 py-2.5 text-xs text-ink-primary outline-none" />
          </div>

          <!-- Progressive Disclosure for Visual Prompt (PRD Principle 9) -->
          <details class="bg-white/60 rounded-2xl border border-ink-primary/8 px-4 py-2.5">
            <summary class="text-xs text-ink-secondary cursor-pointer select-none">展开高级画面提示词 (Visual Prompt)</summary>
            <textarea id="fieldPrompt" rows="2" class="mt-2.5 w-full bg-white/90 border border-ink-primary/10 rounded-xl px-3 py-2 font-mono text-[11px] text-ink-secondary outline-none resize-none">${escapeHtml(shot.prompt)}</textarea>
          </details>
        </div>
      </div>
    </div>
  `;

  document.getElementById('fieldScript').addEventListener('input', e => {
    shot.script = e.target.value;
    document.getElementById('charCount').textContent = `${shot.script.length} 字`;
    const sub = document.querySelector(`[data-pick-shot="${shot.id}"] .truncate`);
    if (sub) sub.textContent = shot.script;
  });
  document.getElementById('fieldShotSize').addEventListener('change', e => { shot.shotSize = e.target.value; });
  document.getElementById('fieldCamera').addEventListener('change', e => {
    shot.cameraMotion = e.target.value;
    shot.kbClass = shot.cameraMotion.includes('推进') ? 'kb-push' : shot.cameraMotion.includes('拉远') ? 'kb-pull' : shot.cameraMotion.includes('横移') ? 'kb-pan' : 'kb-static';
  });
  document.getElementById('fieldDuration').addEventListener('input', e => {
    shot.duration = parseInt(e.target.value, 10);
    document.getElementById('durReadout').textContent = `${shot.duration} 秒`;
    document.getElementById('editorTotalDur').textContent = `${state.shots.length} 镜 · 共 ${getTotalDuration()}s`;
  });
  document.getElementById('fieldTransition').addEventListener('change', e => { shot.transition = e.target.value; });
  document.getElementById('fieldLighting').addEventListener('input', e => { shot.lighting = e.target.value; });
  document.getElementById('fieldPrompt').addEventListener('input', e => { shot.prompt = e.target.value; });

  document.getElementById('btnSwapImg').addEventListener('click', () => {
    const tmp = shot.image; shot.image = shot.altImage; shot.altImage = tmp;
    renderEditor(true);
    showToast('已切换候选画面');
  });
  document.getElementById('btnMoveUp').addEventListener('click', () => {
    if (activeIdx > 0) {
      const it = state.shots.splice(activeIdx, 1)[0];
      state.shots.splice(activeIdx - 1, 0, it);
      renumberShots(); renderEditor();
    }
  });
  document.getElementById('btnMoveDown').addEventListener('click', () => {
    if (activeIdx < state.shots.length - 1) {
      const it = state.shots.splice(activeIdx, 1)[0];
      state.shots.splice(activeIdx + 1, 0, it);
      renumberShots(); renderEditor();
    }
  });
  document.getElementById('btnDeleteShot').addEventListener('click', () => {
    if (state.shots.length <= 1) return;
    state.shots.splice(activeIdx, 1);
    renumberShots();
    state.activeShotId = state.shots[Math.max(0, activeIdx - 1)].id;
    renderEditor();
  });

  renderCopilot();
  renderIcons();
}

function renderCopilot() {
  const el = document.getElementById('copilotStream');
  el.innerHTML = state.copilotMessages.map(m => `
    <div class="${m.role === 'user' ? 'bg-ink-primary text-white ml-6 rounded-[18px] rounded-tr-sm' : 'bg-white/80 text-ink-primary mr-3 rounded-[18px] rounded-tl-sm border border-ink-primary/6'} px-3.5 py-2.5 whitespace-pre-line">
      ${escapeHtml(m.text)}
    </div>
  `).join('');
  el.scrollTop = el.scrollHeight;
}

export function initEditor(renderAll) {
  document.getElementById('btnAddShot').addEventListener('click', () => {
    const n = state.shots.length + 1;
    const ns = {
      id: 's-' + Date.now(), code: `第 ${n} 镜`, role: '补充画面', duration: 3,
      shotSize: '近景特写', cameraMotion: '慢慢推进', kbClass: 'kb-push', transition: '软切',
      lighting: '自然柔光', script: '留住小店里最温柔的一个瞬间。',
      prompt: 'Warm morning sunlight detail frame in cozy boutique shop.',
      image: ASSETS.florist, altImage: ASSETS.cafe, status: 'planned', progress: 0
    };
    state.shots.push(ns);
    state.activeShotId = ns.id;
    pushVersion(`新增 ${ns.code}`);
    renderEditor(true);
    showToast(`已添加 ${ns.code}`);
  });
  document.getElementById('versionSelect').addEventListener('change', e => {
    const f = state.versions.find(v => v.version === e.target.value);
    if (f) {
      state.storyboardVersion = f.version;
      state.shots = JSON.parse(JSON.stringify(f.shots));
      state.activeShotId = state.shots[0].id;
      renderAll();
      showToast(`已切换到 ${f.version}`);
    }
  });

  function sendCopilot(override = null) {
    const input = document.getElementById('copilotInput');
    const text = (override !== null ? override : input.value).trim();
    if (!text) return;
    input.value = '';
    state.copilotMessages.push({ role: 'user', text });
    const res = applyDirectorInstruction(text);
    state.copilotMessages.push({ role: 'director', text: res.summary });
    renderEditor(true);
    showToast(`导演助手已更新 ${res.shot.code}`);
  }
  document.getElementById('btnSendCopilot').addEventListener('click', () => sendCopilot());
  document.getElementById('copilotInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); sendCopilot(); }
  });
  document.querySelectorAll('.copilot-chip').forEach(btn => {
    btn.addEventListener('click', () => sendCopilot(btn.dataset.copilotCmd));
  });
  document.getElementById('btnEditorProceed').addEventListener('click', openConfirmModal);
}
