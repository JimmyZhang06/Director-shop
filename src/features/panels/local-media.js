import { escapeHtml } from '../../shared/dom.js';

const inputStyle = 'tool-input bg-white/85 text-sm';
const fileInputStyle = 'media-file-input w-full min-w-0 text-sm';
const buttonStyle = 'floating-pill px-4 py-2 text-sm';
let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('director-local-media', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

async function accessRecords(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('records', mode);
    const request = action(transaction.objectStore('records'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const savedRecords = () => accessRecords('readonly', store => store.getAll());
const saveRecord = record => accessRecords('readwrite', store => store.put(record));
const removeRecord = id => accessRecords('readwrite', store => store.delete(id));

function validMedia(file, kind) {
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) return 'video';
  if (kind === 'library' && (file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name))) return 'image';
  throw new Error('请选择此页面支持的图片或视频文件。');
}

function waitForVideo(video, event, action, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timeout = setTimeout(() => finish(new Error('读取视频超时。请尝试浏览器可播放的 MP4。')), 8000);
    function finish(error) {
      clearTimeout(timeout);
      video.removeEventListener(event, success);
      video.removeEventListener('error', failure);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    }
    function success() { finish(); }
    function failure() { finish(new Error('浏览器无法读取此视频格式。请尝试 H.264 MP4。')); }
    function abort() { finish(signal.reason); }
    video.addEventListener(event, success);
    video.addEventListener('error', failure);
    signal.addEventListener('abort', abort, {once: true});
    action();
  });
}

async function sampleFrames(file, signal) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await waitForVideo(video, 'loadeddata', () => { video.src = url; }, signal);
    if (!Number.isFinite(video.duration) || !video.videoWidth) throw new Error('无法读取视频时长或画面。');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    const frames = [];
    for (const ratio of [0.08, 0.35, 0.62, 0.88]) {
      const time = video.duration * ratio;
      if (Math.abs(video.currentTime - time) > 0.005) {
        await waitForVideo(video, 'seeked', () => { video.currentTime = time; }, signal);
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ time, image: canvas.toDataURL('image/jpeg', 0.78) });
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取图片。'));
    reader.readAsDataURL(file);
  });
}

export function mountMediaLibrary(host, kind, applyImage) {
  const reference = kind === 'reference';
  host.innerHTML = `
    <label class="block space-y-2 text-sm font-medium">
      <span>${reference ? '上传参考视频' : '上传图片或视频'}</span>
      <input type="file" id="localMediaUpload" ${reference ? 'accept="video/*,.mp4,.mov,.webm,.m4v"' : 'accept="image/*,video/*,.mp4,.mov,.webm,.m4v" multiple'} class="${fileInputStyle}">
    </label>
    <p class="text-xs text-ink-secondary">${reference ? '视频会按时间提取四张预览帧，可选一帧用于当前镜头。' : '图片可用于当前镜头，视频可在素材库预览。'} 文件保存在当前浏览器。</p>
    <p role="status" class="text-sm text-ink-secondary"></p>
    <div data-media-items class="grid gap-3 md:grid-cols-2"></div>
  `;
  const input = host.querySelector('input');
  const status = host.querySelector('[role="status"]');
  const items = host.querySelector('[data-media-items]');
  let records = [];
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const urls = new Set();
  const isCurrent = () => !signal.aborted && host.isConnected;

  function releasePreviews() {
    items.querySelectorAll('video').forEach(video => video.pause());
    urls.forEach(url => URL.revokeObjectURL(url));
    urls.clear();
  }

  function mediaUrl(file) {
    const url = URL.createObjectURL(file);
    urls.add(url);
    return url;
  }

  async function refresh() {
    const all = await savedRecords();
    if (!isCurrent()) return;
    releasePreviews();
    records = all.filter(record => record.kind === kind).reverse();
    items.innerHTML = records.map((record, i) => `
      <article class="min-w-0 space-y-3 rounded-2xl bg-white/75 p-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="break-all text-sm font-medium">${escapeHtml(record.name)}</h3>
          <button class="shrink-0 text-xs text-ink-secondary" data-remove-media="${i}" aria-label="移除素材">移除</button>
        </div>
        ${record.type === 'video'
          ? `<video controls playsinline preload="metadata" class="max-h-56 w-full rounded-xl bg-ink-primary object-contain" src="${mediaUrl(record.file)}"></video>`
          : `<img class="max-h-56 w-full rounded-xl object-contain" alt="${escapeHtml(record.name)}" src="${mediaUrl(record.file)}">`}
        ${record.type === 'image' ? `<button class="${buttonStyle}" data-apply-media="${i}">用于当前镜头</button>` : ''}
        ${record.frames ? `<div class="grid grid-cols-2 gap-2">${record.frames.map((frame, index) => `
          <button class="overflow-hidden rounded-xl bg-white text-left" data-frame="${i}:${index}" title="用于当前镜头">
            <img class="aspect-video w-full object-cover" alt="" src="${frame.image}">
            <span class="block p-2 text-xs">${frame.time.toFixed(1)} 秒 · 用于镜头</span>
          </button>
        `).join('')}</div>` : ''}
      </article>
    `).join('');
  }

  input.addEventListener('change', async () => {
    const files = [...input.files];
    if (!files.length) return;
    input.disabled = true;
    status.textContent = '正在读取文件…';
    const messages = [];
    let added = 0;
    for (const file of files) {
      try {
        const type = validMedia(file, kind);
        const record = { id: `media-${Date.now()}-${Math.random().toString(36).slice(2)}`, kind, type, name: file.name, file };
        if (reference) {
          try { record.frames = await sampleFrames(file, signal); }
          catch (error) { messages.push(`${file.name} 已保存，但未提取画面：${error.message}`); }
          if (signal.aborted) return;
        }
        await saveRecord(record);
        added++;
      } catch (error) {
        messages.push(`${file.name}：${error.message || '保存失败，请检查浏览器存储空间。'}`);
      }
    }
    if (!isCurrent()) return;
    input.disabled = false;
    input.value = '';
    status.textContent = [added && `已保存 ${added} 个文件。`, ...messages].filter(Boolean).join(' ');
    await refresh().catch(() => { status.textContent = '无法读取已保存的文件。'; });
  });

  items.addEventListener('click', async event => {
    const removal = event.target.closest('[data-remove-media]');
    const frame = event.target.closest('[data-frame]');
    const image = event.target.closest('[data-apply-media]');
    try {
      if (removal) {
        await removeRecord(records[Number(removal.dataset.removeMedia)].id);
        await refresh();
      } else if (frame) {
        const [item, index] = frame.dataset.frame.split(':').map(Number);
        applyImage(records[item].frames[index].image);
      } else if (image) {
        const source = await readImage(records[Number(image.dataset.applyMedia)].file);
        if (isCurrent()) applyImage(source);
      }
    } catch {
      if (isCurrent()) status.textContent = '操作失败，请重试。';
    }
  });
  refresh().catch(() => { if (isCurrent()) status.textContent = '当前浏览器无法打开本地素材库。'; });
  return () => {
    lifetime.abort();
    releasePreviews();
  };
}

function parseRetention(text) {
  const lines = text.trim().replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
  if (!/^seconds\s*,\s*retention\s*$/i.test(lines.shift()?.trim() ?? '') || lines.length < 2 || lines.length > 2000) {
    throw new Error('CSV 首行应为 seconds,retention，随后填写 2 至 2000 行数据。');
  }
  const points = lines.map(line => {
    const values = line.split(',').map(value => value.trim());
    const [seconds, percent] = values;
    const x = Number(seconds), y = Number(percent?.replace(/%$/, ''));
    if (values.length !== 2 || !seconds || !percent || !Number.isFinite(x) || x < 0 || !Number.isFinite(y) || y < 0 || y > 100) {
      throw new Error('秒数必须为非负数，留存率必须在 0–100 之间。');
    }
    return { x, y };
  });
  points.sort((a, b) => a.x - b.x);
  if (points.some((point, i) => i > 0 && point.x === points[i - 1].x)) throw new Error('秒数不能重复。');
  return points;
}

let selectedReport;

export function mountPerformanceReports(host, {demos, renderDemo, Chart, isCurrent}) {
  host.innerHTML = `
    <div class="grid items-start gap-3 sm:grid-cols-[1fr_auto]">
      <label class="block space-y-2 text-sm font-medium"><span>选择视频或数据集</span><select id="reportVideo" aria-label="选择视频或数据集" class="${inputStyle}"></select></label>
      <details class="rounded-xl border border-ink-primary/10 bg-white/65 p-3 text-sm sm:mt-6">
        <summary class="cursor-pointer">导入留存 CSV</summary>
        <label class="mt-3 block"><input id="reportCsv" aria-label="选择留存 CSV" type="file" accept=".csv,text/csv" class="${fileInputStyle}"></label>
        <p class="mt-2 text-xs leading-relaxed text-ink-secondary">可先选择已上传的视频，或导入独立数据集。CSV 表头为 <code>seconds,retention</code>，留存率为 0–100。</p>
      </details>
    </div>
    <p role="status" class="text-sm text-ink-secondary empty:hidden"></p>
    <div data-imported-report></div>
  `;
  const select = host.querySelector('select');
  const input = host.querySelector('input');
  const status = host.querySelector('[role="status"]');
  const output = host.querySelector('[data-imported-report]');
  const defaultReport = Object.keys(demos)[0];
  let records = [];
  let chart;
  let releaseDemo;

  function render() {
    chart?.destroy();
    chart = null;
    releaseDemo?.();
    releaseDemo = null;
    output.replaceChildren();
    if (Object.hasOwn(demos, selectedReport)) {
      releaseDemo = renderDemo(output, selectedReport);
      return;
    }
    const report = records.find(record => record.kind === 'report' && record.target === selectedReport);
    if (!report) {
      output.textContent = '这支视频还没有留存数据。请选择 CSV 文件导入。';
      return;
    }
    output.innerHTML = `<div class="space-y-2 rounded-2xl bg-white/80 p-4">
      <h3 class="break-all text-sm font-medium">${escapeHtml(report.name)} · 观众留存</h3>
      <div class="relative h-56 lg:h-80"><canvas></canvas></div>
      <p class="text-xs text-ink-secondary">${report.points.length} 个采样点 · ${report.points[report.points.length - 1].x} 秒时留存 ${report.points[report.points.length - 1].y}%</p>
    </div>`;
    chart = new Chart(output.querySelector('canvas'), {
      type: 'line',
      data: { datasets: [{ data: report.points, borderColor: '#b36d44', backgroundColor: '#b36d4426', fill: true, tension: 0.25 }] },
      options: { animation: false, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { x: { type: 'linear', title: { display: true, text: '秒' } }, y: { min: 0, max: 100, ticks: { callback: value => value + '%' } } } }
    });
  }

  function updateOptions(remembered = selectedReport) {
    const options = new Map(Object.entries(demos));
    records.filter(record => record.type === 'video').forEach(record => options.set(record.id, record.name));
    records.filter(record => record.kind === 'report').forEach(record => {
      if (!options.has(record.target)) options.set(record.target, record.name);
    });
    selectedReport = options.has(remembered) ? remembered : defaultReport;
    select.replaceChildren(...Array.from(options, ([id, name]) => new Option(name, id)));
    select.value = selectedReport;
    render();
  }

  async function refresh() {
    records = await savedRecords();
    if (isCurrent()) updateOptions();
  }

  select.addEventListener('change', () => {
    selectedReport = select.value;
    status.textContent = '';
    render();
  });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const selection = selectedReport;
    input.disabled = true;
    try {
      const points = parseRetention(await file.text());
      const name = records.find(record => record.id === selection)?.name ?? file.name.replace(/\.csv$/i, '');
      const target = Object.hasOwn(demos, selection) ? `csv:${name}` : selection;
      await saveRecord({ id: `report:${target}`, kind: 'report', target, name, points });
      if (!isCurrent()) return;
      selectedReport = target;
      await refresh();
      status.textContent = '已保存留存数据。';
      input.closest('details').open = false;
    } catch (error) {
      if (isCurrent()) status.textContent = error.message || '无法导入数据。';
    } finally {
      input.value = '';
      input.disabled = false;
    }
  });
  if (!selectedReport || Object.hasOwn(demos, selectedReport)) updateOptions();
  refresh().catch(() => {
    if (!isCurrent()) return;
    if (!select.options.length) updateOptions();
    status.textContent = '当前浏览器无法打开本地复盘记录。';
  });
  return () => {
    chart?.destroy();
    releaseDemo?.();
  };
}
