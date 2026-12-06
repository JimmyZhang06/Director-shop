import { productionState } from './state.js';
import { state } from '../../app/state.js';
import { formatTime, getShotRanges, getTotalDuration } from '../storyboard/model.js';
import { playGearTick } from './audio.js';

const GEAR_PX_PER_SEC = 54;

export function renderGearTicks(totalDur, ranges) {
  const strip = document.getElementById('gearTickStrip');
  if (!strip) return;
  const safeDur = Math.max(1, totalDur);
  const boundarySet = new Set(ranges.map(r => Math.round(r.start * 10)));
  const totalSteps = Math.round(safeDur * 10);
  let html = '';
  for (let i = 0; i <= totalSteps; i++) {
    const y = (i / 10) * GEAR_PX_PER_SEC;
    const isMajor = (i % 10 === 0);
    const isHalf = (!isMajor && i % 5 === 0);
    const isShotEdge = boundarySet.has(i);
    if (isMajor) {
      const secLabel = String(Math.round(i / 10)).padStart(2, '0');
      html += `
        <div class="absolute inset-x-0 pl-2 pr-2.5 flex items-center justify-between pointer-events-none" style="top:${y}px; transform:translateY(-50%)">
          <div class="flex items-center gap-1">
            <span class="font-mono text-[9.5px] text-ink-primary/70 tabular-nums leading-none">${secLabel}</span>
            ${isShotEdge ? '<span class="w-1 h-1 rounded-full bg-warm-accent shrink-0"></span>' : ''}
          </div>
          <span class="w-4 h-[1.25px] ${isShotEdge ? 'bg-warm-accent/85' : 'bg-ink-primary/55'} rounded-full shrink-0"></span>
        </div>
      `;
    } else if (isHalf) {
      html += `
        <div class="absolute inset-x-0 pr-2.5 flex items-center justify-end pointer-events-none" style="top:${y}px; transform:translateY(-50%)">
          <span class="w-2.5 h-[1px] bg-ink-primary/32 rounded-full"></span>
        </div>
      `;
    } else {
      html += `
        <div class="absolute inset-x-0 pr-2.5 flex items-center justify-end pointer-events-none" style="top:${y}px; transform:translateY(-50%)">
          <span class="w-1.5 h-[1px] bg-ink-primary/16 rounded-full"></span>
        </div>
      `;
    }
  }
  strip.style.height = `${safeDur * GEAR_PX_PER_SEC + 40}px`;
  strip.innerHTML = html;
}

export function updateMonitor() {
  const ranges = getShotRanges();
  const totalDur = Math.max(1, getTotalDuration());
  const t = Math.max(0, Math.min(productionState.currentTime, totalDur));
  const cur = ranges.find(r => t >= r.start && t < r.end) || ranges[ranges.length - 1];
  if (!cur) return;

  const img = document.getElementById('monitorImg');
  if (img.getAttribute('src') !== cur.image) img.setAttribute('src', cur.image);
  img.className = `w-full h-full object-cover transition-opacity duration-500 ${productionState.playing ? cur.kbClass : ''}`;
  const archive = state.creationFlow?.archive;
  document.getElementById('monitorShotBadge').textContent = `${cur.code} · ${archive ? cur.role : cur.cameraMotion}`;
  document.getElementById('monitorSubtitle').textContent = archive ? '' : cur.script;
  document.getElementById('prodTimeReadout').textContent = `${formatTime(t)} / ${formatTime(totalDur)}`;

  // Sync vertical EDL playhead & active shot highlight
  const head = document.getElementById('edlPlayhead');
  if (head) head.style.top = `${(t / totalDur) * 100}%`;
  document.querySelectorAll('#edlTrack [data-scrub-id]').forEach(btn => {
    const active = btn.dataset.scrubId === cur.id;
    btn.classList.toggle('border-warm-accent', active);
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('shadow-sm', active);
    btn.classList.toggle('border-ink-primary/8', !active);
    btn.classList.toggle('bg-white/75', !active);
  });

  // Sync vertical stopwatch-gear drum & machined knurling
  const drum = document.getElementById('gearDrum');
  const strip = document.getElementById('gearTickStrip');
  const knurl = document.getElementById('gearKnurlRail');
  const gearPill = document.getElementById('gearTimePill');
  const offsetPx = t * GEAR_PX_PER_SEC;
  if (drum && strip) {
    const halfH = (drum.clientHeight || 340) / 2;
    strip.style.transform = `translate3d(0, ${halfH - offsetPx}px, 0)`;
  }
  if (knurl) {
    knurl.style.backgroundPosition = `0 ${-offsetPx}px`;
  }
  if (gearPill) {
    gearPill.textContent = `${t.toFixed(1).padStart(4, '0')}s`;
  }
}

export function seekProduction(time) {
  productionState.currentTime = time;
  if (state.creationFlow?.archive) document.getElementById('archiveFilm').currentTime = time;
  updateMonitor();
}

export function initGearScrubber(stopPlayback) {
  const housing = document.getElementById('gearScrubber');
  const drum = document.getElementById('gearDrum');
  if (!housing || !drum) return;

  let dragging = false;
  let startY = 0;
  let startTime = 0;
  let lastNotch = -1;
  let lastMajor = -1;

  function applyScrubTime(nextRaw) {
    const totalDur = Math.max(1, getTotalDuration());
    const clamped = Math.max(0, Math.min(totalDur, nextRaw));
    const notch = Math.floor(clamped * 5);
    const major = Math.floor(clamped);
    if (notch !== lastNotch) {
      playGearTick(major !== lastMajor);
      lastNotch = notch;
      lastMajor = major;
    }
    seekProduction(clamped);
  }

  drum.addEventListener('pointerdown', e => {
    dragging = true;
    startY = e.clientY;
    startTime = productionState.currentTime;
    lastNotch = Math.floor(startTime * 5);
    lastMajor = Math.floor(startTime);
    if (productionState.playing) stopPlayback();
    housing.classList.add('is-scrubbing');
    try { drum.setPointerCapture(e.pointerId); } catch (err) {}
  });

  drum.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dy = startY - e.clientY;
    applyScrubTime(startTime + dy / GEAR_PX_PER_SEC);
  });

  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    housing.classList.remove('is-scrubbing');
    try { drum.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  drum.addEventListener('pointerup', endDrag);
  drum.addEventListener('pointercancel', endDrag);

  drum.addEventListener('wheel', e => {
    e.preventDefault();
    if (productionState.playing) stopPlayback();
    const step = Math.max(-0.6, Math.min(0.6, e.deltaY * 0.005));
    applyScrubTime(productionState.currentTime + step);
  }, { passive: false });

  window.addEventListener('resize', () => {
    if (state.stage === 'production') updateMonitor();
  });
}
