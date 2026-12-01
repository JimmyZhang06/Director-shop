import { PRESETS } from '../data/presets.js';

export const state = {
  skyIndex: 0,
  stage: 'chat', // chat | editor | production
  activeBubble: null, // null | memory | reference | library | performance | profile
  libraryFilter: 'all',
  presetKey: 'cafe',
  shopName: '拾光咖啡小店',
  shopTone: '清晨自然光、温暖治愈、像朋友聊天一样真诚',
  shopAvoid: '不要浮夸推销口吻，保持真实克制与商品细节一致。',
  projectTitle: PRESETS.cafe.projectTitle,
  brief: { ...PRESETS.cafe.brief },
  briefConfirmed: false,
  budgetUsed: 0,
  storyboardVersion: 'v1.1',
  versions: [],
  shots: [],
  activeShotId: 's1',
  contextItems: [
    { id: 'ctx-shop', type: 'STORE PROFILE', title: '拾光咖啡小店 · 品牌调性', detail: '清晨自然光、温暖治愈、不生硬推销', enabled: true },
    { id: 'ctx-recipe', type: 'DIRECTOR RECIPE · v1.2', title: 'Morning Light Film 导演配方', detail: '开场光影 Hook → 主角特写 → 细节氛围 → 温柔邀请', enabled: true },
    { id: 'ctx-rights', type: 'ASSET RIGHTS', title: '本店实拍与授权视觉资产', detail: '已确认本店合法使用权，可直接进入生成', enabled: true }
  ],
  messages: [],
  copilotMessages: [
    { role: 'director', text: '左侧可以手动改字、调时长或切换候选帧；不想动手的话，直接在这里告诉我你想怎么改就行。' }
  ],
  production: {
    status: 'idle', // idle | running | awaiting_review | approved
    qcPassed: false,
    playing: false,
    currentTime: 0,
    audioOn: false,
    timer: null,
    prodTimer: null
  },
  voice: { open: false, status: 'listening', muted: false, pendingChanges: [], animFrame: null }
};

export function loadPreset(key) {
  const p = PRESETS[key] || PRESETS.cafe;
  state.presetKey = p.key;
  state.shopName = p.shopName;
  state.projectTitle = p.projectTitle;
  state.brief = { ...p.brief };
  state.briefConfirmed = false;
  state.contextItems[0].title = `${p.shopName} · 品牌调性`;
  state.contextItems[0].detail = p.brief.tone;
  state.shots = JSON.parse(JSON.stringify(p.shots));
  state.activeShotId = state.shots[0].id;
  state.storyboardVersion = 'v1.1';
  state.versions = [{ version: 'v1.1', label: 'v1.1 · 初版分镜', shots: JSON.parse(JSON.stringify(state.shots)) }];
  state.messages = [
    { id: 'u0', role: 'user', text: p.userPrompt },
    { id: 'd0', role: 'director', text: p.directorReply, showCards: true }
  ];
  state.production.status = 'idle';
  state.production.qcPassed = false;
}
