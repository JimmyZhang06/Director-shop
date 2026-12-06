import { productionState } from '../features/production/state.js';
import { editorState } from '../features/storyboard/state.js';
import { PRESETS } from '../data/presets.js';

export const state = {
  cloudProject: null,
  creationFlow: null,
  skyIndex: 0,
  stage: 'chat', // chat | editor | production
  activeBubble: null,
  libraryFilter: 'all',
  presetKey: 'cafe',
  shopName: '拾光咖啡小店',
  projectTitle: PRESETS.cafe.projectTitle,
  brief: { ...PRESETS.cafe.brief },
  contextItems: [
    { id: 'ctx-shop', type: 'STORE PROFILE', title: '拾光咖啡小店 · 品牌调性', detail: '清晨自然光、温暖治愈、不生硬推销', enabled: true },
    { id: 'ctx-recipe', type: 'DIRECTOR RECIPE · v1.2', title: 'Morning Light Film 导演配方', detail: '开场光影 Hook → 主角特写 → 细节氛围 → 温柔邀请', enabled: true },
    { id: 'ctx-rights', type: 'ASSET RIGHTS', title: '本店实拍与授权视觉资产', detail: '已确认本店合法使用权，可直接进入生成', enabled: true }
  ],
  messages: [],
  voice: { open: false, status: 'listening', muted: false, pendingChanges: [] }
};

export function loadPreset(key) {
  state.cloudProject = null;
  state.creationFlow = null;
  const p = PRESETS[key] || PRESETS.cafe;
  state.presetKey = p.key;
  state.shopName = p.shopName;
  state.projectTitle = p.projectTitle;
  state.brief = { ...p.brief };
  state.contextItems[0].title = `${p.shopName} · 品牌调性`;
  state.contextItems[0].detail = p.brief.tone;
  editorState.shots = JSON.parse(JSON.stringify(p.shots));
  editorState.activeShotId = editorState.shots[0].id;
  editorState.storyboardVersion = 'v1.1';
  editorState.versions = [{ version: 'v1.1', label: 'v1.1 · 初版分镜', shots: JSON.parse(JSON.stringify(editorState.shots)) }];
  editorState.copilotMessages = [{role: 'director', text: '告诉我想怎么改当前镜头，比如调整口播、时长或运镜。'}];
  state.messages = [
    { id: 'u0', role: 'user', text: p.userPrompt },
    { id: 'd0', role: 'director', text: p.directorReply, showCards: true }
  ];
  productionState.status = 'idle';
  productionState.qcPassed = false;
  productionState.currentTime = 0;
  productionState.budgetUsed = 0;
}
