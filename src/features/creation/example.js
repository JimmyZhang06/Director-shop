import { PRESETS } from '../../data/presets.js';
import { ASSETS } from '../../data/assets.js';

const exampleKey = 'director-creation-example';
const preset = PRESETS.cafe;
const assetKeys = new Map(Object.entries(ASSETS).map(([id, url]) => [url, id]));
const sampleShots = preset.shots.map(({id, role, duration, shotSize, cameraMotion, transition, lighting, script, prompt, image, altImage}) => ({
  id, role, duration, shotSize, cameraMotion, transition, lighting, script, prompt, image_prompt: prompt,
  video_prompt: cameraMotion + '，让主体保持清晰，延续' + lighting + '的光线。', image: assetKeys.get(image), altImage: assetKeys.get(altImage),
}));

function initialExample() {
  const brief = {subject: preset.shopName, goal: preset.brief.goal, platform: preset.brief.platform, tone: preset.brief.tone, duration: 15};
  const script = {
    message: '我把清晨开店的想法整理成了一份口播剧本。', brief, question: '', options: [],
    segments: sampleShots.map((shot, index) => ({label: index === 0 ? '开场' : index === sampleShots.length - 1 ? '结尾' : shot.role,
      duration: shot.duration, voiceover: shot.script, subtitle: index === 0 ? '清晨第一杯手冲' : '',
      visual: [shot.role, shot.shotSize, shot.lighting].join('，')})),
  };
  return {
    id: 'example', title: '清晨第一杯手冲', role: 'workspace_owner', revision: 1, preset: 'cafe',
    idea: preset.userPrompt, brief, confirmed_script_id: null, confirmed_storyboard_id: null, storyboard: null,
    records: [{id: 'example-script', kind: 'script', status: 'ready', result: {...script, version: 1}}],
  };
}

export function loadExample() {
  try {
    return JSON.parse(sessionStorage.getItem(exampleKey)) || initialExample();
  } catch {
    return initialExample();
  }
}

export function saveExample(project) {
  try { sessionStorage.setItem(exampleKey, JSON.stringify(project)); } catch { /* The current example remains usable. */ }
}

export function sampleScript(record) {
  const {message, brief, question, options, segments} = record.result;
  return {message, brief, question, options, segments};
}

export function appendExample(project, kind, result, instruction = '') {
  const id = crypto.randomUUID();
  const version = project.revision + 1;
  return {...project, revision: version, records: [...project.records, {
    id, kind, instruction, status: 'ready', source_script_id: kind === 'script' ? null : project.confirmed_script_id,
    result: {...result, version},
  }]};
}

export function generateExample(project, kind, instruction = '', field, shotId) {
  const script = project.records.find(item => item.id === project.confirmed_script_id) ||
    project.records.findLast(item => item.kind === 'script');
  const segments = script.result.segments;
  if (kind === 'script') {
    const preview = structuredClone(sampleScript(script));
    preview.message = '示例演示了逐段修改剧本。你可以展开正文继续手动修改。';
    if (instruction) preview.segments[0].voiceover = '早上好。先来一杯刚刚好的手冲咖啡。';
    return appendExample(project, kind, preview, instruction);
  }
  if (kind === 'text') {
    const previous = project.records.findLast(item => item.kind === 'text' && item.source_script_id === project.confirmed_script_id);
    const lines = segments.map(item => item.voiceover).join('\n');
    const copy = {message: '这是可直接使用的示例文案。', voiceover: lines,
      subtitles: segments.map(item => item.subtitle || item.voiceover).join('\n'),
      title: '清晨第一杯，留给手冲咖啡', caption: '在街角小店，把清晨交给一杯慢慢冲好的咖啡。'};
    if (field && previous) {
      const alternatives = {title: '清晨第一杯手冲', caption: '街角小店，等你来喝一杯。', voiceover: lines, subtitles: lines};
      Object.assign(copy, {...previous.result, message: '示例演示了单独改写一个区块。', [field]: alternatives[field]});
    }
    return appendExample(project, kind, copy, instruction);
  }
  const previous = project.records.findLast(item => item.kind === 'storyboard' && item.source_script_id === project.confirmed_script_id);
  const shots = structuredClone(previous?.result.shots ?? sampleShots.map((shot, index) => ({
    ...shot, script: segments[index]?.voiceover ?? shot.script, duration: Math.min(8, segments[index]?.duration ?? shot.duration),
  })));
  const change = instruction.match(/第\s*(\d+)\s*镜.*?([2-8])\s*秒/);
  if (shotId) {
    const shot = shots.find(item => item.id === shotId);
    const seconds = instruction.match(/改成\s*([2-8])\s*秒/);
    if (shot && seconds) shot.duration = Number(seconds[1]);
    else if (shot && instruction) shot.video_prompt = instruction;
  } else if (change && shots[Number(change[1]) - 1]) shots[Number(change[1]) - 1].duration = Number(change[2]);
  return appendExample(project, kind, {message: '示例分镜可以逐镜查看，点应用后保存进度。', shots}, instruction);
}
