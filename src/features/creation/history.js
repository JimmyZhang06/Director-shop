export function progressLabel(progress, words = false) {
  if (!progress) return '';
  const {script_confirmed, shots, duration, production_started, completed_shots, storyboard_needs_confirmation} = progress;
  const pieces = [];
  if (script_confirmed) pieces.push('剧本已确认');
  if (storyboard_needs_confirmation) pieces.push(shots ? '当前剧本的分镜待确认' : '等待分镜');
  else if (shots) pieces.push(`分镜已确认 · ${shots} 镜 · ${duration} 秒`);
  if (words) pieces.push('已有文字稿');
  if (shots && !storyboard_needs_confirmation) pieces.push(production_started ? `已生成 ${completed_shots}/${shots} 镜` : '尚未制作');
  return pieces.join(' · ') || '聊想法';
}

export function historyItems(flow) {
  const project = flow.project;
  const legacy = (project.legacy_turns ?? []).map(turn => ({...turn, id: `legacy-${turn.revision}`,
    kind: 'conversation', status: 'ready', result: {message: turn.reply}}));
  const seen = new Set();
  const items = [...(flow.olderRecords ?? []), ...project.records.filter(item => !item.pinned), ...legacy]
    .filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0) ||
      (a.created_at || '').localeCompare(b.created_at || ''));
  const byId = new Map(items.map(item => [item.id, item]));
  const order = new Map(items.map((item, index) => [item.id, index]));
  const grouped = new Map();
  for (const item of items) {
    let root = item;
    while (root.retry_of && byId.has(root.retry_of) && root.retry_of !== root.id) {
      const previous = byId.get(root.retry_of);
      if (order.get(previous.id) >= order.get(root.id)) break;
      root = previous;
    }
    if (root === item) grouped.set(root.id, {item, instruction: root.instruction, attempts: []});
    else if (grouped.has(root.id)) {
      const group = grouped.get(root.id);
      group.attempts.push(group.item);
      group.item = item;
    }
  }
  return [...grouped.values()];
}

export function copilotMessages(flow) {
  const project = flow.project;
  const messages = [];
  if (project.idea && !project.records.some(record => record.instruction === project.idea)) {
    messages.push({role: 'user', text: project.idea});
  }
  for (const {item, instruction} of historyItems(flow)) {
    if (instruction) messages.push({role: 'user', text: instruction});
    if (item.status === 'generating') messages.push({role: 'director', text: '导演正在处理…'});
    if (item.status === 'failed' || item.status === 'expired') messages.push({role: 'director', text: '这次没有完成，可在项目对话里重试。'});
    if (item.result) messages.push({role: 'director', text: item.result.question || item.result.message,
      artifact: item.result.artifact_id || (item.kind === 'storyboard' && item.id)});
  }
  return messages.filter(message => message.text || message.artifact);
}
