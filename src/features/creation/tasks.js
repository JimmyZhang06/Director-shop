import { state } from '../../app/state.js';
import { creation } from '../../services/project-api.js';
import { saveFlow } from './artifacts.js';
import { creators, resolveGeneration } from './operations.js';

const CHECK_INTERVAL = 3000;
const DIRECTOR_INTERVAL = 650;
let scheduled;
let request;

export function stopCreationTasks() {
  clearTimeout(scheduled?.timer);
  scheduled = null;
  request?.abort();
  request = null;
}

async function refreshGeneration(flow, id, render) {
  scheduled = null;
  const controller = request = new AbortController();
  const fresh = await creation.get(flow.project.id, {signal: controller.signal}).catch(() => null);
  if (request === controller) request = null;
  if (controller.signal.aborted || state.creationFlow !== flow) return;
  flow.statusUnavailable = !fresh;
  if (fresh && JSON.stringify(fresh) !== JSON.stringify(flow.project)) saveFlow(flow, fresh);
  const record = fresh?.records.find(item => item.id === id);
  const generation = flow.generation;
  if (record) {
    if (generation?.key === id) {
      generation.uncertain = false;
      generation.checkUntil = 0;
    }
    if (record.status !== 'generating') {
      resolveGeneration(flow, record, render);
      return;
    }
  } else if (generation?.checkUntil && Date.now() >= generation.checkUntil) {
    generation.checkUntil = 0;
  }
  if (generation) generation.nextCheckAt = Date.now() + (generation.payload.mode === 'director' ? DIRECTOR_INTERVAL : CHECK_INTERVAL);
  render();
}

export function syncCreationTasks(render) {
  const flow = state.creationFlow;
  const project = flow?.project;
  if (!project || flow.example || flow.archive) return;
  if (!flow.products && creators.has(project.role)) {
    flow.products = [];
    void creation.products(project.workspace_id).then(products => {
      if (state.creationFlow !== flow) return;
      flow.products = products.filter(item => item.status === 'active');
      flow.productIds = flow.productIds.filter(id => flow.products.some(item => item.id === id));
      if (!state.activeBubble && state.stage === 'chat') render();
    }).catch(() => { /* Product context is optional. */ });
  }
  const generation = flow.generation;
  const id = generation?.checkUntil ? generation.key : project.records?.find(item => item.status === 'generating')?.id;
  if (!id || flow.busy || request || (scheduled?.flow === flow && scheduled.id === id)) return;
  clearTimeout(scheduled?.timer);
  const interval = generation?.payload.mode === 'director' ? DIRECTOR_INTERVAL : CHECK_INTERVAL;
  const delay = Math.max(0, (generation?.nextCheckAt ?? Date.now() + interval) - Date.now());
  scheduled = {flow, id, timer: setTimeout(() => void refreshGeneration(flow, id, render), delay)};
}
