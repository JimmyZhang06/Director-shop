import { skyBackground } from '../../app/shell.js';
import { initCustomSelects } from '../../shared/select.js';
import { admin } from '../../services/admin-api.js';

const capabilities = {
  'llm.chat': '对话',
  'speech.stt': '语音识别',
  'speech.tts': '语音合成',
  'image.generate': '图像生成',
  'video.generate': '视频生成',
  'vision.analyze': '参考片分析',
};
const roles = {
  workspace_owner: '所有者', workspace_admin: '工作空间管理员',
  creator: '创作者', editor: '编辑者', viewer: '只读成员',
};
const kinds = { mock: 'Mock · 开发测试', openai_compatible: 'OpenAI 兼容', fal_video: 'fal · 图片与视频' };

const inputStyle = 'tool-input min-w-0 bg-white/85 text-base sm:text-sm';
const buttonStyle = 'floating-pill min-h-11 w-fit max-w-full px-4 py-2 text-sm text-ink-primary disabled:opacity-50';

function node(tag, content, className = '') {
  const element = document.createElement(tag);
  element.textContent = content;
  element.className = className;
  return element;
}

function field(form, name, title, options = {}) {
  const label = node('label', title, 'grid min-w-0 content-start gap-1.5 text-sm text-ink-secondary');
  const control = node(options.choices ? 'select' : 'input', '', inputStyle);
  control.name = name;
  if (options.choices) control.setAttribute('aria-label', title);
  if (options.choices) {
    for (const [value, text] of Object.entries(options.choices)) {
      control.append(new Option(text, value));
    }
  } else {
    control.type = options.type ?? 'text';
  }
  control.value = options.value ?? '';
  control.required = options.required ?? true;
  control.disabled = options.disabled ?? false;
  if (options.min !== undefined) control.min = options.min;
  if (options.max !== undefined) control.max = options.max;
  if (options.maxLength !== undefined) control.maxLength = options.maxLength;
  control.placeholder = options.placeholder ?? '';
  if (options.type === 'password') control.autocomplete = 'new-password';
  label.append(control);
  form.append(label);
  return control;
}

function enabledField(form, value) {
  field(form, 'enabled', '状态', {
    choices: { on: '启用', off: '停用' }, value: value === false ? 'off' : 'on',
  });
}

function action(label, callback, type = 'button') {
  const button = node('button', label, type === 'submit'
    ? 'voice-orb min-h-11 w-fit self-end rounded-full px-5 py-2 text-sm text-white disabled:opacity-50' : buttonStyle);
  button.type = type;
  if (callback) button.addEventListener('click', callback);
  return button;
}

export async function mountAdmin(root) {
  root.className = 'admin-workspace min-h-screen text-ink-primary';
  document.title = 'DIRECTOR · 管理后台';
  root.innerHTML = `
    ${skyBackground}
    <main class="relative z-10 mx-auto flex max-w-6xl flex-col gap-5 px-4 pb-8 sm:px-8">
      <header class="admin-header grid gap-3">
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h1 class="font-serif text-2xl sm:text-3xl font-normal">管理后台</h1>
          <a class="floating-pill inline-flex min-h-11 items-center px-4 text-sm" href="/">返回工作台</a>
        </div>
        <nav class="admin-section-nav hidden gap-1.5 overflow-x-auto rounded-full p-1.5" aria-label="管理后台栏目"></nav>
      </header>
      <p role="status" class="admin-status milk-card rounded-2xl px-4 py-3 text-sm text-ink-secondary">正在检查权限…</p>
      <div data-content class="grid min-w-0 gap-5 lg:grid-cols-2"></div>
    </main>`;
  const status = root.querySelector('[role="status"]');
  const content = root.querySelector('[data-content]');
  const navigation = root.querySelector('.admin-section-nav');
  initCustomSelects(root);
  let data;
  let writable;

  async function refresh() {
    const keys = ['providers', 'models', 'routes', 'policies', 'audit', 'video-usage', 'ai-usage'];
    if (writable) keys.push('email');
    const results = await Promise.all(keys.map(key => admin.get(key)));
    data = Object.fromEntries(keys.map((key, index) => [key, results[index]]));
    render();
  }

  async function run(button, operation, reload = true) {
    button.disabled = true;
    status.textContent = '处理中…';
    try {
      const message = await operation();
      if (reload) await refresh();
      status.textContent = message ?? '已保存';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  function section(id, title, wide = false) {
    const panel = node('section', '', `admin-panel milk-card grid min-w-0 content-start gap-4 rounded-[26px] p-4 sm:p-6 ${wide ? 'lg:col-span-2' : ''}`);
    panel.id = id;
    const heading = node('h2', title, 'font-serif text-xl font-normal');
    heading.id = `${id}-title`;
    panel.setAttribute('aria-labelledby', heading.id);
    panel.append(heading);
    content.append(panel);

    const link = node('a', title, 'admin-section-link shrink-0 rounded-full px-3 py-1.5 text-sm');
    link.href = `#${id}`;
    navigation.append(link);
    return panel;
  }

  function editForm(panel, title, populate, save) {
    const details = node('details', '', 'admin-details rounded-2xl border border-ink-primary/10 bg-white/55 p-3 sm:p-4');
    details.append(node('summary', title, 'cursor-pointer text-sm font-medium'));
    const form = node('form', '', 'mt-4 grid min-w-0 gap-3 sm:grid-cols-2');
    const read = populate(form);
    const button = action('保存', null, 'submit');
    form.append(button);
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(button, () => save(read(new FormData(form))));
    });
    details.append(form);
    panel.append(details);
  }

  function providerForm(panel, provider = {}) {
    editForm(panel, provider.id ? `编辑 ${provider.name}` : '新增服务商', form => {
      field(form, 'name', '名称', { value: provider.name, maxLength: 120 });
      const kind = field(form, 'kind', '适配器', {
        choices: kinds, value: provider.kind ?? 'mock', disabled: Boolean(provider.id),
      });
      const url = field(form, 'base_url', 'HTTPS 地址', {
        type: 'url', value: provider.base_url, placeholder: 'https://api.openai.com/v1',
      });
      const key = field(form, 'api_key', 'API Key', {
        type: 'password', maxLength: 4096, placeholder: provider.key_mask ?? '',
      });
      field(form, 'timeout_seconds', '超时（秒）', {
        type: 'number', min: 1, max: 30, value: provider.timeout_seconds ?? 15,
      });
      enabledField(form, provider.enabled);

      function updateFields() {
        const mock = kind.value === 'mock';
        url.disabled = key.disabled = mock;
        url.readOnly = kind.value === 'fal_video';
        if (url.readOnly) url.value = 'https://queue.fal.run';
        else if (url.value === 'https://queue.fal.run') url.value = '';
        key.required = !mock && !provider.key_mask;
      }
      kind.addEventListener('change', updateFields);
      updateFields();
      return values => ({
        name: values.get('name'), kind: kind.value, base_url: values.get('base_url') || null,
        api_key: values.get('api_key') || null,
        timeout_seconds: Number(values.get('timeout_seconds')), enabled: values.get('enabled') === 'on',
      });
    }, body => admin.save(provider.id ? `providers/${provider.id}` : 'providers', body, provider.id ? 'PUT' : 'POST')
      .then(() => '服务商配置已保存'));
  }

  function modelForm(panel, model = {}) {
    editForm(panel, model.id ? `编辑 ${model.label}` : '新增模型', form => {
      const providerOptions = Object.fromEntries(data.providers.map(item => [item.id, item.name]));
      field(form, 'provider_id', '服务商', {
        choices: providerOptions, value: model.provider_id ?? data.providers[0]?.id,
      });
      field(form, 'label', '显示名称', { value: model.label, maxLength: 120 });
      field(form, 'model_id', '供应商模型 ID', { value: model.model_id, maxLength: 160 });
      const capability = field(form, 'capability', '能力类型', {
        choices: capabilities, value: model.capability ?? 'llm.chat', disabled: Boolean(model.id),
      });
      field(form, 'parameters', '模型参数（JSON）', {
        value: JSON.stringify(model.parameters ?? {}), maxLength: 4000,
      });
      enabledField(form, model.enabled);
      return values => {
        let parameters;
        try {
          parameters = JSON.parse(values.get('parameters'));
        } catch {
          throw new Error('模型参数须为有效 JSON');
        }
        return {
          provider_id: values.get('provider_id'), label: values.get('label'), model_id: values.get('model_id'),
          capability: capability.value, parameters, enabled: values.get('enabled') === 'on',
        };
      };
    }, body => admin.save(model.id ? `models/${model.id}` : 'models', body, model.id ? 'PUT' : 'POST')
      .then(() => '模型配置已保存'));
  }

  function routeForm(panel, capability, route, options) {
    editForm(panel, capabilities[capability], form => {
      field(form, 'primary_model_id', '默认模型', {
        choices: { '': '请选择', ...options }, value: route?.primary_model_id,
      });
      field(form, 'fallback_model_id', '备用模型', {
        choices: { '': '无', ...options }, value: route?.fallback_model_id, required: false,
      });
      return values => ({
        primary_model_id: values.get('primary_model_id'), fallback_model_id: values.get('fallback_model_id') || null,
      });
    }, body => admin.save(`routes/${capability}`, body).then(() => '路由配置已保存'));
  }

  function render() {
    content.replaceChildren();
    navigation.replaceChildren();
    navigation.classList.replace('hidden', 'flex');
    const providersPanel = section('admin-providers', '服务商');
    if (!data.providers.length) providersPanel.append(node('p', '暂无服务商', 'text-sm text-ink-secondary'));
    if (writable) providerForm(providersPanel);
    for (const provider of data.providers) {
      const state = provider.enabled ? '已启用' : '已停用';
      providersPanel.append(node('p', `${provider.name} · ${kinds[provider.kind]} · ${state} · ${provider.key_mask ?? '无密钥'}`, 'text-sm'));
      if (!writable) continue;
      providerForm(providersPanel, provider);
      if (provider.enabled && provider.kind !== 'fal_video') {
        const test = action(`测试 ${provider.name}`, () => run(test, async () => {
          const result = await admin.save(`providers/${provider.id}/test`, undefined, 'POST');
          const label = result.mock ? 'Mock 测试' : '连接测试';
          return `${label}${result.ok ? '通过' : '失败'}`;
        }));
        providersPanel.append(test);
      }
    }

    const modelsPanel = section('admin-models', '模型');
    if (!data.models.length) modelsPanel.append(node('p', '暂无模型', 'text-sm text-ink-secondary'));
    if (writable && data.providers.length) modelForm(modelsPanel);
    for (const model of data.models) {
      modelsPanel.append(node('p', `${model.label} · ${capabilities[model.capability]} · ${model.enabled ? '已启用' : '已停用'}`, 'text-sm'));
      if (writable) modelForm(modelsPanel, model);
    }

    const routesPanel = section('admin-routing', '能力路由');
    for (const [capability, title] of Object.entries(capabilities)) {
      const matches = data.models.filter(item => item.capability === capability);
      const options = Object.fromEntries(matches.map(item => [item.id, item.label]));
      const route = data.routes.find(item => item.capability === capability);
      const summary = route ? `${options[route.primary_model_id]} / ${options[route.fallback_model_id] ?? '无备用'}` : '未配置';
      routesPanel.append(node('p', `${title} · ${summary}`, 'text-sm'));
      if (writable && matches.length) routeForm(routesPanel, capability, route, options);
    }

    const policyPanel = section('admin-quotas', '角色额度');
    if (!data.policies.length) policyPanel.append(node('p', '暂无额度配置', 'text-sm text-ink-secondary'));
    for (const policy of data.policies) {
      policyPanel.append(node('p', `${capabilities[policy.capability]} · ${roles[policy.role]} · ${policy.daily_limit} 次/日`, 'text-sm'));
    }
    if (writable) editForm(policyPanel, '设置每日调用次数', form => {
      field(form, 'capability', '能力', { choices: capabilities, value: 'llm.chat' });
      field(form, 'role', '角色', { choices: roles, value: 'creator' });
      field(form, 'daily_limit', '每日次数（0 为禁用）', { type: 'number', min: 0, max: 100000, value: 0 });
      return values => ({
        capability: values.get('capability'), role: values.get('role'), daily_limit: Number(values.get('daily_limit')),
      });
    }, ({ capability, role, daily_limit }) => admin.save(`policies/${capability}/${role}`, { daily_limit })
      .then(() => '角色额度已保存'));

    if (writable) {
      const mailPanel = section('admin-email', '邮件服务');
      const { host, port, sender, starttls } = data.email;
      mailPanel.append(node('p', `${host}:${port} · ${sender} · ${starttls ? 'STARTTLS' : '无 STARTTLS'}`, 'text-sm'));
      const test = action('发送测试邮件到当前账号', () => run(test, async () => {
        const result = await admin.save('email/test', undefined, 'POST');
        return result.ok ? '测试邮件已发送' : '邮件发送失败';
      }));
      mailPanel.append(test);
    }

    const videoUsage = section('admin-video', '视频用量');
    const usage = data['video-usage', 'ai-usage'];
    const total = Object.values(usage).reduce((count, value) => count + value, 0);
    videoUsage.append(node('p', '今日 UTC', 'text-sm text-ink-secondary'));
    const metrics = node('dl', '', 'grid grid-cols-2 gap-2');
    for (const [title, value] of [
      ['已占用', total],
      ['处理中', (usage.queued ?? 0) + (usage.submitting ?? 0) + (usage.processing ?? 0)],
      ['完成', usage.completed ?? 0],
      ['失败', usage.failed ?? 0],
    ]) {
      const metric = node('div', '', 'rounded-2xl bg-white/65 px-3 py-3');
      metric.append(node('dt', title, 'text-xs text-ink-secondary'), node('dd', String(value), 'mt-1 font-serif text-xl'));
      metrics.append(metric);
    }
    videoUsage.append(metrics);

    const modelUsage = section('模型调用 · 今日 UTC');
    for (const row of data['ai-usage']) {
      const success = Math.round(100 * row.succeeded / row.calls);
      modelUsage.append(node('p', `${capabilities[row.capability] ?? row.capability} · ${row.label ?? '历史任务'} · ${row.calls} 次 · 成功率 ${success}% · 平均 ${row.mean_ms} ms · Token ${row.tokens ?? '未上报'} · 预估 USD ${row.estimated_usd ?? '未配置'}`, 'text-sm'));
    }
    if (!data['ai-usage'].length) modelUsage.append(node('p', '今日暂无调用记录', 'text-sm'));

    const auditPanel = section('admin-audit', '近期审计', true);
    if (!data.audit.length) auditPanel.append(node('p', '暂无审计记录', 'text-sm text-ink-secondary'));
    for (const item of data.audit) {
      const timestamp = new Date(item.created_at).toLocaleString();
      auditPanel.append(node('p', `${timestamp} · ${item.action} · ${item.target}`, 'break-words border-b border-ink-primary/10 pb-3 text-sm text-ink-secondary'));
    }
  }

  try {
    writable = (await admin.get('me')).role === 'platform_super_admin';
    await refresh();
    status.textContent = writable ? '' : '运营只读权限';
    if (location.hash.startsWith('#admin-')) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
  } catch (error) {
    status.textContent = error.status === 401 ? '请先在工作台登录，再进入管理后台。' : error.message;
  }
}
