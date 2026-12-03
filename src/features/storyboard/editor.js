import { ASSETS } from '../../data/assets.js';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { getTotalDuration, formatTime, getShotRanges, pushVersion, renumberShots } from './model.js';
import { applyDirectorInstruction } from './director.js';
import { openConfirmModal } from '../production/production.js';
import { renderIcons } from '../../shared/icons.js';
import { refreshCloudStoryboardTools } from '../projects/cloud.js';

export function renderEditor(flash = false) {
  refreshCloudStoryboardTools();
  const activeIdx = Math.max(0, state.shots.findIndex(shot => shot.id === state.activeShotId));
  const shot = state.shots[activeIdx];
  if (!shot) return;
  state.activeShotId = shot.id;
  document.getElementById('editorTotalDur').textContent = `${state.shots.length} 镜 · 共 ${getTotalDuration()}s`;

  const verSel = document.getElementById('versionSelect');
  verSel.innerHTML = state.versions.map(v => `
    <option value="${v.version}" ${v.version === state.storyboardVersion ? 'selected' : ''}>${escapeHtml(v.label)}</option>
  `).join('');

  const list = document.getElementById('editorShotList');
  list.innerHTML = getShotRanges().map(item => `
    <button type="button" data-pick-shot="${escapeHtml(item.id)}" aria-pressed="${item.id === shot.id}"
      class="editor-shot-chip flex w-full shrink-0 items-center gap-2.5 rounded-2xl p-2 text-left">
      <img src="${item.image}" alt="" class="h-12 w-9 shrink-0 rounded-lg object-cover" />
      <span class="min-w-0 flex-1">
        <span class="flex flex-wrap items-center justify-between gap-x-1">
          <span class="text-xs font-medium">${escapeHtml(item.code)}</span>
          <span data-shot-start class="font-mono text-[10px] text-ink-muted">${formatTime(item.start)}</span>
        </span>
        <span data-shot-script class="mt-1 block truncate text-xs text-ink-secondary">${escapeHtml(item.script)}</span>
        <span data-shot-duration class="mt-0.5 block text-[11px] text-ink-muted">${item.duration}s</span>
      </span>
    </button>
  `).join('');
  const selected = list.children[activeIdx];
  if (list.clientHeight) {
    const offset = selected.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0) list.scrollTop += offset;
    else if (offset + selected.offsetHeight > list.clientHeight) {
      list.scrollTop += offset + selected.offsetHeight - list.clientHeight;
    }
  }

  document.getElementById('editorPreview').innerHTML = `
    <div class="flex min-w-0 items-center justify-between gap-1 pb-2 lg:hidden">
      <button type="button" data-editor-pane="0" class="editor-quiet-button shrink-0 lg:hidden">对话</button>
      <select data-editor-shot-select aria-label="当前分镜，选择其他镜头" class="min-w-0 max-w-full truncate bg-transparent text-center text-sm text-ink-primary lg:hidden">
        ${state.shots.map((item, index) => `
          <option value="${escapeHtml(item.id)}" ${item.id === shot.id ? 'selected' : ''}>第 ${index + 1} 镜 / ${state.shots.length}</option>
        `).join('')}
      </select>
      <button type="button" data-editor-pane="2" class="editor-quiet-button shrink-0 lg:hidden">参数</button>
    </div>
    <div class="editor-preview-frame relative overflow-hidden rounded-[20px] shadow-lg">
      <img src="${shot.image}" alt="${escapeHtml(shot.code)}" draggable="false" class="w-full h-full object-cover" />
      <button id="btnSwapImg" type="button" class="floating-pill absolute bottom-3 right-3 px-3 py-2 text-xs">切换候选画面</button>
    </div>
    <p class="mt-2 text-sm text-ink-secondary line-clamp-2" id="editorPreviewScript">${escapeHtml(shot.script)}</p>
  `;

  const body = document.getElementById('manualEditorBody');
  document.getElementById('editorDesktopHeading').replaceChildren();
  body.innerHTML = `
    <div class="space-y-5 ${flash ? 'update-flash rounded-[20px] p-1' : ''}">
      <div id="editorShotHeading" class="flex flex-wrap items-center justify-between gap-2 border-b border-ink-primary/8 pb-4">
        <div>
          <div class="text-[11px] text-warm-accent">${escapeHtml(shot.code)} · ${escapeHtml(shot.role)}</div>
          <h2 class="font-serif text-xl text-ink-primary font-normal mt-0.5">手动修改分镜与口播</h2>
        </div>
        <div class="flex items-center gap-1.5">
          <button id="btnMoveUp" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary disabled:opacity-30" ${activeIdx === 0 ? 'disabled' : ''} title="上移分镜" aria-label="上移分镜">
            <i data-lucide="arrow-up" class="w-3.5 h-3.5"></i>
          </button>
          <button id="btnMoveDown" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary disabled:opacity-30" ${activeIdx === state.shots.length - 1 ? 'disabled' : ''} title="下移分镜" aria-label="下移分镜">
            <i data-lucide="arrow-down" class="w-3.5 h-3.5"></i>
          </button>
          <button id="btnDeleteShot" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary hover:text-red-500 disabled:opacity-30" ${state.shots.length <= 1 ? 'disabled' : ''} title="删除分镜" aria-label="删除分镜">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </div>

      <div class="space-y-4">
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
            <label class="mt-2 block text-[11px] text-ink-secondary">关键帧提示词
              <textarea id="fieldImagePrompt" rows="2" maxlength="2500" class="tool-input bg-white/80">${escapeHtml(shot.image_prompt ?? '')}</textarea>
            </label>
            <label class="mt-2 block text-[11px] text-ink-secondary">视频提示词
              <textarea id="fieldVideoPrompt" rows="2" maxlength="2500" class="tool-input bg-white/80">${escapeHtml(shot.video_prompt ?? '')}</textarea>
            </label>
          </details>
      </div>
    </div>
  `;

  placeShotHeading();

  document.getElementById('fieldScript').addEventListener('input', e => {
    shot.script = e.target.value;
    document.getElementById('charCount').textContent = `${shot.script.length} 字`;
    document.getElementById('editorPreviewScript').textContent = shot.script;
    selected.querySelector('[data-shot-script]').textContent = shot.script;
  });
  document.getElementById('fieldShotSize').addEventListener('change', e => { shot.shotSize = e.target.value; });
  document.getElementById('fieldCamera').addEventListener('change', e => {
    shot.cameraMotion = e.target.value;
    shot.kbClass = shot.cameraMotion.includes('推进') ? 'kb-push' : shot.cameraMotion.includes('拉远') ? 'kb-pull' : shot.cameraMotion.includes('横移') ? 'kb-pan' : 'kb-static';
  });
  document.getElementById('fieldDuration').addEventListener('input', e => {
    shot.duration = parseInt(e.target.value, 10);
    selected.querySelector('[data-shot-duration]').textContent = `${shot.duration}s`;
    getShotRanges().forEach((item, index) => {
      list.children[index].querySelector('[data-shot-start]').textContent = formatTime(item.start);
    });
    document.getElementById('durReadout').textContent = `${shot.duration} 秒`;
    document.getElementById('editorTotalDur').textContent = `${state.shots.length} 镜 · 共 ${getTotalDuration()}s`;
  });
  document.getElementById('fieldTransition').addEventListener('change', e => { shot.transition = e.target.value; });
  document.getElementById('fieldLighting').addEventListener('input', e => { shot.lighting = e.target.value; });
  document.getElementById('fieldImagePrompt').addEventListener('input', e => { shot.image_prompt = e.target.value; });
  document.getElementById('fieldVideoPrompt').addEventListener('input', e => { shot.video_prompt = e.target.value; });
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
  el.innerHTML = state.copilotMessages.map(message => message.role === 'user' ? `
    <div class="flex justify-end">
      <div class="max-w-lg milk-pill rounded-[22px] rounded-tr-md px-5 py-3.5 text-sm text-ink-primary leading-relaxed whitespace-pre-line break-words">${escapeHtml(message.text)}</div>
    </div>
  ` : `
    <article class="director-reply text-sm text-ink-primary leading-relaxed">
      <p class="director-byline">小店导演</p>
      <p class="whitespace-pre-line break-words">${escapeHtml(message.text)}</p>
    </article>
  `).join('');
  if (!mobileEditor.matches) el.scrollTop = el.scrollHeight;
}

const mobileEditor = matchMedia('(max-width: 1023px)');

function placeShotHeading() {
  const heading = document.getElementById('editorShotHeading');
  if (!heading) return;
  if (mobileEditor.matches) document.getElementById('manualEditorBody').firstElementChild.prepend(heading);
  else document.getElementById('editorDesktopHeading').replaceChildren(heading);
}

function initEditorNavigation() {
  const panes = document.getElementById('editorPanes');
  const panels = [...panes.querySelectorAll('.editor-pane')];
  const preview = document.getElementById('editorPreview');
  const layout = panes.closest('.editor-layout');
  const mobile = mobileEditor;
  const actions = document.getElementById('editorActions');

  function placeActions() {
    const destination = mobile.matches ? 'editorMobileActions' : 'editorDesktopActions';
    document.getElementById(destination).append(actions);
    const addButton = document.getElementById('btnAddShot');
    if (mobile.matches) actions.prepend(addButton);
    else document.getElementById('editorDesktopAdd').append(addButton);
    placeShotHeading();
  }

  placeActions();
  mobile.addEventListener('change', placeActions);
  let activePane = 1;
  let paneWidth;

  function scrollToPane(index, behavior = 'auto') {
    if (!mobile.matches || !panes.clientWidth) return;
    panes.scrollTo({ left: index * panes.clientWidth, behavior });
  }

  function fitPane() {
    if (!mobile.matches || !panes.clientWidth) return;
    panes.style.setProperty('--editor-pane-height', `${panels[activePane].offsetHeight}px`);
    if (paneWidth !== panes.clientWidth) {
      paneWidth = panes.clientWidth;
      scrollToPane(activePane);
    }
  }

  function selectShot(id) {
    if (!id || id === state.activeShotId) return;
    state.activeShotId = id;
    if (!mobile.matches) document.getElementById('manualEditorBody').closest('.editor-parameters').scrollTop = 0;
    renderEditor();
  }

  function stepShot(direction) {
    const index = state.shots.findIndex(shot => shot.id === state.activeShotId);
    const count = state.shots.length;
    if (count < 2) return;
    selectShot(state.shots[(index + direction + count) % count].id);
  }

  layout.addEventListener('click', event => {
    const shot = event.target.closest('[data-pick-shot]');
    if (shot) selectShot(shot.dataset.pickShot);
    const tab = event.target.closest('[data-editor-pane]');
    if (tab) scrollToPane(Number(tab.dataset.editorPane),
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  });

  layout.addEventListener('change', event => {
    if (event.target.matches('[data-editor-shot-select]')) {
      selectShot(event.target.value);
      requestAnimationFrame(() => {
        const select = preview.querySelector('[data-editor-shot-select]');
        const control = select.nextElementSibling?.matches('.select-trigger') ? select.nextElementSibling : select;
        control.focus({ preventScroll: true });
      });
    }
  });

  panes.addEventListener('scroll', () => {
    if (!mobile.matches || !panes.clientWidth) return;
    activePane = Math.max(0, Math.min(panels.length - 1, Math.round(panes.scrollLeft / panes.clientWidth)));
    fitPane();
  }, { passive: true });

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(fitPane);
    observer.observe(panes);
    panels.forEach(panel => observer.observe(panel));
  } else {
    window.addEventListener('resize', fitPane);
  }

  let gesture;
  preview.addEventListener('touchstart', event => {
    gesture = null;
    if (!mobile.matches || event.touches.length !== 1 || !event.target.closest('.editor-preview-frame') ||
        event.target.closest('button')) return;
    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null };
  }, { passive: true });

  preview.addEventListener('touchmove', event => {
    if (!gesture) return;
    if (event.touches.length !== 1) {
      gesture = null;
      return;
    }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - gesture.x);
    const dy = Math.abs(touch.clientY - gesture.y);
    if (!gesture.axis && Math.max(dx, dy) >= 10) {
      if (dy > dx * 1.2) gesture.axis = 'vertical';
      else if (dx > dy * 1.2) gesture.axis = 'horizontal';
    }
    if (gesture.axis === 'vertical' && event.cancelable) event.preventDefault();
  }, { passive: false });

  preview.addEventListener('touchcancel', () => { gesture = null; });
  preview.addEventListener('touchend', event => {
    if (!gesture) return;
    const start = gesture;
    gesture = null;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
    if (!touch || start.axis === 'horizontal') return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dy) >= 36 && Math.abs(dy) > Math.abs(dx) * 1.2) stepShot(dy < 0 ? 1 : -1);
  }, { passive: true });
}

export function initEditor(renderAll) {
  initEditorNavigation();
  const manual = document.getElementById('manualEditorBody');
  manual.addEventListener('input', refreshCloudStoryboardTools);
  manual.addEventListener('change', refreshCloudStoryboardTools);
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
    if (mobileEditor.matches) input.scrollIntoView({block: 'nearest'});
    showToast(`导演助手已更新 ${res.shot.code}`);
  }
  document.getElementById('btnSendCopilot').addEventListener('click', () => sendCopilot());
  document.getElementById('copilotInput').addEventListener('keydown', e => {
    if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter') { e.preventDefault(); sendCopilot(); }
  });
  document.querySelectorAll('.copilot-chip').forEach(btn => {
    btn.addEventListener('click', () => sendCopilot(btn.dataset.copilotCmd));
  });
  document.getElementById('btnEditorProceed').addEventListener('click', openConfirmModal);
}
