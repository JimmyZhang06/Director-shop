import { state } from '../../app/state.js';
import { auth } from '../../services/auth-api.js';
import { creation } from '../../services/project-api.js';
import { homepageIdeaKey, thinkingIndicator } from '../../shared/conversation.js';
import { appendExample, generateExample, loadExample, sampleScript, saveExample } from './example.js';
import {
  artifactCard, briefFields, button, copyFields, field, kinds, link, markdown, node, scriptChanges,
  scriptPanel, storyboardChanges, storyboardPanel, textPanel,
} from './views.js';
import './flow.css';

const writers = new Set(['workspace_owner', 'workspace_admin', 'creator', 'editor']);
const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);
const projectUrl = id => '/workbench?project=' + encodeURIComponent(id);
const CHECK_INTERVAL = 3000;
const RECEIPT_CHECK_WINDOW = 18000;
let disposePreview = () => {};
let pollTimer;

export function openCreationFlow({ project = null, example = false, showBrief = false } = {}) {
  state.creationFlow = {
    project: example ? loadExample() : project, example, showBrief, kind: 'script',
    selected: null, edit: false, busy: '', error: '', success: '', sent: '', field: null, productIds: [],
  };
  state.stage = 'chat';
}

function saveFlow(flow, project) {
  flow.project = project;
  if (flow.example) saveExample(project);
}

function latest(flow, kind) {
  return flow.project?.records?.findLast(item => item.status === 'ready' && item.kind === kind &&
    (kind === 'script' || item.source_script_id === flow.project.confirmed_script_id));
}

function updateInput(text) {
  const input = document.getElementById('chatInput');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function act(flow, message, renderAll, work) {
  if (flow.busy || flow.generation?.checkUntil || flow.project?.records?.some(item => item.status === 'generating')) return;
  flow.busy = message;
  flow.error = flow.success = '';
  renderAll();
  const scroller = document.getElementById('chatScroll');
  scroller.scrollTop = scroller.scrollHeight;
  try {
    await work();
  } catch (error) {
    flow.error = error.message;
    if (error.status === 409 && flow.project && !flow.example) {
      const fresh = await creation.get(flow.project.id).catch(() => null);
      if (fresh) saveFlow(flow, fresh);
    }
  } finally {
    flow.busy = flow.sent = '';
    if (state.creationFlow === flow) {
      renderAll();
      scroller.scrollTop = scroller.scrollHeight;
    }
  }
}

async function getWorkspace() {
  if (state.workspaces.some(item => creators.has(item.role))) {
    return state.workspaces.find(item => creators.has(item.role)).id;
  }
  const workspaces = await auth.workspaces();
  state.workspaces = workspaces;
  const workspace = workspaces.find(item => creators.has(item.role));
  if (!workspace) throw new Error('当前工作空间没有创作权限。');
  return workspace.id;
}

function resolveGeneration(flow, record, renderAll) {
  if (!record || record.status === 'generating') return;
  flow.generation = null;
  if (record.status === 'ready') {
    flow.error = '';
    flow.success = flow.example ? '示例进度已保存' : '已保存在云端';
    if (record.kind !== 'script') flow.selected = record.id;
    flow.field = null;
    updateInput('');
  } else if (record.status === 'stale') flow.error = '生成期间项目有更新，可以打开这次的草稿对比。';
  renderAll();
}

function checkReceipt(generation) {
  generation.uncertain = true;
  generation.checkUntil = Date.now() + RECEIPT_CHECK_WINDOW;
  generation.nextCheckAt = Date.now();
}

async function refreshGeneration(flow, id, renderAll) {
  if (state.creationFlow !== flow) return;
  flow.checkInFlight = true;
  const fresh = await creation.get(flow.project.id).catch(() => null);
  flow.checkInFlight = false;
  if (state.creationFlow !== flow) return;
  flow.statusUnavailable = !fresh;
  if (fresh) saveFlow(flow, fresh);
  const record = fresh?.records.find(item => item.id === id);
  const generation = flow.generation;
  if (record) {
    if (generation?.key === id) {
      generation.uncertain = false;
      generation.checkUntil = 0;
    }
    if (record.status !== 'generating') {
      resolveGeneration(flow, record, renderAll);
      return;
    }
  } else if (generation?.checkUntil && Date.now() >= generation.checkUntil) {
    generation.checkUntil = 0;
  }
  if (generation) generation.nextCheckAt = Date.now() + CHECK_INTERVAL;
  renderAll();
}

async function generate(flow, kind, instruction, renderAll, original) {
  if (flow.busy || flow.generation?.checkUntil || flow.project?.records?.some(item => item.status === 'generating')) return;
  flow.kind = kind;
  flow.sent = instruction;
  await act(flow, '导演正在生成' + kinds[kind] + '…', renderAll, async () => {
    if (flow.example) {
      await new Promise(resolve => setTimeout(resolve, 400));
      saveFlow(flow, generateExample(flow.project, kind, instruction, flow.field));
      resolveGeneration(flow, latest(flow, kind), renderAll);
      return;
    }
    if (!flow.project) {
      let workspace;
      try {
        workspace = await getWorkspace();
      } catch (error) {
        if (error.status !== 401) throw error;
        sessionStorage.setItem(homepageIdeaKey, instruction);
        location.assign('/login?next=%2Fcreate');
        return;
      }
      if (flow.start?.workspace !== workspace || flow.start?.idea !== instruction) {
        flow.start = {workspace, idea: instruction, key: crypto.randomUUID()};
      }
      saveFlow(flow, await creation.start(workspace, {idea: instruction, request_key: flow.start.key}));
      history.replaceState(null, '', projectUrl(flow.project.id));
      flow.sent = instruction = '';
      updateInput('');
      renderAll();
    }
    const fingerprint = JSON.stringify([kind, instruction, flow.field, flow.productIds]);
    const key = original?.request_key || (flow.generation?.fingerprint === fingerprint ? flow.generation.key : crypto.randomUUID());
    const id = flow.project.id;
    const payload = original || {kind, instruction, expected_revision: flow.project.revision, request_key: key, product_ids: flow.productIds};
    if (!original && flow.field) payload.field = flow.field;
    flow.generation = {fingerprint, key, payload};
    flow.statusUnavailable = false;
    let fresh;
    try {
      fresh = await creation.generate(id, payload);
    } catch (error) {
      if (!(error.status === 0 || error.status >= 500 || (error.status >= 200 && error.status < 300))) throw error;
      checkReceipt(flow.generation);
      return;
    }
    saveFlow(flow, fresh);
    const record = fresh.records.find(item => item.id === key);
    if (record) resolveGeneration(flow, record, renderAll);
    else checkReceipt(flow.generation);
  });
}

export function sendCreationMessage(text, renderAll) {
  if (!state.creationFlow) openCreationFlow();
  return generate(state.creationFlow, state.creationFlow.kind, text, renderAll);
}

function confirm(flow, record, renderAll) {
  return act(flow, '正在保存确认…', renderAll, async () => {
    const project = flow.project;
    if (flow.example) {
      const change = record.kind === 'script' ? {confirmed_script_id: record.id} :
        {confirmed_storyboard_id: record.id, storyboard: {shots: record.result.shots}};
      saveFlow(flow, {...project, ...change, revision: project.revision + 1});
    } else {
      saveFlow(flow, await creation.confirm(project.id, record.id, {expected_revision: project.revision}));
    }
    flow.success = '已保存';
    flow.kind = record.kind;
  });
}

function revise(flow, record, payload, renderAll) {
  return act(flow, '正在保存修改…', renderAll, async () => {
    const project = flow.project;
    if (flow.example) {
      saveFlow(flow, appendExample(project, record.kind, payload.text ||
        {...sampleScript(record), question: '', options: [], segments: payload.segments}));
    } else {
      saveFlow(flow, await creation.revise(project.id, record.id, {...payload, request_key: crypto.randomUUID(),
        expected_revision: project.revision}));
    }
    flow.selected = latest(flow, record.kind)?.id;
    flow.edit = false;
    flow.success = '已保存';
  });
}

function showBrief(flow, renderAll, editable) {
  const brief = node('details', '', 'milk-card studio-brief');
  brief.open = flow.showBrief;
  brief.addEventListener('toggle', () => { flow.showBrief = brief.open; });
  brief.append(node('summary', '项目简报'));
  const project = flow.project;
  if (!editable) {
    for (const [key, label] of Object.entries(briefFields)) {
      if (project.brief[key]) brief.append(node('p', label + ' · ' + project.brief[key]));
    }
    return brief;
  }
  const form = node('form', '', 'studio-edit-form');
  const title = field('项目名称', project.title, {max: 120});
  title.control.required = true;
  const fields = Object.entries(briefFields).map(([key, label]) => [key, field(label, project.brief[key],
    {number: key === 'duration', max: key === 'duration' ? 120 : 240})]);
  const save = node('button', '保存简报', 'studio-button studio-primary voice-orb');
  save.disabled = Boolean(flow.busy);
  form.append(title.group, ...fields.map(([, value]) => value.group), save);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void act(flow, '正在保存简报…', renderAll, async () => {
      const data = {title: title.control.value, brief: Object.fromEntries(fields.map(([key, value]) =>
        [key, key === 'duration' ? Number(value.control.value) : value.control.value]))};
      if (flow.example) saveFlow(flow, {...project, ...data, revision: project.revision + 1});
      else saveFlow(flow, await creation.details(project.id, {...data, expected_revision: project.revision}));
      flow.success = '简报已保存';
    });
  });
  brief.append(form);
  return brief;
}

export function renderCreationFlow(stream, renderAll) {
  disposePreview();
  disposePreview = () => {};
  clearTimeout(pollTimer);
  const flow = state.creationFlow;
  if (!flow) {
    if (stream.classList.contains('inline-creation')) {
      const input = document.getElementById('chatInput');
      input.placeholder = '今天想拍什么？';
      input.disabled = document.getElementById('btnSendChat').disabled = false;
    }
    stream.classList.remove('inline-creation');
    return;
  }
  const project = flow.project;
  const active = project?.records?.find(item => item.status === 'generating');
  const generation = flow.generation;
  const checking = Boolean(generation?.checkUntil);
  const idle = !flow.busy && !active && !checking;
  const editable = flow.example || writers.has(project?.role);
  const canGenerate = flow.example || creators.has(project?.role);
  const stageUrl = stage => projectUrl(project.id) + '&stage=' + stage;
  const choose = kind => {
    flow.kind = kind;
    flow.field = null;
    const draft = latest(flow, kind);
    if (draft) {
      flow.selected = draft.id;
      flow.edit = false;
      renderAll();
    } else void generate(flow, kind, '', renderAll);
  };
  const copy = async value => {
    try {
      await navigator.clipboard.writeText(value);
      flow.success = '已复制';
    } catch {
      flow.error = '浏览器未允许复制，可以选中文字后复制。';
    }
    renderAll();
  };

  stream.classList.add('inline-creation');
  stream.replaceChildren();
  const intro = node('section', '', 'milk-card studio-intro');
  intro.append(node('h1', project?.title || '今天想拍什么？', 'font-serif text-2xl'));
  const actions = node('div', '', 'studio-actions');
  actions.append(link('我的项目', '/projects'));
  if (project?.storyboard && !flow.example) {
    actions.append(link('编辑分镜', stageUrl('editor')), link('制作视频', stageUrl('production')));
  }
  if (flow.example) {
    actions.append(link('开始正式创作', '/workbench?mode=cloud'));
    const copyExample = button('用这个示例新建项目', () => void act(flow, '正在复制示例…', renderAll, async () => {
      let workspace;
      try {
        workspace = await getWorkspace();
      } catch (error) {
        if (error.status !== 401) throw error;
        location.assign('/login?next=%2Fexample');
        return;
      }
      flow.exampleCopyKey ??= crypto.randomUUID();
      const result = await creation.start(workspace, {idea: project.idea, request_key: flow.exampleCopyKey,
        sample_script: sampleScript(project.records.find(item => item.id === 'example-script'))});
      location.assign(projectUrl(result.id));
    }));
    copyExample.disabled = !idle;
    actions.append(copyExample);
  }
  intro.append(actions);
  if (!project?.idea && !project?.records?.length) {
    intro.append(node('p', '告诉导演拍摄对象、主题或目标，先写一版剧本。'));
  }
  stream.append(intro);
  if (project) {
    stream.append(showBrief(flow, renderAll, editable));
    if (!flow.example && canGenerate && !flow.products) {
      flow.products = [];
      void creation.products(project.workspace_id).then(products => {
        flow.products = products.filter(item => item.status === 'active');
        if (state.creationFlow === flow) renderAll();
      }).catch(() => { /* Product context is optional. */ });
    }
    if (flow.products?.length) {
      const items = node('details', '', 'milk-card studio-brief');
      items.open = Boolean(flow.showProducts);
      items.addEventListener('toggle', () => { flow.showProducts = items.open; });
      items.append(node('summary', '引用商品资料' + (flow.productIds.length ? ' · ' + flow.productIds.length : '')));
      for (const product of flow.products) {
        const label = node('label', product.name, 'studio-product');
        const check = node('input');
        check.type = 'checkbox';
        check.checked = flow.productIds.includes(product.id);
        check.disabled = !idle || (!check.checked && flow.productIds.length >= 4);
        check.addEventListener('change', () => {
          flow.productIds = check.checked ? [...flow.productIds, product.id] : flow.productIds.filter(id => id !== product.id);
          renderAll();
        });
        label.prepend(check);
        items.append(label);
      }
      stream.append(items);
    }
    if (project.idea) stream.append(node('p', project.idea, 'studio-user-note'));
    const history = project.records ?? [];
    for (const [index, item] of history.entries()) {
      if (item.instruction && (index > 0 || item.instruction !== project.idea)) {
        stream.append(node('p', item.instruction, 'studio-user-note'));
      }
      if (item.status === 'generating') continue;
      if (!item.result) {
        const message = item.status === 'expired' ? kinds[item.kind] + '生成已超时，可以重试。' :
          kinds[item.kind] + '生成失败，可以重试。';
        const failure = node('div', '', 'milk-card studio-question');
        failure.append(node('p', message, 'studio-status'));
        if (item === history.at(-1) && idle && canGenerate) {
          const retry = node('div', '', 'studio-actions');
          retry.append(button('重试生成' + kinds[item.kind], () => {
            flow.field = item.field || null;
            void generate(flow, item.kind, item.instruction, renderAll);
          }));
          failure.append(retry);
        }
        stream.append(failure);
        continue;
      }
      if (item.result.question) {
        const question = node('div', '', 'milk-card studio-question');
        question.append(markdown(item.result.question));
        if (item === latest(flow, 'script') && idle && canGenerate) {
          for (const option of item.result.options) question.append(button(option, () => void generate(flow, 'script', option, renderAll)));
        }
        stream.append(question);
        continue;
      }
      const approved = item.id === project.confirmed_script_id || item.id === project.confirmed_storyboard_id;
      const allowed = editable && idle && !approved && item.status === 'ready' &&
        (item.kind === 'script' || (item.kind === 'storyboard' && item.source_script_id === project.confirmed_script_id));
      const previous = history.slice(0, index).findLast(record => record.kind === item.kind &&
        record.status === 'ready' && record.source_script_id === item.source_script_id);
      const changes = item.kind === 'script' ? scriptChanges(previous?.result.segments, item.result.segments) :
        item.kind === 'storyboard' ? storyboardChanges(previous?.result.shots, item.result.shots) : [];
      const confirmItem = () => void confirm(flow, item, renderAll);
      const card = artifactCard(item, {sample: flow.example, changes, approved, canConfirm: allowed,
        confirm: confirmItem, open: () => {
          flow.selected = flow.selected === item.id ? null : item.id;
          flow.edit = false;
          renderAll();
          document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
        }});
      stream.append(card);
      if (flow.selected !== item.id) continue;
      const settings = {edit: flow.edit, editable: editable && idle && item.status === 'ready' ? () => {
        flow.edit = true;
        renderAll();
      } : null, cancel: () => {
        flow.edit = false;
        renderAll();
      }, save: payload => void revise(flow, item, payload, renderAll), confirm: confirmItem, canConfirm: allowed, copy};
      const detail = node('div', '', 'milk-card studio-inline-detail');
      detail.id = 'inline-creation-detail';
      if (item.kind === 'script') detail.append(scriptPanel(item, settings));
      else if (item.kind === 'text') detail.append(textPanel(item, {...settings, showStoryboard: () => choose('storyboard'),
        rewrite: idle && canGenerate && item === latest(flow, 'text') ? key => {
          flow.kind = 'text';
          flow.field = key;
          renderAll();
          document.getElementById('chatInput').focus();
        } : null}));
      else detail.append(storyboardPanel(item, {...settings, changes, sample: flow.example,
        production: approved && project.storyboard && !flow.example ? stageUrl('production') : null,
        onDispose: dispose => { disposePreview = dispose; }}));
      stream.append(detail);
    }
    if (project.confirmed_script_id) {
      const next = node('section', '', 'milk-card studio-question');
      next.append(node('h2', '剧本已确认，接下来想做什么？', 'font-serif text-lg'));
      const choices = node('div', '', 'studio-actions');
      for (const [label, kind] of [['先看分镜', 'storyboard'], ['直接文字创作', 'text']]) {
        const control = button(label, () => choose(kind), kind === 'storyboard');
        control.disabled = !latest(flow, kind) && (!idle || !canGenerate);
        choices.append(control);
      }
      if (idle && canGenerate) choices.append(button('继续修改剧本', () => {
        flow.kind = 'script';
        flow.field = null;
        renderAll();
        document.getElementById('chatInput').focus();
      }));
      next.append(choices);
      stream.append(next);
    } else if (project.idea && !history.length && idle && canGenerate) {
      stream.append(button('生成剧本', () => choose('script'), true));
    }
  }
  const input = document.getElementById('chatInput');
  input.disabled = !idle || (Boolean(project) && !canGenerate);
  input.placeholder = flow.field ? '说说想怎么改「' + copyFields[flow.field] + '」' :
    project?.records?.length ? '说说想怎么改' + kinds[flow.kind] + '…' : '今天想拍什么？';
  document.getElementById('btnSendChat').disabled = input.disabled;
  const sent = flow.sent || (generation?.uncertain ? generation.payload.instruction : '');
  if (sent && !active) stream.append(node('p', sent, 'studio-user-note'));
  if (flow.busy || checking || active) {
    const waiting = checking || flow.statusUnavailable ? '还在确认这次生成的状态，请稍等…' : '导演正在生成' + kinds[active?.kind] + '…';
    stream.append(thinkingIndicator(flow.busy || waiting));
  } else if (generation?.uncertain) {
    const status = node('div', '', 'milk-card studio-question');
    const text = node('p', '暂时无法确认结果。可以重新查询，或用同一个请求重试。');
    text.setAttribute('role', 'status');
    const options = node('div', '', 'studio-actions');
    options.append(button('重新查询结果', () => {
      checkReceipt(generation);
      renderAll();
    }));
    if (canGenerate) options.append(button('重试原请求', () => {
      void generate(flow, generation.payload.kind, generation.payload.instruction, renderAll, generation.payload);
    }));
    status.append(text, options);
    stream.append(status);
  }
  if (flow.error || flow.success) {
    const status = node('p', flow.error || flow.success, 'studio-status');
    status.setAttribute('role', 'status');
    stream.append(status);
  }
  if ((checking || active) && !flow.busy && !flow.checkInFlight && !flow.example) {
    const next = generation?.nextCheckAt ?? Date.now() + CHECK_INTERVAL;
    pollTimer = setTimeout(() => void refreshGeneration(flow, checking ? generation.key : active.id, renderAll),
      Math.max(0, next - Date.now()));
  }
}
