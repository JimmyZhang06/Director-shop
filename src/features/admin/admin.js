import { Activity, ArrowLeft, Boxes, ClipboardList, Gauge, Globe, LayoutGrid, Mail, Plug, Plus, Route, Video, createIcons } from 'lucide';
import { initCustomSelects } from '../../shared/select.js';
import { admin } from '../../services/admin-api.js';
import { currentRoute, updateRoute } from '../../app/router.js';
import './admin.css';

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
const kinds = {mock: 'Mock · 开发测试', openai_compatible: 'OpenAI 兼容', fal_video: 'fal · 图片与视频', dashscope_media: '阿里云百炼 · 图片与视频'};
const pendingDashScopeKey = provider => provider?.kind === 'dashscope_media' && provider.enabled && !provider.key_mask;
const pages = {
  overview: { title: '配置概览', path: '/admin', keys: [], icon: 'layout-grid' },
  providers: { title: '服务商', path: '/admin/providers', keys: ['providers', 'provider-options'], icon: 'plug' },
  origins: { title: '允许来源', path: '/admin/providers/origins', keys: ['provider-options'], icon: 'globe' },
  models: { title: '模型', path: '/admin/models', keys: ['models', 'providers', 'provider-options'], icon: 'boxes' },
  routes: { title: '能力路由', path: '/admin/routes', keys: ['routes', 'models', 'providers'], icon: 'route' },
  quotas: { title: '角色额度', path: '/admin/quotas', keys: ['policies'], icon: 'gauge' },
  email: { title: '邮件服务', path: '/admin/email', keys: ['email'], icon: 'mail', writerOnly: true },
  video: { title: '视频用量', path: '/admin/video-usage', keys: ['video-usage'], icon: 'video' },
  usage: { title: '模型调用', path: '/admin/ai-usage', keys: ['ai-usage'], icon: 'activity' },
  audit: { title: '近期审计', path: '/admin/audit', keys: ['audit'], icon: 'clipboard-list' },
};
const navGroups = [
  ['', ['overview']],
  ['AI 配置', ['providers', 'origins', 'models', 'routes', 'quotas']],
  ['运行与审计', ['email', 'video', 'usage', 'audit']],
];

const icons = { Activity, ArrowLeft, Boxes, ClipboardList, Gauge, Globe, LayoutGrid, Mail, Plug, Plus, Route, Video };

function node(tag, content, className = '') {
  const element = document.createElement(tag);
  element.textContent = content;
  element.className = className;
  return element;
}

function icon(name) {
  const element = node('i', '');
  element.dataset.adminIcon = name;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function link(label, href, className = 'admin-button', symbol) {
  const anchor = node('a', label, className);
  anchor.href = href;
  if (symbol) anchor.prepend(icon(symbol));
  return anchor;
}

function badge(label, state = '') {
  const element = node('span', label, 'admin-badge');
  if (state) element.dataset.state = state;
  return element;
}

function field(form, name, title, options = {}) {
  const label = node('label', title, options.wide ? 'admin-field admin-field-wide' : 'admin-field');
  const control = node(options.choices ? 'select' : 'input', '', 'admin-control');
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
  const button = node('button', label, type === 'submit' ? 'admin-button admin-button-primary' : 'admin-button');
  button.type = type;
  if (callback) button.addEventListener('click', callback);
  return button;
}

export async function mountAdmin(root) {
  const {path, hash, params} = currentRoute();
  const outlookCallback = path === '/admin/email' ? new URLSearchParams(hash.slice(1)) : null;
  if (outlookCallback?.has('code') || outlookCallback?.has('error')) {
    updateRoute(path + (params.size ? '?' + params : ''), {replace: true, notify: false});
  }
  const page = Object.keys(pages).find(key => pages[key].path === path);
  const title = page === 'overview' ? '管理后台' : pages[page]?.title ?? '后台页面不存在';
  root.className = 'admin-workspace';
  document.title = `DIRECTOR · ${title}`;
  root.innerHTML = `
    <aside class="admin-sidebar">
      <div class="admin-sidebar-top">
        <a href="/admin" class="admin-brand">
          <img src="/director-atelier-icon.png" alt="" width="34" height="34">
          <span><strong>小店导演</strong><small>管理后台</small></span>
        </a>
        <button class="admin-menu-toggle admin-button" type="button" aria-expanded="false" aria-controls="admin-navigation" hidden>栏目</button>
      </div>
      <nav id="admin-navigation" class="admin-navigation" aria-label="管理后台栏目" hidden></nav>
      <div class="admin-sidebar-links">
        <a class="admin-section-link" href="/account">我的账号</a>
        <a class="admin-section-link" href="/">返回工作台</a>
      </div>
    </aside>
    <main class="admin-main">
      <header class="admin-page-heading">
        <div>
          <h1></h1>
          <p data-description></p>
        </div>
        <div class="admin-actions" data-actions></div>
      </header>
      <p role="status" class="admin-status admin-page-status">正在检查权限…</p>
      <div data-content class="admin-content"></div>
    </main>`;
  const status = root.querySelector('[role="status"]');
  const content = root.querySelector('[data-content]');
  const navigation = root.querySelector('.admin-navigation');
  const menu = root.querySelector('.admin-menu-toggle');
  const actions = root.querySelector('[data-actions]');
  const heading = root.querySelector('h1');
  const description = root.querySelector('[data-description]');
  heading.textContent = title;
  menu.addEventListener('click', () => {
    const expanded = menu.getAttribute('aria-expanded') === 'true';
    menu.setAttribute('aria-expanded', String(!expanded));
  });
  initCustomSelects(root);
  let data;
  let writable;

  async function refresh() {
    const { keys } = pages[page];
    const results = await Promise.all(keys.map(key => admin.get(key)));
    data = Object.fromEntries(keys.map((key, index) => [key, results[index]]));
    content.replaceChildren();
    actions.replaceChildren();
    setHeading(title);
    renderers[page]();
    createIcons({ icons, nameAttr: 'data-admin-icon' });
  }

  function setHeading(label, detail = '') {
    heading.textContent = label;
    document.title = `DIRECTOR · ${label}`;
    description.textContent = detail;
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
    const panel = node('section', '', 'admin-panel');
    content.append(panel);
    return panel;
  }

  function editForm(panel, title, populate, save, returnPath, {
    submitLabel = '保存', reload = true, inline = Boolean(returnPath),
  } = {}) {
    const form = node('form', '', 'admin-form');
    form.autocomplete = 'off';
    const read = populate(form);
    const button = action(submitLabel, null, 'submit');
    const footer = node('div', '', 'admin-form-footer');
    const feedback = node('p', '', 'admin-status');
    feedback.setAttribute('role', 'status');
    footer.append(button, feedback);
    form.append(footer);
    const snapshot = () => JSON.stringify(Array.from(new FormData(form)));
    const original = snapshot();
    const preventDraftLoss = event => {
      if (form.isConnected && original !== snapshot()) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    if (returnPath) {
      form.addEventListener('input', () => window.addEventListener('beforeunload', preventDraftLoss));
      form.addEventListener('change', () => window.addEventListener('beforeunload', preventDraftLoss));
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(button, async () => {
        const message = await save(read(new FormData(form)));
        window.removeEventListener('beforeunload', preventDraftLoss);
        if (returnPath) updateRoute(returnPath, {replace: true, notify: false});
        return message;
      }, { feedback, reload });
    });
    if (inline) {
      panel.append(form);
      return;
    }
    const details = node('details', '', 'admin-details');
    details.append(node('summary', title));
    details.append(form);
    panel.append(details);
  }

  function providerForm(panel, provider = {}) {
    editForm(panel, provider.id ? `编辑 ${provider.name}` : '新增服务商', form => {
      const {approved_origins: origins, fal_queue: queue, dashscope_origin: dashscope} = data['provider-options'];
      const fixedOrigins = {fal_video: queue, dashscope_media: dashscope};
      field(form, 'name', '名称', { value: provider.name, maxLength: 120 });
      const kind = field(form, 'kind', '适配器', {
        choices: kinds, value: provider.kind ?? 'openai_compatible', disabled: Boolean(provider.id),
      });
      const url = field(form, 'base_url', 'HTTPS 地址', {
        type: 'url', value: provider.base_url, placeholder: 'https://api.openai.com/v1', wide: true,
      });
      url.spellcheck = false;
      url.setAttribute('aria-describedby', 'admin-provider-address');
      const addressHelp = node('div', '', 'admin-address-help');
      const address = node('p', '');
      address.id = 'admin-provider-address';
      address.setAttribute('aria-live', 'polite');
      const originsLink = link('查看允许来源', pages.origins.path, 'admin-text-link');
      originsLink.target = '_blank';
      originsLink.rel = 'noopener';
      addressHelp.append(address, originsLink);
      form.append(addressHelp);
      const key = field(form, 'api_key', 'API Key', {
        type: 'password', maxLength: 4096, placeholder: provider.key_mask ?? '', wide: true,
      });
      if (provider.key_mask) {
        const hint = node('small', '密钥已加密保存，留空可保留原密钥。更换地址时，请重新输入。', 'admin-muted');
        key.closest('label').append(hint);
      }
      field(form, 'timeout_seconds', '超时（秒）', {
        type: 'number', min: 1, max: 30, value: provider.timeout_seconds ?? 15,
      });
      enabledField(form, provider.enabled);
      let compatibleUrl = kind.value === 'openai_compatible' ? url.value : '';

      function updateAddress() {
        addressHelp.dataset.state = '';
        if (kind.value === 'fal_video') {
          address.textContent = 'fal 使用固定队列地址。';
          return;
        }
        if (kind.value === 'dashscope_media') {
          address.textContent = '使用阿里云百炼中国内地（北京）API Key。可以先保存配置，之后再填写密钥。';
          return;
        }
        const value = url.value.trim();
        if (!value) {
          address.textContent = '填写服务商提供的 HTTPS 基础地址。';
          return;
        }
        let parsed;
        try { parsed = new URL(value); } catch { /* The form will show the address hint. */ }
        const origin = value.match(/^https:\/\/[^/?#]+/i)?.[0].toLowerCase();
        if (!parsed || !origin || parsed.username || parsed.password || parsed.search || parsed.hash) {
          address.textContent = '请填写有效的 HTTPS 基础地址，不含凭据、查询参数或片段。';
          addressHelp.dataset.state = 'warning';
        } else if (!origins.includes(origin)) {
          address.textContent = '此来源还未获准。添加到服务器白名单后可以保存。';
          addressHelp.dataset.state = 'warning';
        } else {
          address.textContent = '此 HTTPS 来源已获准。';
          addressHelp.dataset.state = 'approved';
        }
      }

      function updateFields() {
        const mock = kind.value === 'mock';
        url.disabled = key.disabled = mock;
        url.closest('label').hidden = key.closest('label').hidden = addressHelp.hidden = mock;
        url.readOnly = Boolean(fixedOrigins[kind.value]);
        url.value = fixedOrigins[kind.value] ?? compatibleUrl;
        key.required = !mock && kind.value !== 'dashscope_media' && !provider.key_mask;
        updateAddress();
      }
      kind.addEventListener('change', updateFields);
      url.addEventListener('input', () => {
        compatibleUrl = url.value;
        updateAddress();
      });
      updateFields();
      return values => ({
        name: values.get('name'), kind: kind.value, base_url: values.get('base_url')?.trim() || null,
        api_key: values.get('api_key') || null,
        timeout_seconds: Number(values.get('timeout_seconds')), enabled: values.get('enabled') === 'on',
      });
    }, body => admin.save(provider.id ? `providers/${provider.id}` : 'providers', body, provider.id ? 'PUT' : 'POST')
      .then(() => '服务商配置已保存'), pages.providers.path);
  }

  function modelForm(panel, model = {}) {
    editForm(panel, model.id ? `编辑 ${model.label}` : '新增模型', form => {
      const {adapter_capabilities: adapterCapabilities, fal_models: falModels, dashscope_models: dashscopeModels} = data['provider-options'];
      const mediaModels = {fal_video: falModels, dashscope_media: dashscopeModels};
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
      const mediaModelId = field(form, 'media_model_id', '生成模型 ID', {choices: {}});
      const parametersField = field(form, 'parameters', '模型参数（JSON）', {
        value: JSON.stringify(model.parameters ?? {}), maxLength: 4000, wide: true,
      });
      const voiceHint = node('small', 'DeepSeek 默认使用 stella，可填写 {"voice":"tide"} 切换音色。', 'admin-muted');
      voiceHint.hidden = true;
      parametersField.closest('label').append(voiceHint);
      enabledField(form, model.enabled);
      let manualModelId = modelId.value;
      modelId.addEventListener('input', () => { manualModelId = modelId.value; });

      function updateModelIds(preferred = mediaModelId.value) {
        const selected = candidates.find(item => item.id === provider.value);
        const choices = mediaModels[selected?.kind];
        const nativeId = selected?.native_speech_models?.[capability.value];
        const ids = choices?.[capability.value] ?? [];
        setOptions(mediaModelId, Object.fromEntries(ids.map(id => [id, id])), preferred);
        mediaModelId.closest('label').hidden = mediaModelId.disabled = !choices;
        modelId.closest('label').hidden = modelId.disabled = Boolean(choices);
        modelId.readOnly = Boolean(nativeId);
        modelId.value = nativeId ?? manualModelId;
        voiceHint.hidden = !(nativeId && capability.value === 'speech.tts');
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
          provider_id: values.get('provider_id'), label: values.get('label'), model_id: values.get('model_id') ?? values.get('media_model_id'),
          capability: capability.value, parameters, enabled: values.get('enabled') === 'on',
        };
      };
    }, body => admin.save(model.id ? `models/${model.id}` : 'models', body, model.id ? 'PUT' : 'POST')
      .then(() => '模型配置已保存'), pages.models.path);
  }

  function routeForm(panel, capability, route, options) {
    editForm(panel, '编辑路由', form => {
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

  function editor(records, listPath, noun, showForm) {
    const id = currentRoute().params.get('edit');
    if (!id) return false;
    setHeading(id === 'new' ? `新增${noun}` : `编辑${noun}`);
    actions.append(link('返回列表', listPath, 'admin-button', 'arrow-left'));
    const panel = section();
    panel.classList.add('admin-editor');
    if (!writable) {
      panel.append(node('p', '此操作需要平台管理员权限。', 'admin-muted'));
    } else {
      const record = id === 'new' ? {} : records.find(item => item.id === id);
      if (record) showForm(panel, record);
      else panel.append(node('p', `${noun}不存在，请返回列表重新选择。`, 'admin-muted'));
    }
    return true;
  }

  function recordRow(panel, name, details, state, symbol) {
    const row = node('article', '', 'admin-record');
    const mark = node('div', '', 'admin-record-icon');
    mark.append(icon(symbol));
    const info = node('div', '', 'admin-record-copy');
    info.append(node('h2', name));
    for (const detail of details.filter(Boolean)) info.append(node('p', detail));
    const controls = node('div', '', 'admin-record-actions');
    row.append(mark, info, state, controls);
    panel.append(row);
    return { row, controls };
  }

  function table(panel, caption, columns, rows, empty) {
    if (!rows.length) {
      panel.append(node('p', empty, 'admin-muted'));
      return;
    }
    const wrapper = node('div', '', 'admin-table-scroll');
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', caption);
    const grid = node('table', '', 'admin-table');
    const header = grid.createTHead().insertRow();
    for (const label of columns) {
      const column = node('th', label);
      column.scope = 'col';
      header.append(column);
    }
    const body = grid.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    wrapper.append(grid);
    panel.append(wrapper);
  }

  function renderOverview() {
    setHeading('管理后台', '配置服务连接，选择模型，再开放对应能力。');
    const panel = section();
    panel.append(node('h2', 'AI 配置顺序', 'admin-panel-title'));
    const steps = node('ol', '', 'admin-steps');
    for (const [key, detail] of [
      ['providers', '填写服务商地址和密钥，检查是否连接成功。'],
      ['models', '选择服务商，填写供应商模型 ID 和对应能力。'],
      ['routes', '为需要开放的能力选择默认模型和备用模型。'],
      ['quotas', '给实际使用该能力的工作空间角色设置每日额度。'],
    ]) {
      const item = node('li', '');
      item.append(link(pages[key].title, pages[key].path, 'admin-text-link'), node('p', detail, 'admin-muted'));
      steps.append(item);
    }
    panel.append(steps);
  }

  function renderProviders() {
    if (editor(data.providers, pages.providers.path, '服务商', providerForm)) return;
    setHeading('服务商', '管理 API 连接和密钥，查看连接状态。');
    actions.append(link('查看允许来源', pages.origins.path, 'admin-button', 'globe'));
    if (writable) actions.append(link('新增服务商', `${pages.providers.path}?edit=new`, 'admin-button admin-button-primary', 'plus'));
    const panel = section();
    if (!data.providers.length) panel.append(node('p', '暂无服务商。添加连接后即可创建模型。', 'admin-muted'));
    for (const provider of data.providers) {
      const state = !provider.enabled ? '已停用' : provider.available ? '已启用' : pendingDashScopeKey(provider) ? '待填写 API Key' : '配置不可用';
      const { row, controls } = recordRow(panel, provider.name, [kinds[provider.kind], provider.base_url],
        badge(state, provider.available ? 'success' : provider.enabled ? 'warning' : ''), 'plug');
      if (!writable) continue;
      const edit = link('编辑', `${pages.providers.path}?edit=${encodeURIComponent(provider.id)}`);
      edit.setAttribute('aria-label', `编辑 ${provider.name}`);
      controls.append(edit);
      if (provider.enabled && ['mock', 'openai_compatible'].includes(provider.kind)) {
        const feedback = node('p', '', 'admin-status admin-record-feedback');
        feedback.setAttribute('role', 'status');
        const test = action('测试连接', () => run(test, async () => {
          const result = await admin.save(`providers/${provider.id}/test`, undefined, 'POST');
          const label = result.mock ? 'Mock 测试' : '连接测试';
          return result.ok ? `${label}通过` : result.reason ?? `${label}失败`;
        }, { reload: false, feedback }));
        test.setAttribute('aria-label', `测试 ${provider.name}`);
        controls.append(test);
        row.append(feedback);
      }
    }
  }

  function renderOrigins() {
    setHeading('允许来源', 'OpenAI 兼容连接的 HTTPS 来源由服务器配置。');
    actions.append(link('返回服务商', pages.providers.path, 'admin-button', 'arrow-left'));
    const panel = section();
    const origins = data['provider-options'].approved_origins;
    if (!origins.length) panel.append(node('p', '服务器尚未批准任何 OpenAI 兼容来源。', 'admin-muted'));
    for (const origin of origins) recordRow(panel, origin, [], badge('已获准', 'success'), 'globe');
    panel.append(node('p', '通过服务器的 AI_PROVIDER_ORIGINS 更新此列表。API 路径仍填写在服务商连接中。', 'admin-muted'));
  }

  function renderModels() {
    if (data.providers.length && editor(data.models, pages.models.path, '模型', modelForm)) return;
    setHeading('模型', '按服务商管理模型 ID 和支持的能力。');
    if (writable && data.providers.length) actions.append(link('新增模型', `${pages.models.path}?edit=new`, 'admin-button admin-button-primary', 'plus'));
    const panel = section();
    if (!data.models.length) panel.append(node('p', '暂无模型。', 'admin-muted'));
    if (!data.providers.length && writable) panel.append(link('先创建服务商，再添加模型', pages.providers.path, 'admin-text-link'));
    for (const model of data.models) {
      const provider = data.providers.find(item => item.id === model.provider_id);
      const state = !model.enabled ? '已停用' : provider?.available ? '已启用' : pendingDashScopeKey(provider) ? '待填写 API Key' : '服务商不可用';
      const { controls } = recordRow(panel, model.label, [model.model_id, `${provider?.name ?? '未知服务商'} · ${capabilities[model.capability]}`],
        badge(state, model.enabled ? provider?.available ? 'success' : 'warning' : ''), 'boxes');
      if (writable) {
        const edit = link('编辑', `${pages.models.path}?edit=${encodeURIComponent(model.id)}`);
        edit.setAttribute('aria-label', `编辑 ${model.label}`);
        controls.append(edit);
      }
    }
  }

  function renderRoutes() {
    setHeading('能力路由', '为每项能力选择已启用的默认模型和备用模型。');
    if (writable) actions.append(link('管理模型', pages.models.path));
    const panel = section();
    const approvedProviders = new Map(data.providers.filter(item => item.available || pendingDashScopeKey(item)).map(item => [item.id, item]));
    for (const [capability, title] of Object.entries(capabilities)) {
      const matches = data.models.filter(item => item.capability === capability);
      const available = matches.filter(item => item.enabled && approvedProviders.has(item.provider_id));
      const options = Object.fromEntries(available.map(item => [item.id,
        item.label + (pendingDashScopeKey(approvedProviders.get(item.provider_id)) ? '（待 API Key）' : '')]));
      const route = data.routes.find(item => item.capability === capability);
      function label(id, empty) {
        if (!id) return empty;
        return options[id] ?? `${matches.find(item => item.id === id)?.label ?? '模型不可用'}（不可用）`;
      }
      const row = node('article', '', 'admin-route-row');
      row.append(node('h2', title, 'admin-panel-title'));
      const candidates = node('dl', '', 'admin-key-values');
      for (const [name, value] of [
        ['默认模型', label(route?.primary_model_id, '未配置')], ['备用模型', label(route?.fallback_model_id, '未配置')],
      ]) {
        const item = node('div', '');
        item.append(node('dt', name), node('dd', value));
        candidates.append(item);
      }
      row.append(candidates);
      if (writable && available.length) routeForm(row, capability, route, options);
      else if (writable) row.append(node('p', '此能力暂时没有可用模型。', 'admin-muted'));
      panel.append(row);
    }
  }

  function renderQuotas() {
    setHeading('角色额度', '按工作空间角色设置各项能力的每日调用上限。');
    const panel = section();
    table(panel, '角色额度', ['能力', '工作空间角色', '每日次数'], data.policies.map(policy => [
      capabilities[policy.capability], roles[policy.role], policy.daily_limit,
    ]), '暂无额度配置。');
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
    setHeading('邮件服务', '配置邮箱注册与密码重置使用的发信地址。');
    const { configured, source, host, port, sender, username, password_set: passwordSet,
      allowed_hosts: hosts, allowed_ports: ports, ports_by_host: portsByHost, outlook } = data.email;
    const panel = section();
    if (outlook) {
      const outlookPanel = section();
      outlookPanel.classList.add('admin-editor');
      outlookPanel.append(node('h2', 'Outlook 发信', 'admin-panel-title'));
      outlookPanel.append(node('p', outlook.sender ? `已连接 ${outlook.sender}` :
        '连接个人 Microsoft 账号后，站点可用该 Outlook 地址发送验证码。', 'admin-muted'));
      editForm(outlookPanel, '', form => {
        field(form, 'redirect_uri', 'Microsoft 应用的 Web 重定向 URI', {value: outlook.redirect_uri, wide: true}).readOnly = true;
        field(form, 'sender', 'Outlook 发件地址', {type: 'email', value: outlook.sender, placeholder: 'name@outlook.com'});
        field(form, 'client_id', '应用程序（客户端）ID', {value: outlook.client_id, maxLength: 36});
        const secret = field(form, 'client_secret', '客户端密钥值', {type: 'password', maxLength: 4096});
        secret.autocomplete = 'new-password';
        return values => ({sender: values.get('sender').trim(), client_id: values.get('client_id').trim(),
          client_secret: values.get('client_secret').trim()});
      }, async body => {
        const {authorization_url: url} = await admin.save('email/outlook/start', body, 'POST');
        location.assign(url);
        return '正在打开微软授权页面…';
      }, undefined, {submitLabel: outlook.sender ? '重新连接 Outlook' : '连接 Outlook', reload: false, inline: true});
      if (outlook.sender) {
        const disconnect = action('断开 Outlook', () => {
          if (!window.confirm('断开 Outlook 并切回 SMTP 发信？')) return;
          void run(disconnect, () => admin.save('email/outlook', undefined, 'DELETE').then(() => '已切回 SMTP 配置。'));
        }, 'button');
        outlookPanel.append(disconnect);
      }
    }
    panel.classList.add('admin-editor');
    panel.append(node('h2', 'SMTP 配置', 'admin-panel-title'));
    if (hosts.length) editForm(panel, '', form => {
      const qqHost = 'smtp.qq.com';
      const portOptions = selectedHost => portsByHost?.[selectedHost] ?? ports;
      const reuseConnection = hosts.includes(host) && portOptions(host).includes(port);
      const hostChoices = Object.fromEntries(hosts.map(item => [item, item === qqHost ? 'QQ 邮箱' : item]));
      const server = field(form, 'host', 'SMTP 服务商', { choices: hostChoices, value: reuseConnection ? host : hosts[0] });
      const serverPort = field(form, 'port', 'SMTP 端口', { choices: {} });
      const user = field(form, 'username', 'SMTP 用户名', { maxLength: 320 });
      const key = field(form, 'password', 'SMTP 授权码', { type: 'password', maxLength: 4096 });
      const hint = node('small', '', 'admin-muted');
      key.closest('label').append(hint);
      const from = field(form, 'sender', '发件地址', { type: 'email', wide: true });
      const userLabel = user.closest('label');

      function updateKey() {
        const login = server.value === qqHost ? from.value : user.value;
        const retained = passwordSet && server.value === host && Number(serverPort.value) === port && login.trim() === username;
        key.required = !retained;
        key.placeholder = retained ? '••••••••' : '';
        hint.textContent = retained ? '留空保留已设置的授权码。'
          : server.value === qqHost ? '在 QQ 邮箱设置中开启 SMTP 并生成授权码。'
          : '填写服务商提供的 SMTP 授权码或 API Key。';
      }

      function selectServer() {
        const qq = server.value === qqHost;
        const saved = reuseConnection && server.value === host;
        const options = portOptions(server.value);
        setOptions(serverPort, Object.fromEntries(options.map(item =>
          [item, item === 465 ? '465 · SSL/TLS' : `${item} · STARTTLS`])), saved ? port : options[0]);
        userLabel.hidden = user.disabled = qq;
        user.value = saved ? username ?? '' : server.value === 'smtp.resend.com' ? 'resend' : '';
        from.placeholder = qq ? '你的 QQ 邮箱地址' : 'no-reply@example.com';
        from.value = saved ? sender : '';
        key.value = '';
        updateKey();
      }
      selectServer();
      server.addEventListener('change', selectServer);
      serverPort.addEventListener('change', updateKey);
      user.addEventListener('input', updateKey);
      from.addEventListener('input', updateKey);
      return values => {
        const address = values.get('sender').trim();
        return {
          host: server.value, port: Number(values.get('port')), sender: address,
          username: server.value === qqHost ? address : values.get('username'),
          password: values.get('password') || null,
        };
      };
    }, body => admin.save('email', body).then(() => 'SMTP 配置已保存，可以发送测试邮件。'), pages.email.path);
    else panel.append(node('p', '服务器尚未批准可在后台配置的 SMTP 主机。', 'admin-muted'));

    const testPanel = section();
    testPanel.classList.add('admin-editor');
    testPanel.append(node('h2', '测试发信', 'admin-panel-title'));
    const summary = outlook?.sender ? `测试邮件将通过 Outlook 从 ${outlook.sender} 发送。`
      : configured && source === 'admin'
      ? `当前发件地址为 ${sender}。测试使用已保存的 SMTP 配置。`
      : configured && !['localhost', '127.0.0.1', '::1'].includes(host)
        ? `当前使用服务器环境中的发件地址 ${sender}。`
        : '请先保存可用的 SMTP 配置，再发送测试邮件。';
    testPanel.append(node('p', summary, 'admin-muted'));
    const feedback = node('p', '', 'admin-status');
    feedback.setAttribute('role', 'status');
    const test = action('发送测试邮件到当前账号', () => run(test, async () => {
      const result = await admin.save('email/test', undefined, 'POST');
      return result.ok ? '发信服务已接受测试邮件，请检查收件箱。' : result.reason ?? '邮件发送失败。';
    }, { reload: false, feedback }));
    test.disabled = !outlook?.sender && (!configured || (source !== 'admin' && ['localhost', '127.0.0.1', '::1'].includes(host)));
    testPanel.append(test, feedback);
  }

  function renderVideo() {
    setHeading('视频用量', '统计周期为今日 UTC。');
    const usage = data['video-usage'];
    const total = Object.values(usage).reduce((count, value) => count + value, 0);
    const metrics = node('dl', '', 'admin-metrics');
    for (const [title, value] of [
      ['已提交', total],
      ['处理中', (usage.queued ?? 0) + (usage.submitting ?? 0) + (usage.processing ?? 0)],
      ['完成', usage.completed ?? 0],
      ['失败', usage.failed ?? 0],
    ]) {
      const metric = node('div', '', 'admin-panel');
      metric.append(node('dt', title), node('dd', String(value)));
      metrics.append(metric);
    }
    content.append(metrics);
  }

  function renderUsage() {
    setHeading('模型调用', '统计周期为今日 UTC，费用为预估。');
    const panel = section();
    table(panel, '模型调用记录', ['能力', '模型', '调用次数', '成功率', '平均耗时', 'Token', '预估 USD'], data['ai-usage'].map(row => [
      capabilities[row.capability] ?? row.capability, row.label ?? '历史任务', row.calls,
      row.calls ? `${Math.round(100 * row.succeeded / row.calls)}%` : '—',
      `${row.mean_ms} ms`, row.tokens ?? '未上报', row.estimated_usd ?? '未配置',
    ]), '今日暂无调用记录。');
  }

  function renderAudit() {
    setHeading('近期审计', '按时间查看配置变更和连接测试。');
    const panel = section();
    table(panel, '审计记录', ['时间', '操作', '目标'], data.audit.map(item => [
      new Date(item.created_at).toLocaleString(), item.action, item.target,
    ]), '暂无审计记录。');
  }

  const renderers = {
    overview: renderOverview, providers: renderProviders, origins: renderOrigins, models: renderModels, routes: renderRoutes,
    quotas: renderQuotas, email: renderEmail, video: renderVideo, usage: renderUsage, audit: renderAudit,
  };

  try {
    writable = (await admin.get('me')).role === 'platform_super_admin';
    for (const [name, keys] of navGroups) {
      const group = node('div', '', 'admin-nav-group');
      if (name) group.append(node('p', name, 'admin-nav-label'));
      for (const key of keys) {
        const item = pages[key];
        if (item.writerOnly && !writable) continue;
        const entry = link(item.title, item.path, 'admin-section-link', item.icon);
        if (key === page) entry.setAttribute('aria-current', 'page');
        group.append(entry);
      }
      navigation.append(group);
    }
    navigation.hidden = false;
    menu.hidden = false;
    createIcons({ icons, nameAttr: 'data-admin-icon' });
    if (!page) {
      status.textContent = '请从栏目导航选择页面。';
      return;
    }
    if (pages[page].writerOnly && !writable) {
      status.textContent = '此页面需要平台管理员权限。';
      return;
    }
    let message = writable ? '' : '运营只读权限';
    if (writable && outlookCallback?.has('code')) {
      try {
        const result = await admin.save('email/outlook/connect', {
          code: outlookCallback.get('code'), state: outlookCallback.get('state'),
        }, 'POST');
        message = `已连接 ${result.sender}，可以发送测试邮件。`;
      } catch (error) {
        message = error.message;
      }
    } else if (writable && outlookCallback?.has('error')) {
      message = '微软授权未完成，请重新连接 Outlook。';
    }
    await refresh();
    status.textContent = message;
  } catch (error) {
    if (error.status === 401) {
      const loginPath = page === 'email' ? '/login?next=%2Fadmin%2Femail' : '/login';
      status.replaceChildren('请先登录，再进入管理后台。', link('登录', loginPath, 'admin-text-link'));
    } else {
      status.textContent = error.message;
    }
  }
}
