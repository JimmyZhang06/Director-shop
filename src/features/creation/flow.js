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
  const flow = state.creationFlow = {
    project: example ? loadExample() : project, example, showBrief, kind: 'script',
    selected: null, edit: false, busy: '', error: '', success: '', sent: '', field: null, productIds: [],
    revisionDrafts: new Map(), viewedShots: new Map(), targetId: null, shotId: null, promptEdit: null,
  };
  const records = flow.project?.records || [];
  let remembered;
  if (project && !example) {
    try { remembered = JSON.parse(sessionStorage.getItem('director-target-' + project.id)); } catch { /* The latest artifact is available. */ }
  }
  const restored = remembered && records.find(item => item.id === remembered.id && item === latest(flow, item.kind));
  const current = restored || records.findLast(item => item === latest(flow, item.kind));
  if (current) {
    setTarget(flow, current.kind, current, restored ? remembered : {});
    if (restored) flow.selected = restored.id;
    if (flow.shotId) flow.viewedShots.set(current.id, flow.shotId);
  }
  state.stage = 'chat';
}

function setTarget(flow, kind, record, {field = null, shotId = null} = {}) {
  flow.kind = kind;
  flow.targetId = record?.id ?? null;
  flow.field = kind === 'text' && Object.hasOwn(copyFields, field) ? field : null;
  flow.shotId = kind === 'storyboard' && record?.result?.shots.some(shot => shot.id === shotId) ? shotId : null;
  if (flow.project && !flow.example) {
    try {
      sessionStorage.setItem('director-target-' + flow.project.id, JSON.stringify({
        id: flow.targetId, field: flow.field, shotId: flow.shotId,
      }));
    } catch { /* Editing remains available without storage. */ }
  }
}

function saveFlow(flow, project) {
  flow.project = project;
  if (flow.example) saveExample(project);
}

function latest(flow, kind) {
  return flow.project?.records?.filter(item => item.status === 'ready' && item.kind === kind &&
    (kind === 'script' || item.source_script_id === flow.project.confirmed_script_id))
    .reduce((newest, item) => (item.result.version ?? 0) >= (newest?.result.version ?? 0) ? item : newest, undefined);
}

function updateInput(text) {
  const input = document.getElementById('chatInput');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function act(flow, message, renderAll, work, keepPosition = false) {
  if (flow.busy || flow.generation?.checkUntil || flow.project?.records?.some(item => item.status === 'generating')) return;
  flow.busy = message;
  flow.error = flow.success = '';
  renderAll();
  const scroller = document.getElementById('chatScroll');
  if (!keepPosition) scroller.scrollTop = scroller.scrollHeight;
  try {
    return await work();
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
      if (!keepPosition) scroller.scrollTop = scroller.scrollHeight;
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
  const modifiedShot = flow.generation?.payload?.shot_id || flow.shotId;
  flow.generation = null;
  if (record.status === 'ready') {
    flow.error = '';
    flow.success = record.result.question ? '' : (flow.example ? '示例进度已保存' : '已保存在云端');
    if (record.kind !== 'script') flow.selected = record.id;
    setTarget(flow, record.kind, record, {shotId: modifiedShot});
    if (flow.shotId) flow.viewedShots.set(record.id, flow.shotId);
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
  return act(flow, '导演正在生成' + kinds[kind] + '…', renderAll, async () => {
    if (flow.example) {
      await new Promise(resolve => setTimeout(resolve, 400));
      saveFlow(flow, generateExample(flow.project, kind, instruction, flow.field, flow.shotId));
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
    const fingerprint = JSON.stringify([kind, instruction, flow.field, flow.productIds, flow.targetId, flow.shotId]);
    const key = original?.request_key || (flow.generation?.fingerprint === fingerprint ? flow.generation.key : crypto.randomUUID());
    const id = flow.project.id;
    const payload = original || {kind, instruction, expected_revision: flow.project.revision, request_key: key, product_ids: flow.productIds};
    if (!original && flow.field) payload.field = flow.field;
    if (!original && flow.targetId) payload.base_artifact_id = flow.targetId;
    if (!original && flow.shotId) payload.shot_id = flow.shotId;
    if (!original && kind !== 'script' && flow.project.confirmed_script_id) payload.source_script_id = flow.project.confirmed_script_id;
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
    return record;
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
    setTarget(flow, record.kind, latest(flow, record.kind));
  });
}

function draftKey(record, shotId) {
  return shotId ? record.id + '/' + shotId : record.id;
}

function revise(flow, record, payload, renderAll, allowRebase = false) {
  const draftId = draftKey(record, payload.shot_prompts?.shot_id);
  const base = flow.revisionDrafts.get(draftId) || {revision: flow.project.revision, payload};
  const expectedRevision = allowRebase ? flow.project.revision : base.revision;
  let target = record;
  if (allowRebase && payload.shot_prompts) target = latest(flow, 'storyboard') || record;
  const key = base.key && base.submission === JSON.stringify([target.id, expectedRevision, payload])
    ? base.key : crypto.randomUUID();
  flow.revisionDrafts.set(draftId, {...base, payload, key, submission: JSON.stringify([target.id, expectedRevision, payload])});
  return act(flow, '正在保存修改…', renderAll, async () => {
    const project = flow.project;
    if (flow.example) {
      const result = payload.shot_prompts ? {...target.result, message: '已保存这一镜的提示词草稿。',
        shots: target.result.shots.map(shot => shot.id === payload.shot_prompts.shot_id ?
          {...shot, image_prompt: payload.shot_prompts.image_prompt, video_prompt: payload.shot_prompts.video_prompt} : shot)} :
        payload.text || {...sampleScript(record), question: '', options: [], segments: payload.segments};
      saveFlow(flow, appendExample(project, record.kind, result));
    } else {
      saveFlow(flow, await creation.revise(project.id, target.id, {...payload, request_key: key, expected_revision: expectedRevision}));
    }
    flow.revisionDrafts.delete(draftId);
    const saved = latest(flow, record.kind);
    flow.selected = saved?.id;
    setTarget(flow, record.kind, saved, {shotId: payload.shot_prompts?.shot_id});
    if (flow.shotId) flow.viewedShots.set(saved.id, flow.shotId);
    flow.edit = false;
    flow.promptEdit = null;
    flow.success = '已保存';
  }, true);
}

function showBrief(flow, renderAll, editable, idle) {
  const brief = node('section', '', 'studio-brief');
  const heading = node('div', '', 'studio-brief-heading');
  heading.append(node('h2', '项目简报', 'font-serif'));
  brief.append(heading);
  const project = flow.project;
  if (!editable || !flow.showBrief) {
    if (editable) {
      const edit = button('编辑简报', () => {
        flow.showBrief = true;
        flow.briefSaved = false;
        renderAll();
        document.getElementById('studio-brief-title')?.focus();
      });
      edit.id = 'studio-edit-brief';
      edit.disabled = !idle;
      heading.append(edit);
    }
    const summary = node('dl', '', 'studio-brief-grid studio-brief-summary');
    for (const [key, label] of Object.entries(briefFields)) {
      const value = project.brief?.[key];
      if (!value) continue;
      const item = node('div', '', key === 'constraints' ? 'studio-brief-wide' : '');
      item.append(node('dt', label), node('dd', key === 'duration' ? value + ' 秒' : value));
      summary.append(item);
    }
    brief.append(summary.childElementCount ? summary : node('p', '尚未填写简报', 'studio-subtle'));
    if (flow.briefSaved) {
      const notice = node('p', '简报已保存', 'studio-status');
      notice.setAttribute('role', 'status');
      brief.append(notice);
    }
    return brief;
  }
  const form = node('form', '', 'studio-brief-grid studio-brief-form');
  const draft = flow.briefDraft ?? project;
  const title = field('项目名称', draft.title, {max: 120});
  title.control.id = 'studio-brief-title';
  title.control.required = true;
  title.control.disabled = !idle;
  const fields = Object.entries(briefFields).map(([key, label]) => {
    const value = field(key === 'duration' ? '目标时长（秒）' : label, draft.brief?.[key],
      {number: key === 'duration', max: key === 'duration' ? 120 : key === 'constraints' ? 2000 : 240, rows: key === 'constraints' ? 2 : 0});
    value.control.disabled = !idle;
    if (key === 'constraints') value.group.classList.add('studio-brief-wide');
    return [key, value];
  });
  const actions = node('div', '', 'studio-actions studio-brief-wide');
  const save = node('button', '保存简报', 'studio-button studio-primary');
  save.type = 'submit';
  const close = () => {
    flow.showBrief = false;
    flow.briefDraft = null;
    flow.briefError = '';
  };
  const cancel = button('取消编辑简报', () => {
    close();
    renderAll();
    document.getElementById('studio-edit-brief')?.focus();
  });
  save.disabled = cancel.disabled = !idle;
  actions.append(save, cancel);
  form.append(title.group, ...fields.map(([, value]) => value.group), actions);
  if (flow.briefError) {
    const error = node('p', flow.briefError, 'studio-status studio-brief-wide');
    error.setAttribute('role', 'alert');
    form.append(error);
  }
  const read = () => ({title: title.control.value, brief: Object.fromEntries(fields.map(([key, value]) =>
    [key, key === 'duration' ? Number(value.control.value) : value.control.value]))});
  form.addEventListener('input', () => { flow.briefDraft = read(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!idle) return;
    const data = flow.briefDraft = read();
    flow.briefError = '';
    await act(flow, '正在保存简报…', renderAll, async () => {
      if (flow.example) saveFlow(flow, {...project, ...data, revision: project.revision + 1});
      else saveFlow(flow, await creation.details(project.id, {...data, expected_revision: project.revision}));
      close();
      flow.briefSaved = true;
    }, true);
    if (state.creationFlow !== flow) return;
    if (flow.error) {
      flow.briefError = flow.error;
      flow.error = '';
      renderAll();
    } else document.getElementById('studio-edit-brief')?.focus();
  });
  brief.append(form);
  return brief;
}

function editConflict(flow, record, draft, renderAll) {
  const block = node('section', '', 'studio-segment studio-edit-form');
  block.append(node('p', '云端已有更新。下方表单保留了你的修改，可先查看云端内容。'));
  const current = latest(flow, record.kind);
  if (current) {
    const saved = node('details');
    saved.append(node('summary', '查看云端' + kinds[record.kind] + ' v' + current.result.version));
    if (record.kind === 'script') {
      for (const segment of current.result.segments) {
        saved.append(node('p', [segment.label, segment.voiceover, segment.subtitle, segment.visual].filter(Boolean).join(' · ')));
      }
    } else if (record.kind === 'text') {
      for (const [key, label] of Object.entries(copyFields)) saved.append(node('p', label + ' · ' + current.result[key]));
    } else {
      const shot = current.result.shots.find(item => item.id === draft.payload?.shot_prompts?.shot_id);
      if (shot) saved.append(node('p', '关键帧 · ' + (shot.image_prompt || shot.prompt)),
        node('p', '视频 · ' + (shot.video_prompt || shot.prompt)));
    }
    block.append(saved);
  }
  if (draft.payload && (record.kind !== 'storyboard' || (current && current.source_script_id === record.source_script_id &&
      current.result.shots.some(shot => shot.id === draft.payload.shot_prompts?.shot_id)))) {
    block.append(button('用我的修改另存草稿', () => void revise(flow, record, draft.payload, renderAll, true)));
  }
  return block;
}

export function renderCreationFlow(stream, renderAll) {
  disposePreview();
  disposePreview = () => {};
  clearTimeout(pollTimer);
  const flow = state.creationFlow;
  const composerTarget = document.getElementById('chatCreationTarget');
  composerTarget.hidden = !flow;
  composerTarget.replaceChildren();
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
  const currentScript = latest(flow, 'script');
  const stageUrl = stage => projectUrl(project.id) + '&stage=' + stage;
  const openArtifact = item => {
    flow.selected = item.id;
    flow.edit = false;
    flow.promptEdit = null;
    if (item === latest(flow, item.kind)) setTarget(flow, item.kind, item);
    renderAll();
    document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
  };
  const choose = kind => {
    const draft = latest(flow, kind);
    if (draft && !draft.result.question) openArtifact(draft);
    else {
      setTarget(flow, kind, draft);
      void generate(flow, kind, '', renderAll);
    }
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
  const intro = node('header', '', 'studio-intro');
  const introTop = node('div', '', 'studio-intro-top');
  introTop.append(node('h1', project?.title || '今天想拍什么？', 'font-serif'));
  const actions = node('div', '', 'studio-actions');
  actions.append(link('历史记录', '/history'));
  for (const [kind, label] of Object.entries({script: '当前剧本', storyboard: '逐镜提示词', text: '当前文字稿'})) {
    const artifact = latest(flow, kind);
    if (artifact && !artifact.result.question) actions.append(button(label, () => openArtifact(artifact)));
  }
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
  introTop.append(actions);
  intro.append(introTop);
  if (!project?.idea && !project?.records?.length) {
    intro.append(node('p', '告诉导演拍摄对象、主题或目标，先写一版剧本。'));
  }
  stream.append(intro);
  if (project) {
    stream.append(showBrief(flow, renderAll, editable, idle));
    if (!flow.example && canGenerate && !flow.products) {
      flow.products = [];
      void creation.products(project.workspace_id).then(products => {
        flow.products = products.filter(item => item.status === 'active');
        flow.productIds = flow.productIds.filter(id => flow.products.some(item => item.id === id));
        if (state.creationFlow === flow) renderAll();
      }).catch(() => { /* Product context is optional. */ });
    }
    if (flow.products?.length) {
      const items = node('details', '', 'studio-brief studio-products');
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
        const failure = node('div', '', 'director-reply studio-question');
        failure.append(node('p', message, 'studio-status'));
        if (item === history.at(-1) && idle && canGenerate) {
          const retry = node('div', '', 'studio-actions');
          retry.append(button('重试生成' + kinds[item.kind], () => {
            const payload = {kind: item.kind, instruction: item.instruction, expected_revision: project.revision,
              request_key: crypto.randomUUID(), product_ids: item.product_ids || []};
            for (const key of ['field', 'base_artifact_id', 'source_script_id', 'shot_id']) {
              if (item[key]) payload[key] = item[key];
            }
            void generate(flow, item.kind, item.instruction, renderAll, payload);
          }));
          failure.append(retry);
        }
        stream.append(failure);
        continue;
      }
      if (item.result.question) {
        const question = node('div', '', 'director-reply studio-question');
        const prompt = markdown(item.result.question);
        question.append(prompt);
        if (item === currentScript && canGenerate && item.result.options?.length) {
          prompt.id = 'studio-question-' + item.id;
          const options = node('div', '', 'studio-actions studio-question-options');
          options.setAttribute('role', 'group');
          options.setAttribute('aria-labelledby', prompt.id);
          for (const option of item.result.options) {
            const control = button(option, () => {
              setTarget(flow, 'script', item);
              void generate(flow, 'script', option, renderAll);
            });
            control.disabled = !idle;
            options.append(control);
          }
          question.append(options);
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
          if (flow.selected !== item.id) openArtifact(item);
          else {
            flow.selected = flow.promptEdit = null;
            flow.edit = false;
            renderAll();
          }
        }});
      stream.append(card);
      if (flow.selected !== item.id) continue;
      const current = item === latest(flow, item.kind);
      const editing = flow.edit || Boolean(flow.promptEdit);
      const draftId = draftKey(item, flow.promptEdit);
      const savedDraft = flow.revisionDrafts.get(draftId);
      const draftChanged = payload => {
        const existing = flow.revisionDrafts.get(draftId) || {revision: project.revision};
        flow.revisionDrafts.set(draftId, {...existing, payload});
      };
      const settings = {edit: flow.edit, editable: editable && idle && item.status === 'ready' ? () => {
        if (!flow.revisionDrafts.has(item.id)) flow.revisionDrafts.set(item.id, {revision: project.revision});
        flow.edit = true;
        renderAll();
      } : null, cancel: () => {
        flow.revisionDrafts.delete(draftId);
        flow.edit = false;
        flow.promptEdit = null;
        renderAll();
      }, draft: savedDraft?.payload, draftChanged,
      save: payload => void revise(flow, item, payload, renderAll), confirm: confirmItem, canConfirm: allowed, copy};
      const detail = node('div', '', 'director-reply studio-inline-detail');
      detail.id = 'inline-creation-detail';
      const sourceScript = project.records.find(saved => saved.id === item.source_script_id);
      if (sourceScript?.result?.version) detail.append(node('p', '来自剧本 v' + sourceScript.result.version, 'studio-subtle'));
      if (!current && !editing) detail.append(node('p', '正在查看历史版本。', 'studio-subtle'));
      if (editing && savedDraft && savedDraft.revision !== project.revision) {
        detail.append(editConflict(flow, item, savedDraft, renderAll));
      }
      if (item.kind === 'script') {
        const board = history.filter(entry => entry.kind === 'storyboard' && entry.source_script_id === item.id && entry.status === 'ready')
          .sort((a, b) => (b.result.version || 0) - (a.result.version || 0))[0];
        const storyboard = board ? {label: '查看逐镜提示词', open: () => openArtifact(board)} :
          approved && idle && canGenerate ? {label: '生成分镜和提示词', open: () => choose('storyboard')} : null;
        detail.append(scriptPanel(item, {...settings, storyboard}));
      }
      else if (item.kind === 'text') detail.append(textPanel(item, {...settings, showStoryboard: () => choose('storyboard'),
        rewrite: idle && canGenerate && current ? key => {
          setTarget(flow, 'text', item, {field: key});
          renderAll();
          document.getElementById('chatInput').focus();
        } : null}));
      else detail.append(storyboardPanel(item, {...settings, changes, sample: flow.example, editShot: flow.promptEdit,
        viewedShot: flow.viewedShots.get(item.id), viewShot: id => { flow.viewedShots.set(item.id, id); },
        editPrompts: editable && idle && current ? id => {
          const shotDraft = draftKey(item, id);
          if (!flow.revisionDrafts.has(shotDraft)) {
            flow.revisionDrafts.set(shotDraft, {revision: project.revision});
          }
          flow.promptEdit = id;
          renderAll();
          document.getElementById('inline-creation-detail')?.scrollIntoView({block: 'nearest'});
        } : null,
        askDirector: canGenerate && idle && current ? id => {
          setTarget(flow, 'storyboard', item, {shotId: id});
          renderAll();
          document.getElementById('chatInput').focus();
        } : null,
        production: approved && project.storyboard && !flow.example ? stageUrl('production') : null,
        onDispose: dispose => { disposePreview = dispose; }}));
      stream.append(detail);
    }
    if (project.confirmed_script_id) {
      const next = node('section', '', 'director-reply studio-question');
      next.append(node('h2', '剧本已确认，接下来想做什么？', 'font-serif text-lg'));
      const choices = node('div', '', 'studio-actions');
      for (const [label, kind] of [['先看分镜', 'storyboard'], ['直接文字创作', 'text']]) {
        const control = button(label, () => choose(kind), kind === 'storyboard');
        control.disabled = !latest(flow, kind) && (!idle || !canGenerate);
        choices.append(control);
      }
      if (idle && canGenerate) choices.append(button('继续修改剧本', () => {
        setTarget(flow, 'script', latest(flow, 'script'));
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
  const target = project?.records?.find(item => item.id === flow.targetId);
  const targetVersion = target?.result?.version;
  const targetShot = target?.result?.shots?.findIndex(shot => shot.id === flow.shotId);
  const targetLabel = targetShot >= 0 ? '第 ' + (targetShot + 1) + ' 镜' : copyFields[flow.field] || kinds[flow.kind];
  composerTarget.append(node('span', target ? '当前修改：' + targetLabel + (targetVersion ? ' · v' + targetVersion : '') : '当前任务：' + kinds[flow.kind]));
  if (idle && target && target !== latest(flow, flow.kind)) {
    composerTarget.append(button('打开最新版本', () => choose(flow.kind)));
    input.disabled = true;
  }
  input.placeholder = target === currentScript && target?.result.question ? '也可以在这里输入你的答案…' :
    flow.shotId || flow.field ? '说说想怎么改「' + targetLabel + '」' :
    project?.records?.length ? '说说想怎么改' + kinds[flow.kind] + '…' : '今天想拍什么？';
  document.getElementById('btnSendChat').disabled = input.disabled;
  const sent = flow.sent || (generation?.uncertain ? generation.payload.instruction : '');
  if (sent && !active) stream.append(node('p', sent, 'studio-user-note'));
  if (flow.busy || checking || active) {
    const waiting = checking || flow.statusUnavailable ? '还在确认这次生成的状态，请稍等…' : '导演正在生成' + kinds[active?.kind] + '…';
    stream.append(thinkingIndicator(flow.busy || waiting));
  } else if (generation?.uncertain) {
    const status = node('div', '', 'director-reply studio-question');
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
