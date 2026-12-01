import { admin } from '../../services/admin-api.js';

const capabilities = {
  'llm.chat': '对话',
  'speech.stt': '语音识别',
  'speech.tts': '语音合成',
  'image.generate': '图像生成',
  'video.generate': '视频生成',
};
const roles = {
  workspace_owner: '所有者', workspace_admin: '工作空间管理员',
  creator: '创作者', editor: '编辑者', viewer: '只读成员',
};
const kinds = { mock: 'Mock · 开发测试', openai_compatible: 'OpenAI 兼容', fal_video: 'fal · Kling 视频' };

const inputStyle = 'w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm';
const buttonStyle = 'rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-800 disabled:opacity-50';

function node(tag, content, className = '') {
  const element = document.createElement(tag);
  element.textContent = content;
  element.className = className;
  return element;
}

function field(form, name, title, options = {}) {
  const label = node('label', title, 'grid content-start gap-1 text-sm text-zinc-300');
  const control = node(options.choices ? 'select' : 'input', '', inputStyle);
  control.name = name;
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
  const button = node('button', label, buttonStyle);
  button.type = type;
  if (callback) button.addEventListener('click', callback);
  return button;
}

export async function mountAdmin(root) {
  root.className = 'min-h-screen overflow-auto bg-zinc-950 text-zinc-100';
  document.title = 'DIRECTOR · 管理后台';
  root.innerHTML = `
    <main class="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-8">
      <header class="admin-header flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-2xl font-semibold">管理后台</h1>
        <a class="text-sm text-zinc-300 underline" href="/">返回工作台</a>
      </header>
      <p role="status" class="text-sm text-zinc-300">正在检查权限…</p>
      <div data-content class="grid gap-6"></div>
    </main>`;
  const status = root.querySelector('[role="status"]');
  const content = root.querySelector('[data-content]');
  let data;
  let writable;

  async function refresh() {
    const keys = ['providers', 'models', 'routes', 'policies', 'audit', 'video-usage'];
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

  function section(title) {
    const panel = node('section', '', 'grid gap-4 rounded-2xl border border-zinc-800 bg-zinc-950 p-5');
    panel.append(node('h2', title, 'text-lg font-medium'));
    content.append(panel);
    return panel;
  }

  function editForm(panel, title, populate, save) {
    const details = node('details', '', 'rounded-lg border border-zinc-800 p-3');
    details.append(node('summary', title, 'cursor-pointer text-sm'));
    const form = node('form', '', 'mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3');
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
    const providersPanel = section('服务商');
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

    const modelsPanel = section('模型');
    if (writable && data.providers.length) modelForm(modelsPanel);
    for (const model of data.models) {
      modelsPanel.append(node('p', `${model.label} · ${capabilities[model.capability]} · ${model.enabled ? '已启用' : '已停用'}`, 'text-sm'));
      if (writable) modelForm(modelsPanel, model);
    }

    const routesPanel = section('能力路由');
    for (const [capability, title] of Object.entries(capabilities)) {
      const matches = data.models.filter(item => item.capability === capability);
      const options = Object.fromEntries(matches.map(item => [item.id, item.label]));
      const route = data.routes.find(item => item.capability === capability);
      const summary = route ? `${options[route.primary_model_id]} / ${options[route.fallback_model_id] ?? '无备用'}` : '未配置';
      routesPanel.append(node('p', `${title} · ${summary}`, 'text-sm'));
      if (writable && matches.length) routeForm(routesPanel, capability, route, options);
    }

    const policyPanel = section('角色额度');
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
      const mailPanel = section('邮件服务');
      const { host, port, sender, starttls } = data.email;
      mailPanel.append(node('p', `${host}:${port} · ${sender} · ${starttls ? 'STARTTLS' : '无 STARTTLS'}`, 'text-sm'));
      const test = action('发送测试邮件到当前账号', () => run(test, async () => {
        const result = await admin.save('email/test', undefined, 'POST');
        return result.ok ? '测试邮件已发送' : '邮件发送失败';
      }));
      mailPanel.append(test);
    }

    const videoUsage = section('视频额度用量 · 今日 UTC');
    const usage = data['video-usage'];
    const total = Object.values(usage).reduce((count, value) => count + value, 0);
    videoUsage.append(node('p', `已占用 ${total} 次 · 处理中 ${(usage.queued ?? 0) + (usage.submitting ?? 0) + (usage.processing ?? 0)} · 完成 ${usage.completed ?? 0} · 失败 ${usage.failed ?? 0}`, 'text-sm'));

    const auditPanel = section('近期审计记录');
    for (const item of data.audit) {
      const timestamp = new Date(item.created_at).toLocaleString();
      auditPanel.append(node('p', `${timestamp} · ${item.action} · ${item.target}`, 'break-all text-sm text-zinc-300'));
    }
  }

  try {
    writable = (await admin.get('me')).role === 'platform_super_admin';
    await refresh();
    status.textContent = writable ? '' : '运营只读权限';
  } catch (error) {
    status.textContent = error.status === 401 ? '请先在工作台登录，再进入管理后台。' : error.message;
  }
}
