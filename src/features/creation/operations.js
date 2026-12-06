import { state } from '../../app/state.js';
import { session } from '../../app/session.js';
import { loginUrl, updateRoute, workbenchUrl } from '../../app/router.js';
import { auth } from '../../services/auth-api.js';
import { creation } from '../../services/project-api.js';
import { homepageIdeaKey, scrollChatToEnd } from '../../shared/conversation.js';
import { appendExample, generateExample, sampleScript } from './example.js';
import { canRebaseSegment, checkReceipt, latest, openCreationFlow, revisionKey, saveFlow, saveRevisionDraft, setGeneration, setTarget } from './artifacts.js';
import { scriptEdits } from './reading.js';
import { kinds } from './views.js';

export const writers = new Set(['workspace_owner', 'workspace_admin', 'creator', 'editor']);
export const creators = new Set(['workspace_owner', 'workspace_admin', 'creator']);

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
  if (!keepPosition) scrollChatToEnd();
  try {
    return await work();
  } catch (error) {
    flow.error = error.message;
    if (state.creationFlow === flow && error.status === 409 && flow.project && !flow.example) {
      const fresh = await creation.get(flow.project.id).catch(() => null);
      if (fresh) saveFlow(flow, fresh);
    }
  } finally {
    flow.busy = flow.sent = '';
    if (state.creationFlow === flow) {
      renderAll();
      if (!keepPosition && !flow.project?.director_chat) scrollChatToEnd();
    }
  }
}

async function getWorkspace() {
  const available = session.workspaces.find(item => creators.has(item.role));
  if (available) return available.id;
  const workspaces = await auth.workspaces();
  const workspace = workspaces.find(item => creators.has(item.role));
  if (!workspace) throw new Error('当前工作空间没有创作权限。');
  return workspace.id;
}

export function resolveGeneration(flow, record, renderAll) {
  if (state.creationFlow !== flow || !record || record.status === 'generating') return;
  const payload = flow.generation?.payload;
  const modifiedShot = record.result?.shot_id || payload?.shot_id || flow.shotId;
  const openReading = () => {
    if (!flow.project?.director_chat) return;
    if (!flow.reading) {
      flow.conversationScroll = document.getElementById('chatScroll').scrollTop;
      flow.readingOrigin = record.result.artifact_id || record.id;
      flow.startReading = true;
    }
    flow.reading = true;
    flow.readingTalk = false;
  };
  setGeneration(flow, null);
  if (record.status === 'ready') {
    flow.error = '';
    if (record.kind === 'conversation') {
      flow.success = '';
      if (record.result.artifact_id) {
        flow.selected = record.result.artifact_id;
        openReading();
      }
      if (record.result.script_suggestion && flow.selected === record.result.script_suggestion.artifact_id) {
        flow.scriptOpen = record.result.script_suggestion.index;
        flow.readingTalk = false;
      }
      if (record.segment_index != null && flow.selected === record.base_artifact_id) {
        flow.scriptOpen = record.segment_index;
        flow.readingTalk = false;
      }
      renderAll();
      return;
    }
    flow.success = record.result.question ? '' : (flow.example ? '示例进度已保存' : '已保存在云端');
    if (record.kind !== 'script' || record.result.open_artifact || (record.mode === 'director' && !flow.project?.director_chat)) {
      flow.selected = record.result.question ? null : record.id;
      if (record.result.open_artifact) openReading();
    }
    setTarget(flow, record.kind, record, {shotId: modifiedShot});
    if (flow.shotId) flow.viewedShots.set(record.id, flow.shotId);
    if (!flow.project?.director_chat || !document.getElementById('chatInput').value ||
        document.getElementById('chatInput').value.trim() === payload?.instruction) updateInput('');
  } else if (record.status === 'stale') flow.error = '生成期间项目有更新，可以打开这次的草稿对比。';
  renderAll();
}

export async function generate(flow, kind, instruction, renderAll, original, options = {}) {
  if (state.creationFlow !== flow || flow.busy || flow.generation?.checkUntil || flow.project?.records?.some(item => item.status === 'generating')) return;
  flow.kind = kind;
  flow.sent = instruction;
  return act(flow, options.director || original?.mode === 'director' ? '导演正在想…' : '导演正在生成' + kinds[kind] + '…', renderAll, async () => {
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
        if (state.creationFlow !== flow) return;
        sessionStorage.setItem(homepageIdeaKey, instruction);
        location.assign(loginUrl(workbenchUrl({cloud: true})));
        return;
      }
      if (state.creationFlow !== flow) return;
      if (flow.start?.workspace !== workspace || flow.start?.idea !== instruction) {
        flow.start = {workspace, idea: instruction, key: crypto.randomUUID()};
      }
      const project = await creation.start(workspace, {idea: instruction, request_key: flow.start.key,
        ...(/^(?:hello|hi|你好|您好|哈喽)[,，!！。\s]*(?:你好[啊呀]?)?[!！。\s]*$/i.test(instruction) ? {title: '未命名短片'} : {})});
      if (!saveFlow(flow, project)) return;
      updateRoute(workbenchUrl({project: project.id}), {replace: true, notify: false});
      if (!project.director_chat) flow.sent = instruction = '';
      updateInput('');
      renderAll();
    }
    const director = Boolean(flow.project.director_chat && options.director);
    const shotId = options.shotId ?? flow.shotId;
    const targetId = options.shotId ? null : flow.targetId;
    const segmentIndex = options.shotId || kind !== 'script' ? null : flow.segmentIndex;
    const fingerprint = JSON.stringify([kind, instruction, flow.field, flow.productIds, targetId, shotId, segmentIndex, director, options.channel]);
    const key = original?.request_key || (flow.generation?.fingerprint === fingerprint ? flow.generation.key : crypto.randomUUID());
    const id = flow.project.id;
    const payload = original || {kind, instruction, expected_revision: flow.project.revision, request_key: key, product_ids: flow.productIds};
    if (!original && flow.project.director_chat) payload.defer = true;
    if (!original && director) Object.assign(payload, {mode: 'director', channel: options.channel ?? 'text'});
    if (!original && !options.shotId && flow.field) payload.field = flow.field;
    if (!original && targetId) payload.base_artifact_id = targetId;
    if (!original && shotId) payload.shot_id = shotId;
    if (!original && segmentIndex != null && director) payload.segment_index = segmentIndex;
    if (!original && kind !== 'script' && flow.project.confirmed_script_id) payload.source_script_id = flow.project.confirmed_script_id;
    setGeneration(flow, {fingerprint, key, payload});
    flow.statusUnavailable = false;
    let fresh;
    try {
      fresh = await creation.generate(id, payload);
    } catch (error) {
      if (!(error.status === 0 || error.status >= 500 || (error.status >= 200 && error.status < 300))) {
        setGeneration(flow, null);
        throw error;
      }
      checkReceipt(flow.generation);
      return;
    }
    if (!saveFlow(flow, fresh)) return;
    const record = fresh.records.find(item => item.id === key);
    if (record) resolveGeneration(flow, record, renderAll);
    else checkReceipt(flow.generation);
    return record;
  });
}

export async function sendCreationMessage(text, renderAll, options = {}) {
  if (!state.creationFlow) openCreationFlow();
  const flow = state.creationFlow;
  const record = await generate(flow, options.shotId ? 'storyboard' : flow.kind, text, renderAll, undefined,
    {director: true, ...options});
  if (flow.project?.director_chat && state.creationFlow === flow && (record || flow.generation?.uncertain) &&
      !options.shotId && options.channel !== 'voice' && document.getElementById('chatInput').value.trim() === text) updateInput('');
  return record;
}

export function confirm(flow, record, renderAll) {
  return act(flow, '正在保存确认…', renderAll, async () => {
    const project = flow.project;
    if (flow.example) {
      const change = record.kind === 'script' ? {confirmed_script_id: record.id} :
        {confirmed_storyboard_id: record.id, storyboard: {shots: record.result.shots}};
      saveFlow(flow, {...project, ...change, revision: project.revision + 1});
    } else {
      if (!saveFlow(flow, await creation.confirm(project.id, record.id, {expected_revision: project.revision}))) return;
    }
    flow.success = '已保存';
    setTarget(flow, record.kind, latest(flow, record.kind));
  });
}

export function revise(flow, record, payload, renderAll, allowRebase = false) {
  const draftId = revisionKey(record, payload);
  const base = flow.revisionDrafts.get(draftId) || {revision: flow.project.revision, payload};
  const expectedRevision = allowRebase ? flow.project.revision : base.revision;
  let target = record;
  if (allowRebase && payload.shot_prompts) target = latest(flow, 'storyboard') || record;
  if (allowRebase && payload.segment_index != null) {
    target = latest(flow, 'script');
    const index = payload.segment_index;
    if (!canRebaseSegment(record, target, index)) return;
    payload = scriptEdits(target, index, payload.segments[index]);
  }
  const key = base.key && base.submission === JSON.stringify([target.id, expectedRevision, payload])
    ? base.key : crypto.randomUUID();
  saveRevisionDraft(flow, draftId, {...base, payload, key, submission: JSON.stringify([target.id, expectedRevision, payload])});
  return act(flow, '正在保存修改…', renderAll, async () => {
    const project = flow.project;
    if (flow.example) {
      const result = payload.shot_prompts ? {...target.result, message: '已保存这一镜的提示词草稿。',
        shots: target.result.shots.map(shot => shot.id === payload.shot_prompts.shot_id ?
          {...shot, image_prompt: payload.shot_prompts.image_prompt, video_prompt: payload.shot_prompts.video_prompt} : shot)} :
        payload.text || {...sampleScript(record), question: '', options: [], segments: payload.segments};
      saveFlow(flow, appendExample(project, record.kind, result));
    } else {
      if (!saveFlow(flow, await creation.revise(project.id, target.id, {...payload, request_key: key, expected_revision: expectedRevision}))) return;
    }
    saveRevisionDraft(flow, draftId, null);
    const saved = latest(flow, record.kind);
    flow.selected = saved?.id;
    setTarget(flow, record.kind, saved, {shotId: payload.shot_prompts?.shot_id});
    if (flow.shotId) flow.viewedShots.set(saved.id, flow.shotId);
    if (payload.segment_index != null && saved) {
      const index = payload.segment_index;
      flow.lastScriptChange = {index, before: target.result.segments[index], saved: saved.id};
      flow.scriptOpen = index;
      flow.scriptEdit = null;
      flow.readingTalk = false;
    }
    flow.edit = false;
    flow.promptEdit = null;
    flow.success = payload.segment_index != null ? '' : '已保存';
  }, true);
}


export function copyExampleProject(flow, renderAll) {
  const project = flow.project;
  return act(flow, '正在复制示例…', renderAll, async () => {
    let workspace;
    try {
      workspace = await getWorkspace();
    } catch (error) {
      if (error.status !== 401) throw error;
      if (state.creationFlow === flow) location.assign(loginUrl('/example'));
      return;
    }
    if (state.creationFlow !== flow) return;
    flow.exampleCopyKey ??= crypto.randomUUID();
    const result = await creation.start(workspace, {idea: project.idea, request_key: flow.exampleCopyKey,
      sample_script: sampleScript(project.records.find(item => item.id === 'example-script'))});
    if (state.creationFlow === flow) location.assign(workbenchUrl({project: result.id}));
  });
}

export function saveBrief(flow, data, renderAll) {
  return act(flow, '正在保存简报…', renderAll, async () => {
    const project = flow.project;
    const updated = flow.example ? {...project, ...data, revision: project.revision + 1} :
      await creation.details(project.id, {...data, expected_revision: project.revision});
    if (!saveFlow(flow, updated)) return;
    flow.showBrief = false;
    flow.briefDraft = null;
    flow.briefError = '';
    flow.briefSaved = true;
  }, true);
}
