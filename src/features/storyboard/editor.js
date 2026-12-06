import { editorState } from './state.js';
import { state } from '../../app/state.js';
import { goToStage, updateRoute, workbenchUrl } from '../../app/router.js';
import './editor.css';
import { ASSETS } from '../../data/assets.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { getTotalDuration, formatTime, getShotRanges, pushVersion, renumberShots } from './model.js';
import { applyDirectorInstruction } from './director.js';
import { openConfirmModal } from '../production/production.js';
import { renderIcons } from '../../shared/icons.js';
import { confirmEditorStoryboard, currentStoryboardDraft, hasSavedStoryboard, refreshCloudStoryboardTools } from '../projects/cloud.js';
import { openCloudVideos } from '../production/cloud-video.js';
import { initEditorPanes } from './pane-navigation.js';
import { copilotMessages } from '../creation/history.js';
import { creators, sendCreationMessage, writers } from '../creation/operations.js';
import { sceneTitle } from '../creation/views.js';

export function renderEditor(flash = false) {
  refreshCloudStoryboardTools();
  const archive = Boolean(state.creationFlow?.archive);
  const cloud = state.cloudProject;
  const draft = Boolean(cloud?.draftArtifact);
  const newestDraft = cloud && currentStoryboardDraft(state.creationFlow?.project);
  const hasNewDraft = newestDraft && newestDraft.id !== cloud.draftArtifact;
  const readOnly = Boolean(cloud && !writers.has(cloud.role));
  document.getElementById('btnAddShot').hidden = archive || readOnly;
  document.getElementById('btnAddShot').disabled = Boolean(cloud?.busy);
  const proceed = document.getElementById('btnEditorProceed');
  const actionHost = document.getElementById(cloud ? 'cloudStoryboardTools' : 'editorActions');
  if (proceed.parentElement !== actionHost) actionHost.append(proceed);
  proceed.classList.toggle('ml-auto', Boolean(cloud));
  proceed.textContent = hasNewDraft ? '打开新版分镜' : draft ? '确认分镜' : archive || cloud ? '看成片' : '确认脚本';
  proceed.disabled = Boolean(cloud?.busy || (draft && (readOnly || state.creationFlow?.busy)));
  const activeIdx = Math.max(0, editorState.shots.findIndex(shot => shot.id === editorState.activeShotId));
  const shot = editorState.shots[activeIdx];
  if (!shot) return;
  editorState.activeShotId = shot.id;
  document.getElementById('editorTotalDur').textContent = `${editorState.shots.length} 镜 · 共 ${getTotalDuration()}s`;

  const verSel = document.getElementById('versionSelect');
  verSel.disabled = Boolean(cloud?.busy);
  verSel.innerHTML = editorState.versions.map(v => `
    <option value="${v.version}" ${v.version === editorState.storyboardVersion ? 'selected' : ''}>${escapeHtml(v.label)}</option>
  `).join('');

  const list = document.getElementById('editorShotList');
  const ranges = getShotRanges();
  const seenImages = new Set();
  const repeatedImages = new Set();
  for (const {image} of ranges) {
    if (seenImages.has(image)) repeatedImages.add(image);
    seenImages.add(image);
  }
  list.innerHTML = ranges.map(item => `
    <button type="button" data-pick-shot="${escapeHtml(item.id)}" aria-pressed="${item.id === shot.id}"
      class="editor-shot-chip flex w-full shrink-0 items-center gap-2.5 rounded-2xl p-2 text-left">
      ${item.image && !repeatedImages.has(item.image) ? `<img src="${item.image}" alt="" class="h-12 w-9 shrink-0 rounded-lg object-cover" />` : ''}
      <span class="min-w-0 flex-1">
        <span class="flex flex-wrap items-center justify-between gap-x-1">
          <span class="text-xs font-medium">${escapeHtml(item.code)}</span>
          <span data-shot-start class="editor-chip-meta font-mono text-[10px]">${formatTime(item.start)}</span>
        </span>
        <span class="mt-1 block truncate text-sm font-medium">${escapeHtml(sceneTitle(item.role) || '未命名镜头')}</span>
        <span class="editor-chip-meta mt-0.5 flex items-baseline gap-1.5 text-[11px]">
          <span data-shot-duration class="shrink-0">${item.duration}s</span>
          <span data-shot-script class="truncate">${escapeHtml(item.script || '无口播')}</span>
        </span>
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

  const preview = document.getElementById('editorPreview');
  preview.querySelector('video')?.pause();
  preview.innerHTML = `
    <div class="flex min-w-0 items-center justify-between gap-1 pb-2 lg:hidden">
      <button type="button" data-editor-pane="0" class="editor-quiet-button shrink-0 lg:hidden">对话</button>
      <select data-editor-shot-select aria-label="当前分镜，选择其他镜头" class="min-w-0 max-w-full truncate bg-transparent text-center text-sm text-ink-primary lg:hidden">
        ${editorState.shots.map((item, index) => `
          <option value="${escapeHtml(item.id)}" ${item.id === shot.id ? 'selected' : ''}>第 ${index + 1} 镜${archive ? ` · ${escapeHtml(item.role)}` : ` / ${editorState.shots.length}`}</option>
        `).join('')}
      </select>
      <button type="button" data-editor-pane="2" class="editor-quiet-button shrink-0 lg:hidden">参数</button>
    </div>
    <div class="editor-preview-heading">
      <h3>${escapeHtml(sceneTitle(shot.role) || shot.code)}</h3>
      <span>${shot.duration} 秒</span>
    </div>
    <div class="editor-preview-frame relative overflow-hidden rounded-[20px] shadow-lg">
      <img src="${escapeHtml(shot.image)}" alt="${escapeHtml(shot.code)}${archive ? '分镜参考图' : ''}" draggable="false" class="w-full h-full object-cover" />
      ${archive ? `<video hidden controls playsinline preload="none" class="h-full w-full object-contain" aria-label="播放${escapeHtml(shot.code)}：${escapeHtml(shot.role)}" poster="${escapeHtml(shot.poster)}" src="${escapeHtml(shot.video)}"></video>` :
        '<button id="btnSwapImg" type="button" class="floating-pill absolute bottom-3 right-3 px-3 py-2 text-xs">切换候选画面</button>'}
    </div>
    <p class="mt-2 text-sm text-ink-secondary line-clamp-2" id="editorPreviewScript">${escapeHtml(archive && shot.subtitle ? '字幕 · ' + shot.subtitle : shot.script || '无口播')}</p>
    ${archive ? `<div class="mt-2 flex flex-wrap gap-2">
      <button type="button" id="archiveShotToggle" class="floating-pill px-3 py-2 text-xs">播放单镜</button>
      <a href="${escapeHtml(shot.video)}" download class="floating-pill px-3 py-2 text-xs">下载此镜 MP4</a>
    </div>` : cloud && !draft ? `<div class="mt-2">
      <button type="button" id="btnShotKeyframe" class="floating-pill px-3 py-2 text-xs">镜头关键帧</button>
    </div>` : ''}
  `;

  const body = document.getElementById('manualEditorBody');
  document.getElementById('editorDesktopHeading').replaceChildren();
  if (archive) {
    renderArchivedShot(body, shot);
    renderCopilot();
    renderIcons();
    return;
  }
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
          <button id="btnMoveDown" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary disabled:opacity-30" ${activeIdx === editorState.shots.length - 1 ? 'disabled' : ''} title="下移分镜" aria-label="下移分镜">
            <i data-lucide="arrow-down" class="w-3.5 h-3.5"></i>
          </button>
          <button id="btnDeleteShot" class="w-8 h-8 rounded-full bg-white/80 hover:bg-white border border-ink-primary/10 flex items-center justify-center text-ink-secondary hover:text-red-500 disabled:opacity-30" ${editorState.shots.length <= 1 ? 'disabled' : ''} title="删除分镜" aria-label="删除分镜">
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

  if (readOnly || cloud?.busy) {
    for (const control of body.querySelectorAll('input, textarea, select, button')) control.disabled = true;
    document.getElementById('btnSwapImg').disabled = true;
  }
  document.getElementById('btnShotKeyframe')?.addEventListener('click', () => {
    openCloudVideos({kind: 'images', shotId: shot.id});
  });

  document.getElementById('fieldScript').addEventListener('input', e => {
    shot.script = e.target.value;
    document.getElementById('charCount').textContent = `${shot.script.length} 字`;
    document.getElementById('editorPreviewScript').textContent = shot.script || '无口播';
    selected.querySelector('[data-shot-script]').textContent = shot.script || '无口播';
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
    document.getElementById('editorTotalDur').textContent = `${editorState.shots.length} 镜 · 共 ${getTotalDuration()}s`;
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
      const it = editorState.shots.splice(activeIdx, 1)[0];
      editorState.shots.splice(activeIdx - 1, 0, it);
      renumberShots(); renderEditor();
    }
  });
  document.getElementById('btnMoveDown').addEventListener('click', () => {
    if (activeIdx < editorState.shots.length - 1) {
      const it = editorState.shots.splice(activeIdx, 1)[0];
      editorState.shots.splice(activeIdx + 1, 0, it);
      renumberShots(); renderEditor();
    }
  });
  document.getElementById('btnDeleteShot').addEventListener('click', () => {
    if (editorState.shots.length <= 1) return;
    editorState.shots.splice(activeIdx, 1);
    renumberShots();
    editorState.activeShotId = editorState.shots[Math.max(0, activeIdx - 1)].id;
    renderEditor();
  });

  renderCopilot();
  renderIcons();
}

function renderArchivedShot(body, shot) {
  body.innerHTML = `
    <div class="space-y-4">
      <div id="editorShotHeading" class="border-b border-ink-primary/8 pb-3">
        <div class="text-[11px] text-warm-accent">${escapeHtml(shot.code)} · ${escapeHtml(shot.role)}</div>
        <h2 class="font-serif text-xl text-ink-primary mt-0.5">已保存的镜头参数</h2>
      </div>
      <dl class="space-y-2 text-sm text-ink-secondary">
        <div><dt class="inline font-medium text-ink-primary">画面远近</dt><dd class="inline ml-2">${escapeHtml(shot.shotSize)}</dd></div>
        <div><dt class="inline font-medium text-ink-primary">镜头动作</dt><dd class="inline ml-2">${escapeHtml(shot.cameraMotion)}</dd></div>
        <div><dt class="inline font-medium text-ink-primary">光线</dt><dd class="inline ml-2">${escapeHtml(shot.lighting)}</dd></div>
      </dl>
      ${[['关键帧提示词', shot.image_prompt], ['视频提示词', shot.video_prompt]].map(([label, prompt]) => `
        <details class="bg-white/60 rounded-2xl border border-ink-primary/8 px-3 py-2.5">
          <summary class="cursor-pointer text-sm">展开${label}</summary>
          <p class="mt-2 whitespace-pre-wrap break-words text-sm text-ink-secondary">${escapeHtml(prompt)}</p>
          <button type="button" class="editor-quiet-button" data-archive-copy>复制${label}</button>
        </details>`).join('')}
    </div>`;
  placeShotHeading();
  body.querySelectorAll('[data-archive-copy]').forEach(control => control.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(control.previousElementSibling.textContent);
      showToast('提示词已复制');
    } catch { showToast('无法自动复制，可以选中文字后复制。'); }
  }));
  const preview = document.getElementById('editorPreview');
  const image = preview.querySelector('.editor-preview-frame img');
  const clip = preview.querySelector('video');
  const toggle = document.getElementById('archiveShotToggle');
  toggle.addEventListener('click', () => {
    const playingClip = clip.hidden;
    clip.hidden = !playingClip;
    image.hidden = playingClip;
    toggle.textContent = playingClip ? '查看参考图' : '播放单镜';
    if (playingClip) clip.play().catch(error => {
      if (clip.isConnected && !clip.hidden && error.name !== 'AbortError') showToast('片段加载失败，请重试。');
    });
    else clip.pause();
  });
}

function renderCopilot() {
  const el = document.getElementById('copilotStream');
  const flow = state.creationFlow;
  const unified = flow?.project?.director_chat || flow?.archive;
  document.querySelector('.editor-chat-composer').hidden = Boolean(flow?.archive);
  const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 4;
  const messages = unified ? copilotMessages(flow) : editorState.copilotMessages;
  if (unified && !messages.length) messages.push({role: 'director', text: '我在。你想先看看这一镜的画面，还是听听口播？'});
  const disabled = Boolean(state.cloudProject?.busy || (unified && (!creators.has(flow.project.role) || flow.busy || flow.generation?.checkUntil ||
    flow.project.records.some(item => item.status === 'generating'))));
  for (const button of document.querySelectorAll('#btnSendCopilot, .copilot-chip')) button.disabled = disabled;
  const target = document.getElementById('copilotTarget');
  target.hidden = !unified;
  if (unified) target.textContent = editorState.shots.find(shot => shot.id === editorState.activeShotId)?.code ?? '';
  const html = messages.map(message => message.role === 'user' ? `
    <div class="flex justify-end">
      <div class="max-w-lg milk-pill rounded-[22px] rounded-tr-md px-5 py-3.5 text-sm text-ink-primary leading-relaxed whitespace-pre-line break-words">${escapeHtml(message.text)}</div>
    </div>
  ` : `
    <article class="director-reply text-sm text-ink-primary leading-relaxed">
      <p class="director-byline">小店导演</p>
      <p class="whitespace-pre-line break-words">${escapeHtml(message.text)}</p>
      ${message.artifact && !flow?.archive ? `<button type="button" class="editor-quiet-button" data-copilot-artifact="${escapeHtml(message.artifact)}">查看成果</button>` : ''}
    </article>
  `).join('');
  if (el.copilotHtml !== html) {
    el.innerHTML = html;
    el.copilotHtml = html;
    if (atEnd) el.scrollTop = el.scrollHeight;
  }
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
  initEditorPanes(panes, mobile);

  function selectShot(id) {
    if (!id || id === editorState.activeShotId) return;
    editorState.activeShotId = id;
    if (!mobile.matches) document.getElementById('manualEditorBody').closest('.editor-parameters').scrollTop = 0;
    renderEditor();
  }

  function stepShot(direction) {
    const index = editorState.shots.findIndex(shot => shot.id === editorState.activeShotId);
    const count = editorState.shots.length;
    if (count < 2) return;
    selectShot(editorState.shots[(index + direction + count) % count].id);
  }

  layout.addEventListener('click', event => {
    const shot = event.target.closest('[data-pick-shot]');
    if (shot) selectShot(shot.dataset.pickShot);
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

  let gesture;
  preview.addEventListener('touchstart', event => {
    gesture = null;
    if (!mobile.matches || event.touches.length !== 1 || !event.target.closest('.editor-preview-frame') ||
        event.target.closest('button, video')) return;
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
    const n = editorState.shots.length + 1;
    const ns = {
      id: 's-' + Date.now(), code: `第 ${n} 镜`, role: '补充画面', duration: 3,
      shotSize: '近景特写', cameraMotion: '慢慢推进', kbClass: 'kb-push', transition: '软切',
      lighting: '自然柔光', script: '留住小店里最温柔的一个瞬间。',
      prompt: 'Warm morning sunlight detail frame in cozy boutique shop.',
      image: ASSETS.florist, altImage: ASSETS.cafe, status: 'planned', progress: 0
    };
    editorState.shots.push(ns);
    editorState.activeShotId = ns.id;
    pushVersion(`新增 ${ns.code}`);
    renderEditor(true);
    showToast(`已添加 ${ns.code}`);
  });
  document.getElementById('versionSelect').addEventListener('change', e => {
    const f = editorState.versions.find(v => v.version === e.target.value);
    if (f) {
      editorState.storyboardVersion = f.version;
      editorState.shots = JSON.parse(JSON.stringify(f.shots));
      editorState.activeShotId = editorState.shots[0].id;
      renderAll();
      showToast(`已切换到 ${f.version}`);
    }
  });

  async function sendCopilot(override = null) {
    const input = document.getElementById('copilotInput');
    const text = (override !== null ? override : input.value).trim();
    if (!text || state.creationFlow?.archive) return;
    const flow = state.creationFlow;
    if (flow?.project?.director_chat) {
      if (document.getElementById('btnSendCopilot').disabled) return;
      const record = await sendCreationMessage(text, renderAll, {shotId: editorState.activeShotId});
      if (state.creationFlow !== flow) return;
      if (!record && !flow.generation?.uncertain) {
        if (flow.error) showToast(flow.error);
        return;
      }
      if (!override && input.value.trim() === text) input.value = '';
      const stream = document.getElementById('copilotStream');
      stream.scrollTop = stream.scrollHeight;
      return;
    }
    if (state.cloudProject) {
      goToStage('chat', state.cloudProject.id);
      showToast('请在项目对话里继续和导演讨论。');
      return;
    }
    input.value = '';
    editorState.copilotMessages.push({ role: 'user', text });
    const res = applyDirectorInstruction(text);
    editorState.copilotMessages.push({ role: 'director', text: res.summary });
    renderEditor(true);
    const stream = document.getElementById('copilotStream');
    stream.scrollTop = stream.scrollHeight;
    showToast(`导演助手已更新 ${res.shot.code}`);
  }
  document.getElementById('copilotStream').addEventListener('click', event => {
    const button = event.target.closest('[data-copilot-artifact]');
    const flow = state.creationFlow;
    if (!button || !flow?.project?.director_chat) return;
    flow.selected = button.dataset.copilotArtifact;
    flow.reading = true;
    flow.readingTalk = false;
    flow.edit = false;
    flow.promptEdit = null;
    goToStage('chat', flow.project.id);
    document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
  });
  document.getElementById('btnSendCopilot').addEventListener('click', () => sendCopilot());
  document.getElementById('copilotInput').addEventListener('keydown', e => {
    if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter') { e.preventDefault(); sendCopilot(); }
  });
  document.querySelectorAll('.copilot-chip').forEach(btn => {
    btn.addEventListener('click', () => sendCopilot(btn.dataset.copilotCmd));
  });
  document.getElementById('btnEditorProceed').addEventListener('click', () => {
    const cloud = state.cloudProject;
    const newestDraft = cloud && currentStoryboardDraft(state.creationFlow?.project);
    if (state.creationFlow?.archive) goToStage('production');
    else if (newestDraft && newestDraft.id !== cloud.draftArtifact) {
      updateRoute(workbenchUrl({project: cloud.id, stage: 'editor', draft: newestDraft.id}));
    } else if (cloud?.draftArtifact) void confirmEditorStoryboard(renderAll);
    else if (cloud) {
      if (hasSavedStoryboard()) goToStage('production');
      else showToast('请先保存分镜，再看成片。');
    }
    else openConfirmModal();
  });
}
