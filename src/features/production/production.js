import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { getTotalDuration, getEstimatedCost, formatTime, getShotRanges } from '../storyboard/model.js';
import { toggleAmbientSound } from './audio.js';
import { exportPackage } from './export.js';
import { initGearScrubber, renderGearTicks, updateMonitor } from './timeline.js';
import { openCloudVideos } from './cloud-video.js';
import { renderIcons } from '../../shared/icons.js';

export function renderProduction() {
  const ranges = getShotRanges();
  const totalDur = getTotalDuration();

  document.getElementById('prodProjectTitle').textContent = state.projectTitle;
  document.getElementById('prodCostPill').textContent = `预计 ¥${getEstimatedCost()}`;
  const statusMap = {
    idle: '确认预算后开始生成',
    running: '正在逐镜渲染中...',
    awaiting_review: '✓ 成片已合成，等待审片',
    approved: '✓ 已审核通过，可导出'
  };
  document.getElementById('prodStatusLabel').textContent = statusMap[state.production.status] || '就绪';

  const mainBtn = document.getElementById('btnStartOrApprove');
  if (state.production.status === 'awaiting_review') mainBtn.textContent = '审核通过并锁定成片';
  else if (state.production.status === 'approved') mainBtn.textContent = '✓ 已锁定成片（可重新生成）';
  else mainBtn.textContent = '确认并开始生成视频';

  if (state.cloudProject) {
    document.getElementById('prodCostPill').textContent = '每镜占用 1 次额度';
    document.getElementById('prodStatusLabel').textContent = '从已保存的分镜生成 AI 镜头';
    mainBtn.textContent = 'AI 镜头生成与记录';
  }

  const list = document.getElementById('prodShotList');
  list.innerHTML = ranges.map(s => {
    const badge = s.status === 'selected' ? '已完成' : s.status === 'processing' ? `生成中 ${s.progress}%` : '待生成';
    const badgeCls = s.status === 'selected' ? 'text-warm-sage bg-warm-sage/12' : s.status === 'processing' ? 'text-warm-accent bg-warm-accent/12' : 'text-ink-muted bg-ink-primary/5';
    return `
      <div data-prod-jump="${s.id}" class="cursor-pointer bg-white/75 hover:bg-white rounded-xl p-2 border border-ink-primary/6 transition-colors flex items-center gap-2.5">
        <img src="${s.image}" alt="${escapeHtml(s.code)}" class="w-8 h-10 object-cover rounded-lg shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-xs font-medium text-ink-primary">${escapeHtml(s.code)} · ${s.duration}s</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] px-2 py-0.5 rounded-full ${badgeCls}">${badge}</span>
              ${s.status === 'selected' ? `<button data-retry-shot="${s.id}" class="text-[10px] text-ink-muted hover:text-warm-accent underline" title="重试这一镜">重试</button>` : ''}
            </div>
          </div>
          <div class="text-[11px] text-ink-secondary truncate mt-0.5">${escapeHtml(s.script)}</div>
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('[data-prod-jump]').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.dataset.retryShot) return;
      const r = ranges.find(x => x.id === el.dataset.prodJump);
      if (r) { state.production.currentTime = r.start + 0.05; updateMonitor(); }
    });
  });

  list.querySelectorAll('[data-retry-shot]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const s = state.shots.find(x => x.id === btn.dataset.retryShot);
      if (!s) return;
      const tmp = s.image; s.image = s.altImage; s.altImage = tmp;
      renderProduction();
      showToast(`${s.code} 已重新生成并更新画面`);
    });
  });

  // QC Checklist
  const qcOk = state.production.qcPassed;
  const qcBadge = document.getElementById('qcBadge');
  qcBadge.textContent = qcOk ? '自动质检通过' : '待运行';
  qcBadge.className = `text-[10px] font-mono px-2.5 py-0.5 rounded-full ${qcOk ? 'bg-warm-sage/15 text-warm-sage' : 'bg-ink-primary/5 text-ink-secondary'}`;

  const qcItems = [
    { label: '无黑屏 / 丢帧', ok: qcOk, txt: qcOk ? '通过' : '待检' },
    { label: '音画与字幕同步', ok: qcOk, txt: qcOk ? '通过' : '待检' },
    { label: '9:16 画幅时长', ok: qcOk, txt: qcOk ? `${totalDur}s` : '待检' },
    { label: '店面细节一致', ok: state.production.status === 'approved', txt: state.production.status === 'approved' ? '已复核' : '待复核' }
  ];
  document.getElementById('qcList').innerHTML = qcItems.map(q => `
    <div class="bg-white/70 rounded-xl px-2.5 py-2 border border-ink-primary/6 flex items-center justify-between gap-1.5">
      <span class="text-ink-secondary truncate">${escapeHtml(q.label)}</span>
      <span class="font-mono text-[10px] shrink-0 ${q.ok ? 'text-warm-sage' : 'text-warm-accent'}">${escapeHtml(q.txt)}</span>
    </div>
  `).join('');

  const track = document.getElementById('edlTrack');
  track.innerHTML = ranges.map((r, i) => {
    const pct = totalDur > 0 ? (r.duration / totalDur) * 100 : 25;
    return `
      <button data-scrub="${r.start}" data-scrub-id="${r.id}" style="height:${pct}%" class="w-full bg-white/80 hover:bg-white rounded-[10px] px-0.5 flex flex-col items-center justify-center text-center overflow-hidden border border-ink-primary/8 transition-all">
        <span class="text-[9px] font-mono font-medium text-ink-primary leading-tight">S${i + 1}</span>
        <span class="text-[8px] font-mono text-ink-muted leading-tight">${r.duration}s</span>
      </button>
    `;
  }).join('') + `<div id="edlPlayhead" class="absolute left-0.5 right-0.5 h-[2px] rounded-full bg-warm-accent shadow-[0_0_6px_rgba(196,132,92,0.75)] pointer-events-none transition-all duration-100" style="top:0%"></div>`;

  track.querySelectorAll('[data-scrub]').forEach(b => {
    b.addEventListener('click', () => {
      state.production.currentTime = parseFloat(b.dataset.scrub) + 0.05;
      playGearTick(true);
      updateMonitor();
    });
  });

  renderGearTicks(totalDur, ranges);
  updateMonitor();
  requestAnimationFrame(() => updateMonitor());
}

function startProductionRun(renderAll) {
  state.stage = 'production';
  state.production.status = 'running';
  state.production.qcPassed = false;
  stopPlayback();
  state.budgetUsed = Math.min(100, state.budgetUsed + getEstimatedCost());
  state.shots.forEach(s => { s.status = 'planned'; s.progress = 0; });
  renderAll();

  const ov = document.getElementById('monitorGenOverlay');
  ov.classList.remove('hidden');

  let idx = 0;
  clearInterval(state.production.prodTimer);
  state.production.prodTimer = setInterval(() => {
    if (idx >= state.shots.length) {
      clearInterval(state.production.prodTimer);
      document.getElementById('monitorGenTitle').textContent = 'EDL 合成与自动质检 (QC)...';
      document.getElementById('monitorGenSub').textContent = '马上就好';
      setTimeout(() => {
        ov.classList.add('hidden');
        state.production.status = 'awaiting_review';
        state.production.qcPassed = true;
        state.production.currentTime = 0;
        renderProduction();
        showToast('短片已生成并通过自动 QC，请审片');
        togglePlayback(true);
      }, 650);
      return;
    }
    const s = state.shots[idx];
    s.status = 'processing';
    s.progress = Math.min(100, s.progress + 50);
    document.getElementById('monitorGenTitle').textContent = `正在生成 ${s.code} (${idx + 1}/${state.shots.length})`;
    document.getElementById('monitorGenSub').textContent = `${s.shotSize} · ${s.cameraMotion}`;
    if (s.progress >= 100) { s.status = 'selected'; idx++; }
    renderProduction();
  }, 380);
}

export function stopPlayback() {
  state.production.playing = false;
  clearInterval(state.production.timer);
  toggleAmbientSound(false);
  const btn = document.getElementById('btnPlayPause');
  if (btn) btn.innerHTML = `<i data-lucide="play" class="w-4 h-4 ml-0.5"></i>`;
  renderIcons();
}

function togglePlayback(forcePlay = null) {
  const play = forcePlay !== null ? forcePlay : !state.production.playing;
  if (!play) { stopPlayback(); updateMonitor(); return; }
  const totalDur = Math.max(1, getTotalDuration());
  if (state.production.currentTime >= totalDur - 0.1) state.production.currentTime = 0;
  state.production.playing = true;
  if (state.production.audioOn) toggleAmbientSound(true);
  const btn = document.getElementById('btnPlayPause');
  if (btn) btn.innerHTML = `<i data-lucide="pause" class="w-4 h-4"></i>`;
  renderIcons();

  clearInterval(state.production.timer);
  state.production.timer = setInterval(() => {
    state.production.currentTime += 0.1;
    if (state.production.currentTime >= totalDur) {
      state.production.currentTime = totalDur;
      stopPlayback();
    }
    updateMonitor();
  }, 100);
}

export function openConfirmModal() {
  if (state.cloudProject) {
    openCloudVideos();
    return;
  }
  document.getElementById('modalVer').textContent = state.storyboardVersion;
  document.getElementById('modalStats').textContent = `${state.shots.length} 镜 · 共 ${getTotalDuration()}s`;
  document.getElementById('modalCost').textContent = `¥${getEstimatedCost().toFixed(2)}`;
  document.getElementById('confirmModal').classList.remove('hidden');
}

export function initProduction(renderAll) {
  initGearScrubber(stopPlayback);
  document.getElementById('btnPlayPause').addEventListener('click', () => togglePlayback());
  document.getElementById('btnRestartVideo').addEventListener('click', () => { state.production.currentTime = 0; togglePlayback(true); });
  document.getElementById('btnToggleAmbientAudio').addEventListener('click', () => {
    state.production.audioOn = !state.production.audioOn;
    document.getElementById('ambientAudioLabel').textContent = state.production.audioOn ? '轻音乐开' : '轻音乐关';
    document.getElementById('ambientAudioIcon').setAttribute('data-lucide', state.production.audioOn ? 'volume-2' : 'volume-x');
    if (state.production.playing) toggleAmbientSound(state.production.audioOn);
    renderIcons();
  });
  document.getElementById('btnStartOrApprove').addEventListener('click', () => {
    if (state.production.status === 'awaiting_review') {
      state.production.status = 'approved';
      renderProduction();
      showToast('成片已审核通过并记录版本');
    } else {
      openConfirmModal();
    }
  });
  document.getElementById('btnBackToEdit').addEventListener('click', () => { stopPlayback(); state.stage = 'editor'; renderAll(); });
  document.getElementById('btnExportPackage').addEventListener('click', exportPackage);

  // Confirm Modal
  document.getElementById('btnCancelConfirm').addEventListener('click', () => document.getElementById('confirmModal').classList.add('hidden'));
  document.getElementById('btnRunProduction').addEventListener('click', () => {
    if (!document.getElementById('rightsCheck').checked) { showToast('请先勾选确认项'); return; }
    document.getElementById('confirmModal').classList.add('hidden');
    startProductionRun(renderAll);
  });
}
