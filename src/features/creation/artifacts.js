import { state } from '../../app/state.js';
import { copyFields, kinds } from './views.js';
import { loadExample, saveExample } from './example.js';

const RECEIPT_CHECK_WINDOW = 18000;

export function openCreationFlow({ project = null, example = false, archive = false, showBrief = false } = {}) {
  const flow = state.creationFlow = {
    project: example ? loadExample() : project, example, archive, showBrief, kind: 'script',
    selected: null, edit: false, busy: '', error: '', success: '', sent: '', field: null, productIds: [],
    revisionDrafts: new Map(), viewedShots: new Map(), targetId: null, shotId: null, promptEdit: null,
    segmentIndex: null, scriptOpen: null, scriptEdit: null,
  };
  const records = flow.project?.records || [];
  let remembered;
  if (project && !example && !archive) {
    try { remembered = JSON.parse(sessionStorage.getItem('director-target-' + project.id)); } catch { /* The latest artifact is available. */ }
    try {
      flow.revisionDrafts = new Map(JSON.parse(sessionStorage.getItem('director-artifact-drafts-' + project.id)) ?? []);
      const pending = JSON.parse(sessionStorage.getItem('director-generation-' + project.id));
      if (pending?.key && pending.payload?.request_key === pending.key && !records.some(record => record.id === pending.key && record.status !== 'generating')) {
        flow.generation = pending;
        if (!records.some(record => record.id === pending.key)) checkReceipt(pending);
      } else setGeneration(flow, null);
    } catch { /* Server records remain available without browser storage. */ }
  }
  const restored = remembered && records.find(item => item.id === remembered.id && item === latest(flow, item.kind));
  const current = restored || records.findLast(item => item === latest(flow, item.kind));
  if (current) {
    setTarget(flow, current.kind, current, restored ? remembered : {});
    if (restored) flow.selected = restored.id;
    if (flow.shotId) flow.viewedShots.set(current.id, flow.shotId);
    if (restored && flow.segmentIndex !== null && project?.director_chat) {
      flow.reading = true;
      flow.scriptOpen = flow.segmentIndex;
    }
  }
  const draft = [...flow.revisionDrafts].find(([key, entry]) => entry.payload && records.some(record => key === record.id || key.startsWith(record.id + '/')));
  if (draft) {
    const [id, shotId] = draft[0].split('/');
    flow.selected = id;
    const segment = draft[1].payload.segment_index;
    flow.edit = !shotId && segment == null;
    flow.promptEdit = segment == null ? shotId ?? null : null;
    if (segment != null) {
      flow.reading = true;
      flow.scriptEdit = flow.scriptOpen = segment;
    }
  }
  return flow;
}

export function setTarget(flow, kind, record, {field = null, shotId = null, segmentIndex = null} = {}) {
  flow.kind = kind;
  flow.targetId = record?.id ?? null;
  flow.field = kind === 'text' && Object.hasOwn(copyFields, field) ? field : null;
  flow.shotId = kind === 'storyboard' && record?.result?.shots?.some(shot => shot.id === shotId) ? shotId : null;
  flow.segmentIndex = kind === 'script' && segmentIndex != null && record?.result?.segments?.[segmentIndex] ? segmentIndex : null;
  if (state.creationFlow === flow && flow.project && !flow.example && !flow.archive) {
    try {
      sessionStorage.setItem('director-target-' + flow.project.id, JSON.stringify({
        id: flow.targetId, field: flow.field, shotId: flow.shotId, segmentIndex: flow.segmentIndex,
      }));
    } catch { /* Editing remains available without storage. */ }
  }
}

export function saveFlow(flow, project) {
  if (state.creationFlow !== flow) return false;
  flow.project = project;
  const cloud = state.cloudProject;
  if (cloud?.id === project.id && cloud.revision < project.revision && project.storyboard?.number === cloud.versions.at(-1)?.number) {
    cloud.revision = project.revision;
  }
  if (flow.example) saveExample(project);
  return true;
}

export function latest(flow, kind) {
  if (!Object.hasOwn(kinds, kind)) return undefined;
  return flow.project?.records?.filter(item => item.status === 'ready' && item.kind === kind &&
    (kind === 'script' || item.source_script_id === flow.project.confirmed_script_id))
    .reduce((newest, item) => (item.result.version ?? 0) >= (newest?.result.version ?? 0) ? item : newest, undefined);
}

export function draftKey(record, shotId) {
  return shotId ? record.id + '/' + shotId : record.id;
}

export function revisionKey(record, {shot_prompts, segment_index} = {}) {
  return draftKey(record, segment_index == null ? shot_prompts?.shot_id : `segment:${segment_index}`);
}

export function canRebaseSegment(record, current, index) {
  const before = record.result.segments[index];
  const after = current?.result.segments?.[index];
  return Boolean(before && after && current.result.segments.length === record.result.segments.length &&
    Object.keys(before).every(key => before[key] === after[key]));
}

export function saveRevisionDraft(flow, key, draft) {
  if (draft) flow.revisionDrafts.set(key, draft);
  else flow.revisionDrafts.delete(key);
  if (state.creationFlow !== flow || !flow.project || flow.example) return;
  try {
    sessionStorage.setItem('director-artifact-drafts-' + flow.project.id, JSON.stringify([...flow.revisionDrafts]));
  } catch { /* The workbench still holds the draft. */ }
}

export function setGeneration(flow, generation) {
  flow.generation = generation;
  if (state.creationFlow !== flow || !flow.project || flow.example) return;
  const key = 'director-generation-' + flow.project.id;
  try {
    if (generation) sessionStorage.setItem(key, JSON.stringify(generation));
    else sessionStorage.removeItem(key);
  } catch { /* The server still holds accepted generation requests. */ }
}

export function checkReceipt(generation) {
  generation.uncertain = true;
  generation.checkUntil = Date.now() + RECEIPT_CHECK_WINDOW;
  generation.nextCheckAt = Date.now();
}
