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
const pages = {
  overview: { title: '配置概览', path: '/admin', keys: [] },
  providers: { title: '服务商', path: '/admin/providers', keys: ['providers', 'provider-options'] },
  models: { title: '模型', path: '/admin/models', keys: ['models', 'providers', 'provider-options'] },
  routes: { title: '能力路由', path: '/admin/routes', keys: ['routes', 'models', 'providers'] },
  quotas: { title: '角色额度', path: '/admin/quotas', keys: ['policies'] },
  email: { title: '邮件服务', path: '/admin/email', keys: ['email'], writerOnly: true },
  video: { title: '视频用量', path: '/admin/video-usage', keys: ['video-usage'] },
  usage: { title: '模型调用', path: '/admin/ai-usage', keys: ['ai-usage'] },
  audit: { title: '近期审计', path: '/admin/audit', keys: ['audit'] },
};
const legacyPages = {
  '#admin-providers': 'providers', '#admin-models': 'models', '#admin-routing': 'routes',
  '#admin-quotas': 'quotas', '#admin-email': 'email', '#admin-video': 'video', '#admin-audit': 'audit',
};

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

function setOptions(select, choices, value) {
  select.replaceChildren(...Object.entries(choices).map(([id, label]) => new Option(label, id)));
  if (Object.hasOwn(choices, value)) select.value = value;
}

function action(label, callback, type = 'button') {
  const button = node('button', label, type === 'submit'
    ? 'voice-orb min-h-11 w-fit self-end rounded-full px-5 py-2 text-sm text-white disabled:opacity-50' : buttonStyle);
  button.type = type;
  if (callback) button.addEventListener('click', callback);
  return button;
}

export async function mountAdmin(root) {
  const path = location.pathname.replace(/\/$/, '');
  const legacy = path === '/admin' ? legacyPages[location.hash] : undefined;
  const page = legacy ?? Object.keys(pages).find(key => pages[key].path === path);
  if (legacy) history.replaceState(history.state, '', pages[legacy].path + location.search);
  const title = page === 'overview' ? '管理后台' : pages[page]?.title ?? '后台页面不存在';
  root.className = 'admin-workspace min-h-screen text-ink-primary';
  document.title = `DIRECTOR · ${title}`;
  root.innerHTML = `
    ${skyBackground}
    <main class="relative z-10 mx-auto flex max-w-6xl flex-col gap-5 px-4 pb-8 sm:px-8">
      <header class="admin-header grid gap-3">
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h1 class="font-serif text-2xl sm:text-3xl font-normal"></h1>
          <div class="flex flex-wrap gap-2">
            <a class="floating-pill inline-flex min-h-11 items-center px-3 text-sm sm:px-4" href="/account">我的账号</a>
            <a class="floating-pill inline-flex min-h-11 items-center px-3 text-sm sm:px-4" href="/">返回工作台</a>
          </div>
        </div>
        <nav class="admin-section-nav hidden gap-1.5 overflow-x-auto rounded-full p-1.5" aria-label="管理后台栏目"></nav>
      </header>
      <p role="status" class="admin-status milk-card rounded-2xl px-4 py-3 text-sm text-ink-secondary">正在检查权限…</p>
      <div data-content class="grid min-w-0 gap-5"></div>
    </main>`;
  const status = root.querySelector('[role="status"]');
  const content = root.querySelector('[data-content]');
  const navigation = root.querySelector('.admin-section-nav');
  root.querySelector('h1').textContent = title;
  initCustomSelects(root);
  let data;
  let writable;

  async function refresh() {
    const { keys } = pages[page];
    const results = await Promise.all(keys.map(key => admin.get(key)));
    data = Object.fromEntries(keys.map((key, index) => [key, results[index]]));
    content.replaceChildren();
    renderers[page]();
  }

  async function run(button, operation, { reload = true, feedback = status } = {}) {
    button.disabled = true;
    status.textContent = '';
    feedback.textContent = '处理中…';
    try {
      const message = (await operation()) ?? '已保存';
      if (!reload) {
        feedback.textContent = message;
        return;
      }
      feedback.textContent = '';
      try {
        await refresh();
        status.textContent = message;
      } catch (error) {
        status.textContent = `${message}。刷新列表失败，${error.message}`;
      }
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  function section() {
    const panel = node('section', '', 'admin-panel milk-card grid min-w-0 content-start gap-4 rounded-[26px] p-4 sm:p-6');
    content.append(panel);
    return panel;
  }

  function editForm(panel, title, populate, save) {
    const details = node('details', '', 'admin-details rounded-2xl border border-ink-primary/10 bg-white/55 p-3 sm:p-4');
    details.append(node('summary', title, 'cursor-pointer text-sm font-medium'));
    const form = node('form', '', 'mt-4 grid min-w-0 gap-3 sm:grid-cols-2');
    const read = populate(form);
    const button = action('保存', null, 'submit');
    const feedback = node('p', '', 'admin-status self-center text-sm text-ink-secondary');
    feedback.setAttribute('role', 'status');
    form.append(button, feedback);
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(button, () => save(read(new FormData(form))), { feedback });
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
        const queue = data['provider-options'].fal_queue;
        if (url.readOnly) url.value = queue;
        else if (url.value === queue) url.value = '';
        key.required = !mock && !provider.key_mask;
      }
      kind.addEventListener('change', updateFields);
      updateFields();
      return values => ({
        name: values.get('name'), kind: kind.value, base_url: values.get('base_url')?.trim() || null,
        api_key: values.get('api_key') || null,
        timeout_seconds: Number(values.get('timeout_seconds')), enabled: values.get('enabled') === 'on',
      });
    }, body => admin.save(provider.id ? `providers/${provider.id}` : 'providers', body, provider.id ? 'PUT' : 'POST')
      .then(() => '服务商配置已保存'));
  }

  function modelForm(panel, model = {}) {
    editForm(panel, model.id ? `编辑 ${model.label}` : '新增模型', form => {
      const { adapter_capabilities: adapterCapabilities, fal_models: falModels } = data['provider-options'];
      const candidates = data.providers.filter(item => !model.id || adapterCapabilities[item.kind].includes(model.capability));
      const providerOptions = Object.fromEntries(candidates.map(item => [item.id, item.name]));
      const provider = field(form, 'provider_id', '服务商', {
        choices: providerOptions, value: model.provider_id ?? candidates[0]?.id,
      });
      field(form, 'label', '显示名称', { value: model.label, maxLength: 120 });
      const capability = field(form, 'capability', '能力类型', {
        choices: {}, disabled: Boolean(model.id),
      });
      const modelId = field(form, 'model_id', '供应商模型 ID', { value: model.model_id, maxLength: 160 });
      const falModelId = field(form, 'fal_model_id', 'fal 模型 ID', { choices: {} });
      field(form, 'parameters', '模型参数（JSON）', {
        value: JSON.stringify(model.parameters ?? {}), maxLength: 4000,
      });
      enabledField(form, model.enabled);

      function updateModelIds(preferred = falModelId.value) {
        const kind = candidates.find(item => item.id === provider.value)?.kind;
        const useFal = kind === 'fal_video';
        const ids = useFal ? falModels[capability.value] ?? [] : [];
        setOptions(falModelId, Object.fromEntries(ids.map(id => [id, id])), preferred);
        falModelId.closest('label').hidden = falModelId.disabled = !useFal;
        modelId.closest('label').hidden = modelId.disabled = useFal;
      }

      function updateCapabilities(preferred = capability.value) {
        const kind = candidates.find(item => item.id === provider.value)?.kind;
        const choices = Object.fromEntries(Object.entries(capabilities)
          .filter(([id]) => adapterCapabilities[kind]?.includes(id)));
        setOptions(capability, choices, preferred);
        updateModelIds(model.model_id);
      }

      provider.addEventListener('change', () => updateCapabilities());
      capability.addEventListener('change', () => updateModelIds());
      updateCapabilities(model.capability);
      return values => {
        let parameters;
        try {
          parameters = JSON.parse(values.get('parameters'));
        } catch {
          throw new Error('模型参数须为有效 JSON');
        }
        if (!parameters || Array.isArray(parameters) || typeof parameters !== 'object') {
          throw new Error('模型参数须为 JSON 对象，例如 {}');
        }
        return {
          provider_id: values.get('provider_id'), label: values.get('label'), model_id: values.get('model_id') ?? values.get('fal_model_id'),
          capability: capability.value, parameters, enabled: values.get('enabled') === 'on',
        };
      };
    }, body => admin.save(model.id ? `models/${model.id}` : 'models', body, model.id ? 'PUT' : 'POST')
      .then(() => '模型配置已保存'));
  }

  function routeForm(panel, capability, route, options) {
    editForm(panel, capabilities[capability], form => {
      field(form, 'primary_model_id', '默认模型', {
        choices: { '': '请选择', ...options }, value: Object.hasOwn(options, route?.primary_model_id) ? route.primary_model_id : '',
      });
      field(form, 'fallback_model_id', '备用模型', {
        choices: { '': '无', ...options }, value: Object.hasOwn(options, route?.fallback_model_id) ? route.fallback_model_id : '', required: false,
      });
      return values => ({
        primary_model_id: values.get('primary_model_id'), fallback_model_id: values.get('fallback_model_id') || null,
      });
    }, body => admin.save(`routes/${capability}`, body).then(() => '路由配置已保存'));
  }

  function renderOverview() {
    const panel = section();
    panel.append(node('h2', 'AI 配置顺序', 'font-serif text-xl font-normal'));
    const steps = node('ol', '', 'grid gap-2 sm:grid-cols-2');
    for (const [key, detail] of [
      ['providers', '填写服务商地址和密钥，检查是否连接成功。'],
      ['models', '选择服务商，填写供应商模型 ID 和对应能力。'],
      ['routes', '为需要开放的能力选择默认模型和备用模型。'],
      ['quotas', '给实际使用该能力的工作空间角色设置每日额度。'],
    ]) {
      const item = node('li', '', 'grid gap-1 rounded-2xl border border-ink-primary/10 bg-white/55 p-4');
      const link = node('a', pages[key].title, 'text-sm font-semibold underline underline-offset-4');
      link.href = pages[key].path;
      item.append(link, node('p', detail, 'text-sm text-ink-secondary'));
      steps.append(item);
    }
    panel.append(steps);
  }

  function renderProviders() {
    const panel = section();
    const origins = data['provider-options'].approved_origins;
    panel.append(node('p', origins.length
      ? `已批准的 OpenAI 兼容来源：${origins.join('、')}`
      : '服务器还没有批准任何 OpenAI 兼容来源。', 'text-sm text-ink-secondary'));
    if (!data.providers.length) panel.append(node('p', '暂无服务商', 'text-sm text-ink-secondary'));
    if (writable) providerForm(panel);
    for (const provider of data.providers) {
      const state = !provider.enabled ? '已停用' : provider.available ? '已启用' : '配置不可用';
      panel.append(node('p', `${provider.name} · ${kinds[provider.kind]} · ${state} · ${provider.key_mask ?? '无密钥'}`, 'text-sm'));
      if (!writable) continue;
      providerForm(panel, provider);
      if (provider.enabled && provider.kind !== 'fal_video') {
        const feedback = node('p', '', 'admin-status text-sm text-ink-secondary');
        feedback.setAttribute('role', 'status');
        const test = action(`测试 ${provider.name}`, () => run(test, async () => {
          const result = await admin.save(`providers/${provider.id}/test`, undefined, 'POST');
          const label = result.mock ? 'Mock 测试' : '连接测试';
          return result.ok ? `${label}通过` : result.reason ?? `${label}失败`;
        }, { reload: false, feedback }));
        panel.append(test, feedback);
      }
    }
  }

  function renderModels() {
    const panel = section();
    if (!data.models.length) panel.append(node('p', '暂无模型', 'text-sm text-ink-secondary'));
    if (!data.providers.length && writable) {
      const link = node('a', '先创建服务商，再添加模型', 'text-sm underline underline-offset-4');
      link.href = pages.providers.path;
      panel.append(link);
    }
    if (writable && data.providers.length) modelForm(panel);
    for (const model of data.models) {
      const provider = data.providers.find(item => item.id === model.provider_id);
      panel.append(node('p', `${model.label} · ${provider?.name ?? '未知服务商'} · ${capabilities[model.capability]} · ${model.enabled ? '已启用' : '已停用'}`, 'text-sm'));
      if (writable) modelForm(panel, model);
    }
  }

  function renderRoutes() {
    const panel = section();
    const approvedProviders = new Set(data.providers.filter(item => item.available).map(item => item.id));
    for (const [capability, title] of Object.entries(capabilities)) {
      const matches = data.models.filter(item => item.capability === capability);
      const available = matches.filter(item => item.enabled && approvedProviders.has(item.provider_id));
      const options = Object.fromEntries(available.map(item => [item.id, item.label]));
      const route = data.routes.find(item => item.capability === capability);
      function label(id, empty) {
        if (!id) return empty;
        return options[id] ?? `${matches.find(item => item.id === id)?.label ?? '模型不可用'}（不可用）`;
      }
      const summary = route ? `${label(route.primary_model_id, '无默认')} / ${label(route.fallback_model_id, '无备用')}` : '未配置';
      panel.append(node('p', `${title} · ${summary}`, 'text-sm'));
      if (!writable) continue;
      if (available.length) routeForm(panel, capability, route, options);
      else panel.append(node('p', '此能力暂时没有可用模型', 'text-sm text-ink-secondary'));
    }
    if (writable) {
      const link = node('a', '管理模型', 'text-sm underline underline-offset-4');
      link.href = pages.models.path;
      panel.append(link);
    }
  }

  function renderQuotas() {
    const panel = section();
    if (!data.policies.length) panel.append(node('p', '暂无额度配置', 'text-sm text-ink-secondary'));
    for (const policy of data.policies) {
      panel.append(node('p', `${capabilities[policy.capability]} · ${roles[policy.role]} · ${policy.daily_limit} 次/日`, 'text-sm'));
    }
    if (writable) editForm(panel, '设置每日调用次数', form => {
      const capability = field(form, 'capability', '能力', { choices: capabilities, value: 'llm.chat' });
      const role = field(form, 'role', '工作空间角色', { choices: roles, value: 'workspace_owner' });
      const limit = field(form, 'daily_limit', '每日次数（0 为禁用）', { type: 'number', min: 0, max: 100000, value: 0 });
      function showCurrentLimit() {
        limit.value = data.policies.find(item => item.capability === capability.value && item.role === role.value)?.daily_limit ?? 0;
      }
      capability.addEventListener('change', showCurrentLimit);
      role.addEventListener('change', showCurrentLimit);
      showCurrentLimit();
      return values => ({
        capability: values.get('capability'), role: values.get('role'), daily_limit: Number(values.get('daily_limit')),
      });
    }, ({ capability, role, daily_limit }) => admin.save(`policies/${capability}/${role}`, { daily_limit })
      .then(() => '角色额度已保存'));
  }

  function renderEmail() {
    const panel = section();
    const { configured, host, port, sender, starttls } = data.email;
    if (!configured) {
      panel.append(node('p', '尚未配置 SMTP。启用邮箱注册、重置密码和测试邮件需要在服务器设置 SMTP。', 'text-sm text-ink-secondary'));
      return;
    }
    panel.append(node('p', `${host}:${port} · ${sender} · ${starttls ? 'STARTTLS' : '无 STARTTLS'}`, 'text-sm'));
    const test = action('发送测试邮件到当前账号', () => run(test, async () => {
      const result = await admin.save('email/test', undefined, 'POST');
      return result.ok ? '测试邮件已发送' : '邮件发送失败，请检查服务器 SMTP 的连接和凭据。';
    }, { reload: false }));
    panel.append(test);
  }

  function renderVideo() {
    const panel = section();
    const usage = data['video-usage'];
    const total = Object.values(usage).reduce((count, value) => count + value, 0);
    panel.append(node('p', '今日 UTC', 'text-sm text-ink-secondary'));
    const metrics = node('dl', '', 'grid grid-cols-2 gap-2 sm:grid-cols-4');
    for (const [title, value] of [
      ['已提交', total],
      ['处理中', (usage.queued ?? 0) + (usage.submitting ?? 0) + (usage.processing ?? 0)],
      ['完成', usage.completed ?? 0],
      ['失败', usage.failed ?? 0],
    ]) {
      const metric = node('div', '', 'rounded-2xl bg-white/65 px-3 py-3');
      metric.append(node('dt', title, 'text-xs text-ink-secondary'), node('dd', String(value), 'mt-1 font-serif text-xl'));
      metrics.append(metric);
    }
    panel.append(metrics);
  }

  function renderUsage() {
    const panel = section();
    panel.append(node('p', '今日 UTC', 'text-sm text-ink-secondary'));
    for (const row of data['ai-usage']) {
      const success = Math.round(100 * row.succeeded / row.calls);
      panel.append(node('p', `${capabilities[row.capability] ?? row.capability} · ${row.label ?? '历史任务'} · ${row.calls} 次 · 成功率 ${success}% · 平均 ${row.mean_ms} ms · Token ${row.tokens ?? '未上报'} · 预估 USD ${row.estimated_usd ?? '未配置'}`, 'text-sm'));
    }
    if (!data['ai-usage'].length) panel.append(node('p', '今日暂无调用记录', 'text-sm text-ink-secondary'));
  }

  function renderAudit() {
    const panel = section();
    if (!data.audit.length) panel.append(node('p', '暂无审计记录', 'text-sm text-ink-secondary'));
    for (const item of data.audit) {
      const timestamp = new Date(item.created_at).toLocaleString();
      panel.append(node('p', `${timestamp} · ${item.action} · ${item.target}`, 'break-words border-b border-ink-primary/10 pb-3 text-sm text-ink-secondary'));
    }
  }

  const renderers = {
    overview: renderOverview, providers: renderProviders, models: renderModels, routes: renderRoutes,
    quotas: renderQuotas, email: renderEmail, video: renderVideo, usage: renderUsage, audit: renderAudit,
  };

  try {
    writable = (await admin.get('me')).role === 'platform_super_admin';
    for (const [key, item] of Object.entries(pages)) {
      if (item.writerOnly && !writable) continue;
      const link = node('a', item.title, 'admin-section-link inline-flex min-h-10 shrink-0 items-center rounded-full px-3 text-sm');
      link.href = item.path;
      if (key === page) link.setAttribute('aria-current', 'page');
      navigation.append(link);
    }
    navigation.classList.replace('hidden', 'flex');
    if (!page) {
      status.textContent = '请选择上方的栏目。';
      return;
    }
    if (pages[page].writerOnly && !writable) {
      status.textContent = '此页面需要平台管理员权限。';
      return;
    }
    await refresh();
    status.textContent = writable ? '' : '运营只读权限';
  } catch (error) {
    if (error.status === 401) {
      const link = node('a', '登录', 'ml-2 underline underline-offset-4');
      link.href = '/login';
      status.replaceChildren('请先登录，再进入管理后台。', link);
    } else {
      status.textContent = error.message;
    }
  }
}
