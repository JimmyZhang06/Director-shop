import { auth } from '../../services/auth-api.js';
import { creation, projects } from '../../services/project-api.js';
import { ASSETS } from '../../data/assets.js';
import { bindEnterToSend, thinkingIndicator } from '../../shared/conversation.js';
import { appendExample, generateExample, loadExample, sampleScript, saveExample } from './example.js';
import {
  artifactCard, briefFields, button, copyFields, field, kinds, link, markdown, node, scriptChanges,
  scriptPanel, storyboardChanges, storyboardPanel, textPanel,
} from './views.js';
import './creation.css';

const writers = new Set(['workspace_owner', 'workspace_admin', 'creator', 'editor']);
const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);
const prompts = ['帮我拍一条介绍店里招牌产品的短视频', '我想拍一条 15 秒的小店日常'];
const projectPath = id => '/create/' + encodeURIComponent(id);
const workbenchPath = id => '/workbench?project=' + encodeURIComponent(id) + '&stage=production';

export function mountCreation(root) {
  const sample = /^\/example\/?$/.test(location.pathname);
  const state = {project: sample ? loadExample() : null, user: null, workspaces: [], workspace: '', recent: [],
    loading: true, operation: '', notice: '', error: false, mode: 'script', selected: null, panelOpen: false,
    edit: false, field: null, products: [], selectedProducts: [], attempt: null, sent: '',
    briefOpen: false, thinking: false};
  let previewDispose = () => {};
  let pollTimer;
  let listSequence = 0;
  let pageSequence = 0;
  let startAttempt;
  const message = node('p', '', 'studio-status');
  const top = node('header', '', 'studio-header');
  const sidebar = node('aside', '', 'studio-sidebar');
  const header = node('div', '', 'studio-thread-header');
  const thread = node('div', '', 'studio-thread');
  const panel = node('aside', '', 'studio-panel');
  panel.id = 'studio-project-panel';
  const compose = node('form', '', 'studio-composer');
  const input = node('textarea');
  const composeOptions = node('div', '', 'studio-composer-options');
  const submit = node('button', '发送给导演', 'studio-button studio-primary');
  const formLabel = node('label', '发给导演的消息', 'studio-sr-only');
  const layout = node('div', '', 'studio-layout');
  const shell = node('div', '', 'studio-shell');
  const column = node('main', '', 'studio-column');
  input.id = 'director-studio-message';
  input.rows = 2;
  input.maxLength = 2000;
  formLabel.htmlFor = input.id;
  submit.type = 'submit';
  thread.setAttribute('aria-label', '创作对话');
  panel.setAttribute('aria-label', '成果预览');
  message.setAttribute('role', 'status');
  compose.append(formLabel, composeOptions, input, message, submit);
  column.append(header, thread, compose);
  layout.append(sidebar, column, panel);
  shell.append(top, layout);
  root.replaceChildren(shell);

  const records = () => [...(state.project?.records ?? [])].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  const activeRecords = () => records().filter(item => item.status === 'ready');
  const latest = kind => activeRecords().findLast(item => item.kind === kind &&
    (kind === 'script' || item.source_script_id === state.project.confirmed_script_id));
  const pending = () => records().find(item => item.status === 'generating');
  const busy = () => Boolean(state.operation || pending());
  const canWrite = () => sample || writers.has(state.project?.role);
  const canGenerate = () => sample || creators.has(state.project?.role);
  const canStart = () => creators.has(state.workspaces.find(item => item.id === state.workspace)?.role);
  const selected = () => records().find(item => item.id === state.selected) ||
    activeRecords().findLast(item => item.kind === 'script' && item.result.segments.length);
  const confirmed = () => state.project?.confirmed_script_id;
  const savedStatus = () => sample ? '示例进度已保存' : '已保存在云端';

  function note(value, error = false) {
    state.notice = value;
    state.error = error;
  }

  function setProject(project) {
    state.project = project;
    if (sample) saveExample(project);
    else {
      state.workspace = project.workspace_id;
      try { localStorage.setItem('director-recent-' + state.user.id, project.id); } catch { /* Optional shortcut. */ }
    }
  }

  async function fetchWorkspace(id) {
    const sequence = ++listSequence;
    state.workspace = id;
    state.recent = [];
    state.products = [];
    if (id !== state.project?.workspace_id) state.selectedProducts = [];
    if (!id) return;
    const [recent, products] = await Promise.allSettled([projects.list(id), creation.products(id)]);
    if (sequence !== listSequence) return;
    if (recent.status === 'fulfilled') state.recent = recent.value;
    if (products.status === 'fulfilled') state.products = products.value.filter(product => product.status !== 'archived');
    render();
  }

  async function openProject(id, push = true) {
    if (state.operation) return;
    const sequence = ++pageSequence;
    state.loading = true;
    state.project = null;
    state.selected = null;
    state.attempt = null;
    state.edit = false;
    state.panelOpen = false;
    state.briefOpen = false;
    state.mode = 'script';
    state.field = null;
    input.value = '';
    note('');
    if (push) history.pushState(null, '', id ? projectPath(id) : '/create');
    render();
    try {
      if (id && state.user) {
        const project = await creation.get(id);
        if (sequence !== pageSequence) return;
        const changedWorkspace = state.workspace !== project.workspace_id || !state.recent.length;
        setProject(project);
        if (!push && new URLSearchParams(location.search).get('panel') === 'brief') {
          state.briefOpen = state.panelOpen = true;
        }
        if (changedWorkspace) void fetchWorkspace(project.workspace_id);
      }
    } catch (error) {
      if (sequence === pageSequence) note(error.message, true);
    } finally {
      if (sequence === pageSequence) {
        state.loading = false;
        render();
        if (pending()) scrollThread();
      }
    }
  }

  function openPanel(record) {
    state.selected = record.id;
    state.briefOpen = false;
    state.panelOpen = true;
    state.edit = false;
    render();
  }

  function previousFor(record) {
    return activeRecords().filter(item => item.kind === record.kind && item.source_script_id === record.source_script_id &&
      (item.result.version || 0) < (record.result.version || Infinity)).at(-1);
  }

  function changesFor(record) {
    const previous = previousFor(record);
    if (!previous) return [];
    return record.kind === 'storyboard' ? storyboardChanges(previous.result.shots, record.result.shots) :
      record.kind === 'script' ? scriptChanges(previous.result.segments, record.result.segments) : [];
  }

  function approved(record) {
    return record.id === confirmed() || record.id === state.project.confirmed_storyboard_id;
  }

  function canConfirm(record) {
    return canWrite() && !busy() && !approved(record) && record.status === 'ready' &&
      ((record.kind === 'script' && record.result.segments.length) ||
        (record.kind === 'storyboard' && record.source_script_id === confirmed()));
  }

  function setComposer(kind, value = '', specificField = null) {
    state.mode = kind;
    state.field = specificField;
    state.panelOpen = false;
    input.value = value;
    render();
    input.focus();
  }

  async function doWork(label, work, thinking = false) {
    if (busy()) return;
    note('');
    state.operation = label;
    state.thinking = thinking;
    render();
    if (thinking) scrollThread();
    try {
      await work();
    } catch (error) {
      note(error.message, true);
      if (error.status === 409 && state.project && !sample) {
        try { setProject(await creation.get(state.project.id)); } catch { /* Keep the current draft and message. */ }
      }
    } finally {
      state.operation = '';
      state.thinking = false;
      state.sent = '';
      render();
      scrollThread();
    }
  }

  async function startCloud(idea, imported) {
    if (!canStart()) throw new Error('请选择可以新建项目的工作空间');
    const start = {idea, workspace: state.workspace, imported: Boolean(imported)};
    if (JSON.stringify(startAttempt?.input) !== JSON.stringify(start)) {
      startAttempt = {input: start, key: crypto.randomUUID()};
    }
    const project = await creation.start(state.workspace, {idea, request_key: startAttempt.key,
      ...(imported ? {preset: 'cafe', sample_script: imported} : {})});
    startAttempt = null;
    if (sample) {
      location.assign(projectPath(project.id));
      return;
    }
    setProject(project);
    history.pushState(null, '', projectPath(project.id));
    void fetchWorkspace(project.workspace_id);
  }

  async function performGeneration(kind, instruction, specificField, show) {
    if (sample) {
      await new Promise(resolve => setTimeout(resolve, 500));
      setProject(generateExample(state.project, kind, instruction, specificField));
      state.selected = latest(kind).id;
      state.panelOpen = show;
      input.value = '';
      note(savedStatus());
      return;
    }
    const project = state.project;
    const request = {kind, instruction, product_ids: state.selectedProducts, ...(specificField ? {field: specificField} : {})};
    const fingerprint = JSON.stringify(request);
    const key = state.attempt?.projectId === project.id && state.attempt.fingerprint === fingerprint ?
      state.attempt.key : crypto.randomUUID();
    state.attempt = {projectId: project.id, fingerprint, key, kind, field: specificField, instruction, show};
    let response;
    try {
      response = await creation.generate(project.id, {...request, request_key: key, expected_revision: project.revision});
    } catch (error) {
      if (error.status !== 0 && error.status < 500) throw error;
      response = await creation.get(project.id).catch(() => null);
      if (!response?.records.some(record => record.id === key)) throw error;
    }
    setProject(response);
    const record = response.records.find(item => item.id === key);
    finishGeneration(record);
  }

  function finishGeneration(record) {
    if (record?.status === 'ready') {
      state.selected = record.id;
      if (state.attempt?.show && !record.result.question) state.panelOpen = true;
      state.edit = false;
      input.value = '';
      state.field = null;
      note(savedStatus());
    } else if (record?.status === 'failed' || record?.status === 'expired') {
      note('模型这次没有生成成果。你可以重试。', true);
    } else if (record?.status === 'stale') {
      note('生成期间项目有了新版本。本次结果可以查看，当前版本已保留。', true);
    }
    if (record && record.status !== 'generating') state.attempt = null;
  }

  function request(kind, instruction = '', specificField = null, show = false) {
    if (busy()) return;
    state.mode = kind;
    state.field = specificField;
    state.sent = instruction;
    return doWork('导演正在生成' + kinds[kind] + '…', async () => {
      state.briefOpen = false;
      if (!state.project) {
        await startCloud(instruction);
        input.value = '';
        instruction = '';
        state.sent = '';
        render();
        scrollThread();
      }
      await performGeneration(kind, instruction, specificField, show);
    }, true);
  }

  function choose(kind) {
    state.mode = kind;
    state.field = null;
    const current = latest(kind);
    if (current) openPanel(current);
    else {
      state.panelOpen = false;
      void request(kind, '', null, true);
    }
  }

  function confirm(record) {
    return doWork('正在保存确认…', async () => {
      if (sample) {
        const patch = record.kind === 'script' ? {confirmed_script_id: record.id} :
          {confirmed_storyboard_id: record.id, storyboard: {shots: record.result.shots}};
        setProject({...state.project, ...patch, revision: state.project.revision + 1});
      } else {
        setProject(await creation.confirm(state.project.id, record.id, {expected_revision: state.project.revision}));
      }
      if (record.kind === 'script') {
        state.mode = 'script';
        state.field = null;
        state.panelOpen = false;
      }
      note(savedStatus());
    });
  }

  function revise(record, payload) {
    return doWork('正在保存修改…', async () => {
      if (sample) setProject(appendExample(state.project, record.kind, payload.text ||
        {...sampleScript(record), question: '', options: [], segments: payload.segments}));
      else setProject(await creation.revise(state.project.id, record.id, {...payload, request_key: crypto.randomUUID(),
        expected_revision: state.project.revision}));
      state.selected = latest(record.kind)?.id;
      state.edit = false;
      note(savedStatus());
    });
  }

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      note('已复制');
    } catch {
      note('浏览器未允许访问剪贴板，可以选中文字后复制。', true);
    }
    renderStatus();
  }

  function renderChrome() {
    const brand = link('小店导演', '/');
    brand.className = 'studio-brand';
    const navigation = node('nav', '', 'studio-navigation');
    navigation.setAttribute('aria-label', '主导航');
    navigation.append(link(sample ? '正式创作' : '体验示例', sample ? '/' : '/example'),
      link(state.user ? '我的账号' : '登录', state.user ? '/account' : '/login?next=' + encodeURIComponent(location.pathname)));
    top.replaceChildren(brand, node('span', sample ? '示例模式' : '云端创作', 'studio-chip'), navigation);

    const title = node('h2', sample ? '示例项目' : '云端项目');
    const sidebarHeader = node('div', '', 'studio-sidebar-heading');
    sidebarHeader.append(title);
    if (!sample && state.user) {
      const all = link('查看全部', '/projects');
      all.setAttribute('aria-label', '查看全部项目');
      sidebarHeader.append(all);
    }
    sidebar.replaceChildren(sidebarHeader);
    if (sample) {
      sidebar.append(node('p', '清晨第一杯手冲', 'studio-project-current'), node('p', '用示例素材体验剧本、分镜和文字创作。', 'studio-subtle'));
      return;
    }
    if (!state.user) {
      sidebar.append(node('p', '登录后可以在这里继续云端项目。', 'studio-subtle'));
      return;
    }
    if (state.workspaces.length > 1) {
      const label = node('label', '工作空间', 'studio-workspace');
      const select = node('select');
      for (const item of state.workspaces) {
        const option = node('option', item.name);
        option.value = item.id;
        select.append(option);
      }
      select.value = state.workspace;
      select.disabled = Boolean(state.operation);
      select.addEventListener('change', () => {
        const id = select.value;
        void openProject(null);
        void fetchWorkspace(id);
      });
      label.append(select);
      sidebar.append(label);
    } else if (state.workspaces[0]) {
      sidebar.append(node('p', state.workspaces[0].name, 'studio-subtle'));
    }
    const start = button('＋ 新建项目', () => void openProject(null));
    start.disabled = !canStart() || Boolean(state.operation);
    sidebar.append(start);
    const list = node('div', '', 'studio-project-list');
    for (const project of state.recent.slice(0, 16)) {
      const item = button(project.title, () => void openProject(project.id));
      item.disabled = Boolean(state.operation);
      if (project.id === state.project?.id) item.setAttribute('aria-current', 'page');
      list.append(item);
    }
    if (!state.recent.length) list.append(node('p', '暂无项目', 'studio-subtle'));
    sidebar.append(list);
  }

  function welcome() {
    const card = node('section', '', 'studio-welcome');
    const hero = node('div', '', 'studio-welcome-copy');
    hero.append(node('h1', '从一个想法，开始拍。'));
    const actions = node('div', '', 'studio-actions');
    if (!state.user) {
      hero.append(node('p', '跟 AI 导演聊聊你想拍什么，把想法变成剧本、分镜和可用的文字稿。'));
      actions.append(link('登录开始创作', '/login?next=%2Fcreate', true), link('体验示例', '/example'));
    } else {
      hero.append(node('p', canStart() ? '告诉导演你的店、想拍的主题，或直接描述脑海里的画面。' : '请选择有创作权限的工作空间。'));
      if (canStart()) for (const prompt of prompts) actions.append(button(prompt, () => setComposer('script', prompt)));
      try {
        const last = localStorage.getItem('director-recent-' + state.user.id);
        if (last) actions.append(button('继续上次项目', () => void openProject(last)));
      } catch { /* The project list is always available. */ }
    }
    hero.append(actions);
    const photo = node('img', '', 'studio-welcome-image');
    photo.src = ASSETS.cafe;
    photo.alt = '咖啡店的创作示例';
    card.append(hero, photo);
    return card;
  }

  function detailCard(project) {
    const brief = node('section', '', 'studio-brief');
    if (!canWrite()) {
      const data = Object.entries(briefFields).filter(([key]) => project.brief[key]);
      if (!data.length) brief.append(node('p', '这个项目还没有填写简报。'));
      for (const [key, label] of data) {
        brief.append(node('p', label + ' · ' + project.brief[key]));
      }
      return brief;
    }
    const form = node('form', '', 'studio-edit-form');
    const title = field('项目名称', project.title, {max: 120});
    title.control.required = true;
    const fields = Object.entries(briefFields).map(([key, label]) => [key, field(label,
      project.brief[key] ?? '', {number: key === 'duration', max: key === 'duration' ? 120 : 240})]);
    const save = node('button', '保存简报', 'studio-button');
    save.disabled = busy();
    form.append(title.group, ...fields.map(([, value]) => value.group), save);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void doWork('正在保存简报…', async () => {
        const data = {title: title.control.value, brief: Object.fromEntries(fields.map(([key, value]) =>
          [key, key === 'duration' ? Number(value.control.value) : value.control.value]))};
        if (sample) setProject({...state.project, ...data, revision: state.project.revision + 1});
        else setProject(await creation.details(project.id, {...data, expected_revision: project.revision}));
        note(savedStatus());
      });
    });
    brief.append(form);
    return brief;
  }

  function question(record) {
    const box = node('div', '', 'studio-question');
    box.append(markdown(record.result.question));
    const actions = node('div', '', 'studio-actions');
    for (const option of record.result.options) {
      const action = button(option, () => void request('script', option));
      action.disabled = !canGenerate() || busy() || latest('script') !== record;
      actions.append(action);
    }
    box.append(actions);
    return box;
  }

  function renderThread() {
    const project = state.project;
    header.replaceChildren(node('strong', project?.title || '导演对话'));
    if (project) {
      const brief = button('项目简报', () => {
        state.briefOpen = !state.briefOpen;
        state.panelOpen = state.briefOpen;
        state.edit = false;
        render();
        if (state.briefOpen) panel.querySelector('h2').focus();
      });
      brief.setAttribute('aria-controls', panel.id);
      brief.setAttribute('aria-expanded', String(state.briefOpen));
      header.append(brief);
    }
    if (project?.storyboard && !sample) header.append(link('制作工作台', workbenchPath(project.id)));
    const open = selected();
    if (open) header.append(button('查看成果', () => openPanel(open)));
    const scroll = thread.scrollTop;
    thread.replaceChildren();
    if (state.loading && !project) thread.append(node('p', '正在打开创作台…', 'studio-subtle studio-empty'));
    else if (!project) {
      thread.append(welcome());
      if (state.sent) thread.append(node('p', state.sent, 'studio-user-note'));
      if (state.thinking) thread.append(thinkingIndicator(state.operation));
    }
    else {
      if (project.idea) thread.append(node('p', project.idea, 'studio-user-note'));
      if (sample) {
        const copySample = state.user ? button('用这个示例新建项目', () => void doWork('正在复制到云端…', () =>
          startCloud(loadExample().idea, sampleScript(project.records.find(item => item.id === 'example-script'))))) :
          link('登录后用此示例新建', '/login?next=%2Fexample');
        if (state.user) copySample.disabled = !canStart() || busy();
        const actions = node('div', '', 'studio-actions studio-sample-actions');
        actions.append(copySample);
        thread.append(actions);
      }
      const history = records();
      if (!history.length && !project.idea && !project.storyboard && !state.thinking && canGenerate()) {
        const empty = node('section', '', 'studio-question');
        empty.append(node('h3', '这个项目想拍什么？'),
          node('p', '告诉导演拍摄对象、主题或目标，先写一版剧本。'));
        thread.append(empty);
      }
      for (const [index, record] of history.entries()) {
        if (record.instruction && (index > 0 || record.instruction !== project.idea)) {
          thread.append(node('p', record.instruction, 'studio-user-note'));
        }
        if (record.status === 'ready' || record.status === 'stale') {
          thread.append(record.result.question ? question(record) : artifactCard(record, {open: openPanel,
            confirm, approved: approved(record), canConfirm: canConfirm(record), sample, changes: changesFor(record)}));
        } else if (record.status !== 'generating') {
          const failed = node('div', '', 'studio-question');
          failed.append(node('p', '这次' + kinds[record.kind] + '生成未完成。'));
          if (!busy() && canGenerate() && record === history.at(-1) && (!record.source_script_id || record.source_script_id === confirmed())) {
            failed.append(button('重试', () => void request(record.kind, record.instruction, record.field)));
          }
          thread.append(failed);
        }
      }
      if (confirmed()) {
        const branch = node('section', '', 'studio-question studio-branch');
        const actions = node('div', '', 'studio-actions');
        branch.append(node('h3', '剧本已确认。先看分镜，还是直接创作文字？'));
        for (const [kind, label] of Object.entries({storyboard: '先看分镜', text: '直接文字创作'})) {
          const action = button(label, () => choose(kind), kind === 'storyboard');
          action.disabled = !latest(kind) && (busy() || !canGenerate());
          actions.append(action);
        }
        branch.append(actions);
        thread.append(branch);
      }
      if (!history.length && canGenerate() && !busy() && project.idea) {
        thread.append(button('生成剧本', () => void request('script'), true));
      }
      if (!history.length && project.storyboard) {
        const existing = node('section', '', 'studio-question');
        existing.append(node('p', '这个项目已经有分镜。'), link('打开分镜编辑', '/workbench?project=' + encodeURIComponent(project.id) + '&stage=editor'));
        thread.append(existing);
      }
      const active = pending();
      if (state.sent && !active) thread.append(node('p', state.sent, 'studio-user-note'));
      if (state.thinking || active) thread.append(thinkingIndicator(state.operation || '导演正在生成' + kinds[active.kind] + '…'));
      else if (state.operation) thread.append(node('p', state.operation, 'studio-progress'));
    }
    thread.scrollTop = scroll;
  }

  function renderPanel() {
    previewDispose();
    previewDispose = () => {};
    shell.classList.toggle('is-panel-open', state.panelOpen);
    const toolbar = node('div', '', 'studio-panel-toolbar');
    const title = node('h2', state.briefOpen ? '项目简报' : '成果预览');
    title.tabIndex = -1;
    toolbar.append(title, button('返回对话', () => {
      state.panelOpen = state.briefOpen = false;
      render();
    }));
    panel.replaceChildren(toolbar);
    if (state.briefOpen && state.project) {
      panel.append(detailCard(state.project));
      return;
    }
    const record = selected();
    if (!record || record.result?.question) {
      panel.append(node('p', '生成后，可以在这里查看完整剧本、逐镜预览和文字稿。', 'studio-empty studio-subtle'));
      return;
    }
    const tabs = node('div', '', 'studio-actions studio-tabs');
    for (const [kind, label] of Object.entries(kinds)) {
      const current = latest(kind);
      const item = current?.result.question ? selected()?.kind === kind ? selected() : null : current;
      const tab = button(label, () => openPanel(item));
      tab.disabled = !item;
      tab.setAttribute('aria-pressed', String(record.kind === kind));
      tabs.append(tab);
    }
    const editable = canWrite() && !busy() && record.status === 'ready' ?
      () => { state.edit = true; render(); } : null;
    const settings = {edit: state.edit, editable, copy, save: payload => void revise(record, payload),
      canConfirm: canConfirm(record), confirm: () => void confirm(record)};
    panel.append(tabs);
    if (record.kind === 'script') panel.append(scriptPanel(record, settings));
    if (record.kind === 'text') panel.append(textPanel(record, {...settings,
      rewrite: canGenerate() && !busy() && record.id === latest('text')?.id ? key => setComposer('text', '', key) : null,
      showStoryboard: confirmed() && (latest('storyboard') || canGenerate()) ? () => choose('storyboard') : null}));
    if (record.kind === 'storyboard') panel.append(storyboardPanel(record, {...settings, sample, changes: changesFor(record),
      production: !sample && approved(record) && state.project.storyboard ? workbenchPath(state.project.id) : null,
      onDispose: dispose => { previewDispose = dispose; }}));
    if (state.edit) panel.append(button('取消编辑', () => { state.edit = false; render(); }));
  }

  function renderStatus() {
    message.textContent = state.notice || (state.project ? (sample ? '示例模式 · 使用预置结果' : '进度保存在云端') : '');
    message.classList.toggle('is-error', state.error);
  }

  function renderComposer() {
    const usable = state.project ? canGenerate() : canStart();
    compose.hidden = state.loading || (!(sample || state.user) && !state.notice);
    composeOptions.replaceChildren();
    if (state.error && state.notice === '当前角色未启用 AI 对话' &&
      ['platform_super_admin', 'platform_operator'].includes(state.user?.platform_role)) {
      composeOptions.append(link('到后台设置角色额度', '/admin/quotas'));
    }
    if (state.project && usable && confirmed()) {
      for (const [kind, label] of Object.entries(kinds)) {
        const action = button(label, () => setComposer(kind, input.value));
        action.setAttribute('aria-pressed', String(state.mode === kind));
        action.disabled = busy();
        composeOptions.append(action);
      }
    }
    if (state.field) composeOptions.append(node('span', '改写 · ' + copyFields[state.field], 'studio-chip'));
    if (!sample && usable && state.products.length) {
      const attached = node('details');
      attached.append(node('summary', '商品资料' + (state.selectedProducts.length ? ' · ' + state.selectedProducts.length : '')));
      for (const product of state.products) {
        const label = node('label', product.name || product.title);
        const check = node('input');
        check.type = 'checkbox';
        check.checked = state.selectedProducts.includes(product.id);
        check.disabled = busy() || (!check.checked && state.selectedProducts.length >= 4);
        check.addEventListener('change', () => {
          state.selectedProducts = check.checked ? [...state.selectedProducts, product.id] :
            state.selectedProducts.filter(id => id !== product.id);
          renderComposer();
          composeOptions.querySelector('details').open = true;
        });
        label.prepend(check);
        attached.append(label);
      }
      composeOptions.append(attached);
    }
    input.disabled = !usable || busy();
    submit.disabled = !usable || busy();
    input.placeholder = state.project && (state.project.idea || state.project.storyboard || activeRecords().length)
      ? '说说你想怎么改' + kinds[state.mode] + '…'
      : '例如：给周末上新的花束拍一条 15 秒短片。';
    if (!usable && state.project && !state.notice) note('当前角色可查看项目，生成需要创作者权限。');
    renderStatus();
  }

  function scrollThread() { thread.scrollTop = thread.scrollHeight; }

  function render() {
    renderChrome();
    renderThread();
    renderPanel();
    renderComposer();
    clearTimeout(pollTimer);
    const active = pending();
    if (!sample && state.project && active && !state.operation) {
      const id = state.project.id;
      pollTimer = setTimeout(async () => {
        try {
          const project = await creation.get(id);
          if (state.project?.id !== id) return;
          setProject(project);
          finishGeneration(project.records.find(record => record.id === active.id));
        } catch { /* A later poll can recover a transient connection failure. */ }
        render();
      }, 3000);
    }
  }

  compose.addEventListener('submit', event => {
    event.preventDefault();
    const instruction = input.value.trim();
    if (!instruction || input.disabled) return;
    void request(state.mode, instruction, state.field);
  });
  bindEnterToSend(input, () => compose.requestSubmit());
  window.addEventListener('popstate', () => { if (!sample) void openProject(location.pathname.split('/')[2], false); });
  render();
  auth.me().then(async user => {
    state.user = user;
    state.workspaces = await auth.workspaces();
    state.workspace = (state.workspaces.find(item => creators.has(item.role)) || state.workspaces[0])?.id || '';
    if (!sample && location.pathname.split('/')[2]) await openProject(location.pathname.split('/')[2], false);
    else if (state.workspace && !sample) void fetchWorkspace(state.workspace);
  }).catch(error => {
    if (error.status !== 401) note(error.message, true);
  }).finally(() => {
    state.loading = false;
    render();
  });
}
