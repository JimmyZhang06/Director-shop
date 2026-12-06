import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';

const fieldLabels = {
  role: '用途', duration: '时长', shotSize: '景别', cameraMotion: '运镜', lighting: '光线',
  transition: '转场', script: '口播', prompt: '画面提示词', image: '主图', altImage: '备选图', image_prompt: '关键帧提示词', video_prompt: '视频提示词',
};

function describeChanges(before, after) {
  const previous = new Map(before.map(shot => [shot.id, shot]));
  const nextIds = new Set(after.map(shot => shot.id));
  const changes = after.flatMap((shot, index) => {
    const old = previous.get(shot.id);
    if (!old) return [`新增第 ${index + 1} 镜 · ${shot.role}`];
    return Object.entries(fieldLabels).flatMap(([key, label]) => old[key] === shot[key] ? [] :
      [`第 ${index + 1} 镜 · ${label}：${old[key] || '空'} → ${shot[key] || '空'}`]);
  });
  before.forEach((shot, index) => {
    if (!nextIds.has(shot.id)) changes.push(`移除原第 ${index + 1} 镜 · ${shot.role}`);
  });
  if (before.map(shot => shot.id).join() !== after.map(shot => shot.id).join()) {
    changes.push(`镜头顺序：${after.map(shot => shot.role).join(' → ')}`);
  }
  return changes;
}

export function initPlanner({ refreshProject, saved }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog milk-card text-ink-primary';
  dialog.setAttribute('aria-labelledby', 'plannerTitle');
  dialog.innerHTML = `
    <header class="relative pr-10">
      <button type="button" data-close class="floating-pill account-close" aria-label="关闭">×</button>
      <h2 id="plannerTitle" class="font-serif text-2xl">导演分镜规划</h2>
    </header>
    <details class="mt-4">
      <summary class="cursor-pointer">创意简报</summary>
      <form data-brief class="mt-2 grid gap-2">
        <label class="account-field">创作目标<input name="goal" maxlength="240"></label>
        <label class="account-field">发布平台<input name="platform" maxlength="240"></label>
        <label class="account-field">风格<input name="tone" maxlength="240"></label>
        <label class="account-field">避免事项（每行一项）<textarea name="avoid" class="tool-input"></textarea></label>
        <button class="account-option" type="submit">保存简报</button>
      </form>
    </details>
    <form data-plan class="mt-4 grid gap-3">
      <label class="account-field">参考商品（最多 4 项）
        <select name="products" multiple size="3" class="tool-input"></select>
      </label>
      <label class="account-field">风格参考片（最多 3 项）
        <select name="references" multiple size="2" class="tool-input"></select>
      </label>
      <label class="account-field">创作指令
        <textarea name="text" maxlength="2000" required class="tool-input" rows="3"></textarea>
      </label>
      <button class="voice-orb account-submit" type="submit">获取分镜方案</button>
    </form>
    <p role="status" class="account-status"></p>
    <section data-preview hidden class="mt-4 space-y-2">
      <h3 class="font-serif text-lg">方案预览</h3>
      <p data-message class="text-sm"></p>
      <ul data-diff class="grid gap-2 text-sm"></ul>
      <div class="flex gap-2">
        <button class="voice-orb account-submit flex-1" type="button" data-confirm>确认写入分镜</button>
        <button class="account-option" type="button" data-cancel>撤销方案</button>
      </div>
    </section>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const brief = find('[data-brief]');
  const form = find('[data-plan]');
  const status = find('[role=status]');
  const preview = find('[data-preview]');
  const confirm = find('[data-confirm]');
  const cancel = find('[data-cancel]');
  let project;
  let run;
  let ready = false;
  let busy = false;
  let draftRequest;
  let lifetime;

  function updateControls() {
    for (const control of [...brief.elements, ...form.elements]) control.disabled = busy || !ready;
    confirm.disabled = busy || run?.status !== 'awaiting_confirmation' || project?.revision !== run?.expected_revision;
    cancel.disabled = busy || !['planning', 'awaiting_confirmation', 'needs_clarification'].includes(run?.status);
  }

  const path = () => `/projects/${project.id}`;
  const runPath = () => path() + '/agent/runs';

  function render(next) {
    run = next;
    preview.hidden = !next;
    if (!next) return;
    const plan = next.plan;
    find('[data-message]').textContent = plan ? `${plan.mock ? '[Mock] ' : ''}${plan.message}` :
      next.status === 'failed' ? '模型未返回有效方案，请调整指令重试。' : '正在生成方案。';
    const changes = plan?.questions.length ? plan.questions : plan ?
      describeChanges(project.versions.at(-1).shots, plan.proposed_shots) : [];
    find('[data-diff]').replaceChildren(...changes.map(change => {
      const item = document.createElement('li');
      item.textContent = change;
      item.className = 'rounded-lg bg-white/70 p-2 break-words';
      return item;
    }));
    confirm.hidden = next.status !== 'awaiting_confirmation';
    cancel.hidden = !['planning', 'awaiting_confirmation', 'needs_clarification'].includes(next.status);
    if (next.status === 'awaiting_confirmation' && next.expected_revision !== project.revision) {
      status.textContent = '方案基于旧版本，请重新规划。';
    }
  }

  async function act(action) {
    if (busy) return;
    const {signal} = lifetime;
    const current = project;
    const active = () => !signal.aborted && project === current && state.cloudProject?.id === current.id;
    busy = true;
    updateControls();
    status.textContent = '处理中…';
    try {
      const message = await action(active, signal);
      if (active()) status.textContent = message ?? '';
    } catch (error) {
      if (active()) status.textContent = error.message;
    } finally {
      if (!signal.aborted) {
        busy = false;
        updateControls();
      }
    }
  }

  function close() {
    if (!dialog.open) return;
    lifetime.abort();
    busy = false;
    dialog.close();
  }
  find('[data-close]').addEventListener('click', close);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  brief.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(brief));
    act(async (active, signal) => {
      values.avoid = values.avoid.split('\n').map(line => line.trim()).filter(Boolean);
      const updated = await api(path() + '/brief', {
        method: 'PUT', signal, body: { ...values, expected_revision: project.revision },
      });
      if (!active()) return;
      project.revision = updated.revision;
      draftRequest = null;
      return '简报已保存。';
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const ids = [...form.elements.products.selectedOptions].map(option => option.value);
    const references = [...form.elements.references.selectedOptions].map(option => option.value);
    const text = form.elements.text.value.trim();
    act(async (active, signal) => {
      if (ids.length > 4 || references.length > 3) throw new Error('最多选择 4 项商品和 3 条参考片。');
      if (!saved() || project !== state.cloudProject) throw new Error('请先保存并重新打开当前分镜。');
      const signature = JSON.stringify([project.revision, text, ids, references]);
      if (draftRequest?.signature !== signature) draftRequest = { signature, key: crypto.randomUUID() };
      const next = await api(runPath(), { method: 'POST', signal, timeout: 90000, body: {
        text, product_ids: ids, reference_ids: references, expected_revision: project.revision, request_key: draftRequest.key,
      } });
      if (!active()) return;
      render(next);
      if (run.status !== 'planning') draftRequest = null;
      return run.status === 'awaiting_confirmation' ? '请检查修改内容后确认。' : '';
    });
  });
  confirm.addEventListener('click', () => act(async (active, signal) => {
    if (!saved()) throw new Error('请先保存当前分镜，再确认方案。');
    await api(`${runPath()}/${run.id}/confirm`, { method: 'POST', signal });
    if (!active()) return;
    await refreshProject(project.id, signal);
    if (!active()) return;
    project = state.cloudProject;
    render(null);
    return '已保存导演分镜。';
  }));
  cancel.addEventListener('click', () => act(async (active, signal) => {
    await api(`${runPath()}/${run.id}/cancel`, { method: 'POST', signal });
    if (!active()) return;
    render(null);
    draftRequest = null;
    return '方案已撤销。';
  }));

  function open() {
    if (busy || dialog.open) return;
    project = state.cloudProject;
    lifetime = new AbortController();
    draftRequest = null;
    ready = false;
    form.reset();
    render(null);
    dialog.showModal();
    act(async (active, signal) => {
      const [details, products, references, runs] = await Promise.all([
        api(path() + '/brief', {signal}), api(`/workspaces/${project.workspace_id}/products`, {signal}),
        api(`/workspaces/${project.workspace_id}/references`, {signal}), api(runPath(), {signal}),
      ]);
      if (!active()) return;
      if (details.revision !== project.revision) throw new Error('项目已更新，请重新打开云端项目。');
      for (const name of ['goal', 'platform', 'tone', 'avoid']) {
        const value = details.brief[name];
        brief.elements[name].value = Array.isArray(value) ? value.join('\n') : value ?? '';
      }
      form.elements.products.replaceChildren(...products.filter(item => item.status === 'active')
        .map(item => new Option(item.name, item.id)));
      form.elements.references.replaceChildren(...references.filter(item => item.analysis_status === 'succeeded')
        .map(item => new Option(item.name, item.id)));
      const latest = runs.find(item => ['planning', 'awaiting_confirmation', 'needs_clarification'].includes(item.status));
      render(latest);
      ready = true;
      return latest?.status === 'planning' ? '方案处理中，可稍后重新打开查看。' : '';
    });
  }
  return {open, close};
}
