import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';
import { hasSavedStoryboard } from '../projects/cloud.js';

const labels = { queued: '排队中', submitting: '正在提交', processing: '生成中', completed: '已完成', failed: '生成失败' };
const roles = new Set(['workspace_owner', 'workspace_admin', 'creator']);
let dialog;

export function openCloudVideos() {
  if (!dialog) dialog = setupDialog();
  dialog.openFor(state.cloudProject);
}

function setupDialog() {
  const panel = document.createElement('dialog');
  panel.className = 'account-dialog milk-card text-ink-primary w-full';
  panel.setAttribute('aria-labelledby', 'videoJobsTitle');
  panel.innerHTML = `
    <header class="relative pr-10">
      <button type="button" class="floating-pill account-close" data-close aria-label="关闭">×</button>
      <h2 id="videoJobsTitle" class="font-serif text-2xl">AI 镜头生成</h2>
    </header>
    <form class="mt-5 space-y-3">
      <label class="block text-sm">选择已保存的镜头
        <select name="shot" required class="mt-1 block w-full rounded-xl border border-ink-primary/15 bg-white p-2"></select>
      </label>
      <p class="text-sm text-ink-secondary">每次生成一段 5 秒竖屏视频，占用 1 次额度。供应商按请求计费。</p>
      <label class="flex items-start gap-2 text-sm">
        <input name="confirmed" type="checkbox" required class="mt-1">
        <span>我确认分镜内容可合法使用，并同意提交付费生成任务。</span>
      </label>
      <button type="submit" class="voice-orb account-submit w-full">提交生成</button>
    </form>
    <p role="status" class="account-status"></p>
    <section class="mt-5">
      <h3 class="font-serif text-lg">生成记录</h3>
      <ul class="mt-2 grid gap-2"></ul>
    </section>`;
  document.body.append(panel);

  const form = panel.querySelector('form');
  const submit = form.querySelector('button');
  const list = panel.querySelector('ul');
  const status = panel.querySelector('[role="status"]');
  let project;
  let pending;
  let timer;
  let session = 0;

  function render(jobs, current) {
    const existing = new Map([...list.children].map(element => [element.dataset.id, element]));
    const rows = jobs.map(job => {
      const item = existing.get(job.id) ?? document.createElement('li');
      if (item.dataset.status === job.status) return item;
      item.dataset.id = job.id;
      item.dataset.status = job.status;
      item.className = 'rounded-xl border border-ink-primary/10 bg-white/60 p-3 text-sm';
      const version = current.versions.find(entry => entry.number === job.version);
      const index = version?.shots.findIndex(shot => shot.id === job.shot_id) ?? -1;
      const text = document.createElement('p');
      text.textContent = `v1.${job.version} · ${index < 0 ? job.shot_id : `第 ${index + 1} 镜`} · ${labels[job.status]}`;
      item.replaceChildren(text);
      if (job.video_url) {
        const video = document.createElement('video');
        video.src = job.video_url;
        video.controls = true;
        video.playsInline = true;
        video.preload = 'none';
        video.className = 'mt-2 w-full max-h-72 rounded-lg bg-black';
        item.append(video);
      }
      return item;
    });
    if (!rows.length) {
      list.textContent = '暂无生成记录';
      return;
    }
    if (rows.length !== list.children.length || rows.some((row, index) => list.children[index] !== row)) {
      list.replaceChildren(...rows);
    }
  }

  async function refresh(current, token) {
    clearTimeout(timer);
    try {
      const jobs = await api(`/projects/${current.id}/videos`);
      if (token !== session || !panel.open) return;
      render(jobs, current);
      if (jobs.some(job => ['queued', 'submitting', 'processing'].includes(job.status))) {
        timer = setTimeout(() => refresh(current, token), 5000);
      }
    } catch (error) {
      if (token === session && panel.open) {
        status.textContent = error.message;
        if (!error.status || error.status >= 500) timer = setTimeout(() => refresh(current, token), 10000);
      }
    }
  }

  panel.querySelector('[data-close]').addEventListener('click', () => panel.close());
  panel.addEventListener('close', () => {
    session += 1;
    clearTimeout(timer);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (project !== state.cloudProject || !hasSavedStoryboard() || project.busy) {
      status.textContent = '请先保存当前分镜，再提交生成。';
      return;
    }
    const token = session;
    const current = project;
    const shotId = form.elements.shot.value;
    if (!pending || pending.shot_id !== shotId) {
      pending = { shot_id: shotId, request_key: crypto.randomUUID(), expected_revision: current.revision, confirmed: true };
    }
    submit.disabled = true;
    status.textContent = '正在提交…';
    try {
      await api(`/projects/${current.id}/videos`, { method: 'POST', body: pending });
      pending = null;
      if (token !== session) return;
      form.elements.confirmed.checked = false;
      status.textContent = '已加入生成队列，可关闭窗口稍后查看。';
      await refresh(current, token);
    } catch (error) {
      if (token === session) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  return {
    openFor(current) {
      if (panel.open) return;
      if (project !== current) pending = null;
      project = current;
      const token = ++session;
      const allowed = roles.has(current.role);
      const saved = hasSavedStoryboard();
      form.hidden = !allowed || !saved;
      status.textContent = !allowed ? '当前角色可以查看视频记录。' :
        saved ? '' : '请先保存当前分镜，再提交生成。';
      const shots = current.versions.at(-1).shots;
      form.elements.shot.replaceChildren(...shots.map((shot, index) => new Option(`第 ${index + 1} 镜 · ${shot.role}`, shot.id)));
      if (shots.some(shot => shot.id === state.activeShotId)) form.elements.shot.value = state.activeShotId;
      form.elements.confirmed.checked = false;
      list.replaceChildren();
      panel.showModal();
      refresh(current, token);
    },
  };
}
