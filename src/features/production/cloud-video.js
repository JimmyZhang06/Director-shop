import { editorState } from '../storyboard/state.js';
import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';
import { hasSavedStoryboard } from '../projects/cloud.js';

const labels = { queued: '排队中', submitting: '正在提交', processing: '生成中', completed: '已完成', failed: '生成失败' };
const reviewLabels = { pending: '待审核', approved: '已通过', rejected: '已拒绝' };
const roles = new Set(['workspace_owner', 'workspace_admin', 'creator']);
let dialog;

export function openCloudVideos() {
  if (!dialog) dialog = setupDialog();
  dialog.openFor(state.cloudProject);
}

export function closeCloudVideos() {
  dialog?.close();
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
      <label class="block text-sm">生成内容
        <select name="kind" class="tool-input bg-white/80"><option value="videos">视频</option><option value="images">关键帧图片</option></select>
      </label>
      <label data-reference class="block text-sm" hidden>商品参考图
        <select name="reference" class="tool-input bg-white/80"></select>
      </label>
      <div data-video-settings class="space-y-2">
        <label class="block text-sm">已审核关键帧
          <select name="keyframe" class="tool-input bg-white/80"></select>
        </label>
        <label class="block text-sm">时长（秒）
          <input name="duration" type="number" min="3" max="15" value="5" class="tool-input bg-white/80">
        </label>
        <label class="block text-sm">画幅
          <select name="ratio" class="tool-input bg-white/80"><option>9:16</option><option>16:9</option><option>1:1</option></select>
        </label>
      </div>
      <p class="text-sm text-ink-secondary">每个任务占用对应能力的 1 次额度，供应商按请求计费。</p>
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
  const pending = new Map();
  let timer;
  let session = 0;
  let lifetime;
  let refreshRequest;
  let images = [];

  function updateInputs() {
    const isImage = form.elements.kind.value === 'images';
    panel.querySelector('[data-reference]').hidden = !isImage;
    panel.querySelector('[data-video-settings]').hidden = isImage;
    form.elements.duration.disabled = isImage;
    const selector = form.elements.keyframe;
    const lastValue = selector.value;
    const approved = images.filter(job => job.asset_id && job.review === 'approved' &&
      job.shot_id === form.elements.shot.value && job.version === project.versions.at(-1).number);
    selector.replaceChildren(new Option('使用文字提示词', ''), ...approved.map(job =>
      new Option(`已审核 · ${new Date(job.created_at).toLocaleString()}`, job.asset_id)));
    if (approved.some(job => job.asset_id === lastValue)) selector.value = lastValue;
    if (selector.value) form.elements.ratio.value = '9:16';
    form.elements.ratio.disabled = Boolean(selector.value);
  }

  function contentUrl(current, job) {
    return `/api/v1/workspaces/${current.workspace_id}/assets/${job.asset_id}/content`;
  }

  function render(jobs, current) {
    const existing = new Map([...list.children].map(element => [element.dataset.id, element]));
    const rows = jobs.map(job => {
      const item = existing.get(job.id) ?? document.createElement('li');
      const fingerprint = [job.status, job.review, current.versions.at(-1).number].join(':');
      if (item.dataset.status === fingerprint) return item;
      item.dataset.id = job.id;
      item.dataset.status = fingerprint;
      item.className = 'rounded-xl border border-ink-primary/10 bg-white/60 p-3 text-sm';
      const version = current.versions.find(entry => entry.number === job.version);
      const index = version?.shots.findIndex(shot => shot.id === job.shot_id) ?? -1;
      const text = document.createElement('p');
      text.textContent = `v1.${job.version} · ${index < 0 ? job.shot_id : `第 ${index + 1} 镜`} · ${job.review ? "关键帧" : "视频"} · ${labels[job.status]}${job.asset_id && job.review ? ` · ${reviewLabels[job.review]}` : ""}`;
      item.replaceChildren(text);
      if (job.review && job.asset_id) {
        const image = document.createElement('img');
        image.src = contentUrl(current, job);
        image.alt = '生成的镜头关键帧';
        image.loading = 'lazy';
        image.className = 'my-2 max-h-56 w-full rounded-lg object-contain';
        item.append(image);
        if ((roles.has(current.role) || current.role === 'editor') && job.version === current.versions.at(-1).number) {
          for (const [review, title] of [['approved', '通过审核'], ['rejected', '拒绝使用']]) {
            const button = document.createElement('button');
            button.className = 'account-option mr-2';
            button.type = 'button';
            button.textContent = title;
            button.disabled = job.review === review;
            button.addEventListener('click', async () => {
              const token = session;
              button.disabled = true;
              try {
                await api(`/projects/${current.id}/images/${job.id}/review`, { method: 'PUT', body: { review } });
                await refresh(current, token);
              } catch (error) {
                if (token === session) status.textContent = error.message;
                button.disabled = false;
              }
            });
            item.append(button);
          }
        }
      }
      if (!job.review && (job.asset_id || job.video_url)) {
        const video = document.createElement('video');
        video.src = job.asset_id ? contentUrl(current, job) : job.video_url;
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
    if (token !== session || project !== current || !panel.open) return;
    clearTimeout(timer);
    refreshRequest?.abort();
    const controller = refreshRequest = new AbortController();
    const {signal} = controller;
    try {
      const [videos, keyframes] = await Promise.all([
        api(`/projects/${current.id}/videos`, {signal}), api(`/projects/${current.id}/images`, {signal}),
      ]);
      if (signal.aborted || token !== session || !panel.open) return;
      images = keyframes;
      updateInputs();
      const jobs = [...videos, ...keyframes].sort((first, second) => second.created_at.localeCompare(first.created_at));
      render(jobs, current);
      if (jobs.some(job => ['queued', 'submitting', 'processing'].includes(job.status))) {
        timer = setTimeout(() => refresh(current, token), 5000);
      }
    } catch (error) {
      if (!signal.aborted && token === session && panel.open) {
        status.textContent = error.message;
        if (!error.status || error.status >= 500) timer = setTimeout(() => refresh(current, token), 10000);
      }
    }
  }

  function close() {
    if (!panel.open) return;
    session += 1;
    clearTimeout(timer);
    refreshRequest?.abort();
    lifetime?.abort();
    list.querySelectorAll('video').forEach(video => video.pause());
    list.replaceChildren();
    panel.close();
  }
  panel.querySelector('[data-close]').addEventListener('click', close);
  panel.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  for (const name of ['kind', 'shot', 'keyframe']) form.elements[name].addEventListener('change', updateInputs);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (project !== state.cloudProject || !hasSavedStoryboard() || project.busy) {
      status.textContent = '请先保存当前分镜，再提交生成。';
      return;
    }
    const token = session;
    const current = project;
    const kind = form.elements.kind.value;
    const fields = { shot_id: form.elements.shot.value, expected_revision: current.revision, confirmed: true };
    if (kind === 'images') fields.source_asset_id = form.elements.reference.value || null;
    else Object.assign(fields, {
      keyframe_asset_id: form.elements.keyframe.value || null, duration_seconds: Number(form.elements.duration.value),
      aspect_ratio: form.elements.ratio.value,
    });
    const signature = JSON.stringify([kind, fields]);
    const key = JSON.stringify([current.id, signature]);
    const body = pending.get(key) ?? {...fields, request_key: crypto.randomUUID()};
    pending.set(key, body);
    submit.disabled = true;
    status.textContent = '正在提交…';
    try {
      await api(`/projects/${current.id}/${kind}`, { method: 'POST', body });
      pending.delete(key);
      if (token !== session) return;
      form.elements.confirmed.checked = false;
      status.textContent = '已加入生成队列，可关闭窗口稍后查看。';
      await refresh(current, token);
    } catch (error) {
      if (token === session) status.textContent = error.message;
    } finally {
      if (token === session) submit.disabled = false;
    }
  });

  return {
    close,
    openFor(current) {
      if (panel.open) return;
      project = current;
      lifetime = new AbortController();
      const token = ++session;
      submit.disabled = false;
      images = [];
      const allowed = roles.has(current.role);
      const saved = hasSavedStoryboard();
      form.hidden = !allowed || !saved;
      status.textContent = !allowed ? '当前角色可以查看视频记录。' :
        saved ? '' : '请先保存当前分镜，再提交生成。';
      const shots = current.versions.at(-1).shots;
      form.elements.shot.replaceChildren(...shots.map((shot, index) => new Option(`第 ${index + 1} 镜 · ${shot.role}`, shot.id)));
      if (shots.some(shot => shot.id === editorState.activeShotId)) form.elements.shot.value = editorState.activeShotId;
      form.elements.confirmed.checked = false;
      list.replaceChildren();
      form.elements.reference.replaceChildren(new Option('不使用参考图', ''));
      updateInputs();
      panel.showModal();
      refresh(current, token);
      if (allowed) api(`/workspaces/${current.workspace_id}/assets?kind=product_image`, {signal: lifetime.signal}).then(assets => {
        if (token === session) form.elements.reference.append(...assets.map(asset => new Option(asset.name, asset.id)));
      }).catch(error => { if (token === session) status.textContent = error.message; });
    },
  };
}
