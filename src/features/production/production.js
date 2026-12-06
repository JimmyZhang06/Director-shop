import { productionState } from './state.js';
import { editorState } from '../storyboard/state.js';
import './production.css';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { getTotalDuration, getEstimatedCost, formatTime, getShotRanges } from '../storyboard/model.js';
import { playGearTick, toggleAmbientSound } from './audio.js';
import { exportPackage } from './export.js';
import { initGearScrubber, renderGearTicks, seekProduction, updateMonitor } from './timeline.js';
import { clipUrl, listCloudVideos, openCloudVideos } from './cloud-video.js';
import { renderIcons } from '../../shared/icons.js';
import { goToStage } from '../../app/router.js';

let runInterval;
let finishTimer;
let originalProgress;
let playbackTimer;
let monitorFrame;
let confirmTrigger;
let cloudMonitor;
let clipDialog;
const jobStatus = {queued: '排队中', submitting: '正在提交', processing: '生成中', completed: '已生成', failed: '生成失败'};

export function renderProduction() {
  const ranges = getShotRanges();
  const totalDur = getTotalDuration();
  const archive = Boolean(state.creationFlow?.archive);
  const cloud = state.cloudProject;
  document.getElementById('stage-production').toggleAttribute('data-cloud', Boolean(cloud));

  document.getElementById('prodProjectTitle').textContent = state.projectTitle;
  document.getElementById('prodCostPill').textContent = `预计 ¥${getEstimatedCost()}`;
  const statusMap = {
    idle: '确认预算后开始生成',
    running: '正在逐镜渲染中...',
    awaiting_review: '✓ 成片已合成，等待审片',
    approved: '✓ 已审核通过，可导出'
  };
  document.getElementById('prodStatusLabel').textContent = statusMap[productionState.status] || '就绪';

  const mainBtn = document.getElementById('btnStartOrApprove');
  if (productionState.status === 'awaiting_review') mainBtn.textContent = '审核通过并锁定成片';
  else if (productionState.status === 'approved') mainBtn.textContent = '✓ 已锁定成片（可重新生成）';
  else mainBtn.textContent = '确认并开始生成视频';

  const film = document.getElementById('archiveFilm');
  film.hidden = !archive;
  document.getElementById('monitorImg').hidden = archive;
  document.getElementById('productionPlayback').classList.toggle('hidden', archive || Boolean(cloud));
  document.getElementById('productionQC').hidden = archive || Boolean(cloud);
  document.getElementById('archiveFilmDownloads').classList.toggle('hidden', !archive);
  document.getElementById('archiveFilmDownloads').hidden = !archive;
  mainBtn.hidden = archive;
  document.getElementById('btnExportPackage').classList.toggle('hidden', archive);
  document.getElementById('btnBackToEdit').textContent = archive ? '查看分镜' : '返回改分镜';
  document.getElementById('prodResolution').textContent = archive ? '9:16 · 720×1280' : '9:16 · 1080×1920';
  if (archive) {
    const saved = state.creationFlow.project.film;
    if (film.getAttribute('src') !== saved.video) {
      film.src = saved.video;
      film.poster = saved.poster;
    }
    document.getElementById('archiveFilmDownload').href = saved.video;
    document.getElementById('archiveSubtitlesDownload').href = saved.subtitles;
    document.getElementById('prodCostPill').textContent = `${ranges.length} 镜 · ${totalDur} 秒`;
    document.getElementById('prodStatusLabel').textContent = '历史示例 · 成片已保存';
  } else if (film.hasAttribute('src')) {
    film.removeAttribute('src');
    film.removeAttribute('poster');
    film.load();
  }

  const cloudAction = document.getElementById('cloudProductionAction');
  cloudAction.hidden = !cloud;
  document.getElementById(cloud ? 'cloudProductionAction' : 'localProductionAction').append(mainBtn);
  if (cloud) {
    document.getElementById('prodCostPill').textContent = '每镜占用 1 次额度';
    document.getElementById('prodStatusLabel').textContent = '分镜预览 · 单镜视频在镜头列表播放';
    mainBtn.textContent = 'AI 镜头生成与记录';
    mainBtn.disabled = Boolean(cloud.busy);
    if (cloudMonitor?.project !== cloud) {
      cloudMonitor?.controller.abort();
      cloudMonitor = {project: cloud, controller: new AbortController(), jobs: []};
      void refreshCloudClips(cloudMonitor);
    }
  } else {
    mainBtn.disabled = false;
  }

  renderProductionShots(ranges, archive);

  renderLocalReview(totalDur);

  document.getElementById('productionShotRail').classList.toggle('hidden', archive);
  const track = document.getElementById('edlTrack');
  track.innerHTML = archive ? '' : ranges.map((r, i) => {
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
      playGearTick(true);
      seekProduction(parseFloat(b.dataset.scrub) + 0.05);
    });
  });

  renderGearTicks(totalDur, archive ? [] : ranges);
  updateMonitor();
  cancelAnimationFrame(monitorFrame);
  monitorFrame = requestAnimationFrame(updateMonitor);
}

function renderProductionShots(ranges, archive) {
  const cloud = state.cloudProject;
  const currentJobs = cloud && cloudMonitor?.project === cloud
    ? cloudMonitor.jobs.filter(job => job.version === cloud.versions.at(-1).number) : [];
  const list = document.getElementById('prodShotList');
  list.innerHTML = ranges.map(s => {
    const latest = currentJobs.find(job => job.shot_id === s.id);
    const completed = currentJobs.find(job => job.shot_id === s.id && job.status === 'completed' && clipUrl(cloud, job));
    const badge = cloud ? jobStatus[latest?.status] ?? '待生成' : s.status === 'selected' ? '已完成' :
      s.status === 'processing' ? `生成中 ${s.progress}%` : '待生成';
    const badgeCls = completed || s.status === 'selected' ? 'text-warm-sage bg-warm-sage/12' : s.status === 'processing' ? 'text-warm-accent bg-warm-accent/12' : 'text-ink-muted bg-ink-primary/5';
    return `
      <div data-prod-jump="${s.id}" class="cursor-pointer bg-white/75 hover:bg-white rounded-xl p-2 border border-ink-primary/6 transition-colors flex items-center gap-2.5">
        <img src="${s.image}" alt="${escapeHtml(s.code)}" class="w-8 h-10 object-cover rounded-lg shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-xs font-medium text-ink-primary">${escapeHtml(s.code)} · ${s.duration}s</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] px-2 py-0.5 rounded-full ${badgeCls}">${badge}</span>
              ${s.status === 'selected' && !archive ? `<button data-retry-shot="${s.id}" class="text-[10px] text-ink-muted hover:text-warm-accent underline" title="重试这一镜">重试</button>` : ''}
            </div>
          </div>
          <div class="text-[11px] text-ink-secondary truncate mt-0.5">${escapeHtml(archive ? s.role : s.script)}</div>
          ${completed ? `<div class="flex flex-wrap items-center gap-1 text-xs">
            <button type="button" data-play-clip="${escapeHtml(completed.id)}" class="editor-quiet-button">播放单镜</button>
            ${completed.asset_id ? `<a class="editor-quiet-button inline-flex items-center" href="${escapeHtml(clipUrl(cloud, completed))}" download>下载单镜</a>` : ''}
          </div>` : ''}
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('[data-prod-jump]').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.closest('a, button')) return;
      const r = ranges.find(x => x.id === el.dataset.prodJump);
      if (r) {
        editorState.activeShotId = r.id;
        seekProduction(r.start + 0.05);
      }
    });
  });

  list.querySelectorAll('[data-retry-shot]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const s = editorState.shots.find(x => x.id === btn.dataset.retryShot);
      if (!s) return;
      const tmp = s.image; s.image = s.altImage; s.altImage = tmp;
      renderProduction();
      showToast(`${s.code} 已重新生成并更新画面`);
    });
  });
  for (const button of list.querySelectorAll('[data-play-clip]')) {
    button.addEventListener('click', () => {
      const job = currentJobs.find(item => item.id === button.dataset.playClip);
      const shot = ranges.find(item => item.id === job.shot_id);
      openClip(cloud, job, shot.code);
    });
  }
}

async function refreshCloudClips(monitor) {
  clearTimeout(monitor.timer);
  if (monitor.loading) {
    monitor.refresh = true;
    return;
  }
  const {project, controller: {signal}} = monitor;
  const status = document.getElementById('cloudVideoStatus');
  status.textContent = '';
  monitor.loading = true;
  try {
    const jobs = await listCloudVideos(project, {signal});
    if (signal.aborted) return;
    if (JSON.stringify(jobs) !== JSON.stringify(monitor.jobs)) {
      monitor.jobs = jobs;
      renderProductionShots(getShotRanges(), false);
    }
  } catch {
    if (!signal.aborted) status.textContent = '暂时无法读取镜头记录。';
  } finally {
    monitor.loading = false;
    if (!signal.aborted) {
      if (monitor.refresh) {
        monitor.refresh = false;
        void refreshCloudClips(monitor);
      } else if (monitor.jobs.some(job => ['queued', 'submitting', 'processing'].includes(job.status))) {
        monitor.timer = setTimeout(() => refreshCloudClips(monitor), 5000);
      }
    }
  }
}

function openClip(project, job, title) {
  if (!clipDialog) {
    clipDialog = document.createElement('dialog');
    clipDialog.className = 'account-dialog milk-card text-ink-primary w-full';
    clipDialog.setAttribute('aria-labelledby', 'cloudClipTitle');
    clipDialog.innerHTML = `
      <header class="relative pr-10">
        <h2 id="cloudClipTitle" class="font-serif text-xl"></h2>
        <form method="dialog"><button class="floating-pill account-close" aria-label="关闭">×</button></form>
      </header>
      <video controls playsinline preload="metadata" class="mt-4 max-h-[65dvh] w-full rounded-xl bg-black"></video>`;
    clipDialog.addEventListener('close', () => clipDialog.querySelector('video').pause());
    document.body.append(clipDialog);
  }
  clipDialog.querySelector('h2').textContent = title;
  const video = clipDialog.querySelector('video');
  video.src = clipUrl(project, job);
  clipDialog.showModal();
  void video.play().catch(() => {});
}

function renderLocalReview(totalDur) {
  const qcOk = productionState.qcPassed;
  const qcBadge = document.getElementById('qcBadge');
  qcBadge.textContent = qcOk ? '自动质检通过' : '待运行';
  qcBadge.className = `text-[10px] font-mono px-2.5 py-0.5 rounded-full ${qcOk ? 'bg-warm-sage/15 text-warm-sage' : 'bg-ink-primary/5 text-ink-secondary'}`;

  const qcItems = [
    { label: '无黑屏 / 丢帧', ok: qcOk, txt: qcOk ? '通过' : '待检' },
    { label: '音画与字幕同步', ok: qcOk, txt: qcOk ? '通过' : '待检' },
    { label: '9:16 画幅时长', ok: qcOk, txt: qcOk ? `${totalDur}s` : '待检' },
    { label: '店面细节一致', ok: productionState.status === 'approved', txt: productionState.status === 'approved' ? '已复核' : '待复核' }
  ];
  document.getElementById('qcList').innerHTML = qcItems.map(q => `
    <div class="bg-white/70 rounded-xl px-2.5 py-2 border border-ink-primary/6 flex items-center justify-between gap-1.5">
      <span class="text-ink-secondary truncate">${escapeHtml(q.label)}</span>
      <span class="font-mono text-[10px] shrink-0 ${q.ok ? 'text-warm-sage' : 'text-warm-accent'}">${escapeHtml(q.txt)}</span>
    </div>
  `).join('');
}

function startProductionRun(renderAll) {
  cancelProductionRun();
  goToStage('production');
  productionState.status = 'running';
  productionState.qcPassed = false;
  stopPlayback();
  productionState.budgetUsed = Math.min(100, productionState.budgetUsed + getEstimatedCost());
  originalProgress = editorState.shots.map(shot => ({shot, status: shot.status, progress: shot.progress}));
  editorState.shots.forEach(s => { s.status = 'planned'; s.progress = 0; });
  renderAll();

  const ov = document.getElementById('monitorGenOverlay');
  ov.classList.remove('hidden');

  let idx = 0;
  runInterval = setInterval(() => {
    if (idx >= editorState.shots.length) {
      clearInterval(runInterval);
      document.getElementById('monitorGenTitle').textContent = 'EDL 合成与自动质检 (QC)...';
      document.getElementById('monitorGenSub').textContent = '马上就好';
      finishTimer = setTimeout(() => {
        originalProgress = undefined;
        ov.classList.add('hidden');
        productionState.status = 'awaiting_review';
        productionState.qcPassed = true;
        productionState.currentTime = 0;
        renderProduction();
        showToast('短片已生成并通过自动 QC，请审片');
        togglePlayback(true);
      }, 650);
      return;
    }
    const s = editorState.shots[idx];
    s.status = 'processing';
    s.progress = Math.min(100, s.progress + 50);
    document.getElementById('monitorGenTitle').textContent = `正在生成 ${s.code} (${idx + 1}/${editorState.shots.length})`;
    document.getElementById('monitorGenSub').textContent = `${s.shotSize} · ${s.cameraMotion}`;
    if (s.progress >= 100) { s.status = 'selected'; idx++; }
    renderProduction();
  }, 380);
}

export function cancelProductionRun() {
  clearInterval(runInterval);
  clearTimeout(finishTimer);
  if (cloudMonitor) {
    cloudMonitor.controller.abort();
    clearTimeout(cloudMonitor.timer);
    cloudMonitor = null;
  }
  if (clipDialog?.open) clipDialog.close();
  cancelAnimationFrame(monitorFrame);
  if (originalProgress) {
    for (const {shot, status, progress} of originalProgress) Object.assign(shot, {status, progress});
    originalProgress = undefined;
    productionState.status = 'idle';
    productionState.qcPassed = false;
  }
  document.getElementById('monitorGenOverlay')?.classList.add('hidden');
  closeConfirmation(false);
}

export function stopPlayback() {
  productionState.playing = false;
  document.getElementById('archiveFilm')?.pause();
  clearInterval(playbackTimer);
  toggleAmbientSound(false);
  const btn = document.getElementById('btnPlayPause');
  if (btn) btn.innerHTML = `<i data-lucide="play" class="w-4 h-4 ml-0.5"></i>`;
  renderIcons();
}

function togglePlayback(forcePlay = null) {
  const play = forcePlay !== null ? forcePlay : !productionState.playing;
  if (!play) { stopPlayback(); updateMonitor(); return; }
  const totalDur = Math.max(1, getTotalDuration());
  if (productionState.currentTime >= totalDur - 0.1) productionState.currentTime = 0;
  productionState.playing = true;
  if (productionState.audioOn) toggleAmbientSound(true);
  const btn = document.getElementById('btnPlayPause');
  if (btn) btn.innerHTML = `<i data-lucide="pause" class="w-4 h-4"></i>`;
  renderIcons();

  clearInterval(playbackTimer);
  playbackTimer = setInterval(() => {
    productionState.currentTime += 0.1;
    if (productionState.currentTime >= totalDur) {
      productionState.currentTime = totalDur;
      stopPlayback();
    }
    updateMonitor();
  }, 100);
}

export function openConfirmModal() {
  if (state.creationFlow?.archive) return;
  if (state.cloudProject) {
    openCloudVideos();
    return;
  }
  document.getElementById('modalVer').textContent = editorState.storyboardVersion;
  document.getElementById('modalStats').textContent = `${editorState.shots.length} 镜 · 共 ${getTotalDuration()}s`;
  document.getElementById('modalCost').textContent = `¥${getEstimatedCost().toFixed(2)}`;
  confirmTrigger = document.activeElement;
  document.getElementById('confirmModal').classList.remove('hidden');
  document.getElementById('rightsCheck').focus({preventScroll: true});
}

function closeConfirmation(restoreFocus = true) {
  const panel = document.getElementById('confirmModal');
  if (panel.classList.contains('hidden')) return;
  panel.classList.add('hidden');
  if (restoreFocus && confirmTrigger?.isConnected) confirmTrigger.focus({preventScroll: true});
  confirmTrigger = undefined;
}

export function initProduction(renderAll) {
  initGearScrubber(stopPlayback);
  document.addEventListener('cloud-video-queued', () => {
    if (cloudMonitor) void refreshCloudClips(cloudMonitor);
  });
  const film = document.getElementById('archiveFilm');
  for (const event of ['timeupdate', 'seeking', 'play', 'pause', 'ended']) {
    film.addEventListener(event, () => {
      if (state.stage !== 'production' || !state.creationFlow?.archive) return;
      productionState.playing = !film.paused && !film.ended;
      productionState.currentTime = film.currentTime;
      updateMonitor();
    });
  }
  document.getElementById('btnPlayPause').addEventListener('click', () => togglePlayback());
  document.getElementById('btnRestartVideo').addEventListener('click', () => { productionState.currentTime = 0; togglePlayback(true); });
  document.getElementById('btnToggleAmbientAudio').addEventListener('click', () => {
    productionState.audioOn = !productionState.audioOn;
    document.getElementById('ambientAudioLabel').textContent = productionState.audioOn ? '轻音乐开' : '轻音乐关';
    document.getElementById('ambientAudioIcon').setAttribute('data-lucide', productionState.audioOn ? 'volume-2' : 'volume-x');
    if (productionState.playing) toggleAmbientSound(productionState.audioOn);
    renderIcons();
  });
  document.getElementById('btnStartOrApprove').addEventListener('click', () => {
    if (!state.cloudProject && productionState.status === 'awaiting_review') {
      productionState.status = 'approved';
      renderProduction();
      showToast('成片已审核通过并记录版本');
    } else {
      openConfirmModal();
    }
  });
  document.getElementById('btnBackToEdit').addEventListener('click', () => goToStage('editor'));
  document.getElementById('btnExportPackage').addEventListener('click', exportPackage);

  // Confirm Modal
  document.getElementById('btnCancelConfirm').addEventListener('click', () => closeConfirmation());
  document.getElementById('confirmModal').addEventListener('keydown', event => {
    if (event.key === 'Escape') closeConfirmation();
  });
  document.getElementById('btnRunProduction').addEventListener('click', () => {
    if (!document.getElementById('rightsCheck').checked) { showToast('请先勾选确认项'); return; }
    closeConfirmation(false);
    startProductionRun(renderAll);
  });
}
