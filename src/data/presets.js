import { ASSETS } from './assets.js';

export const SKY_MODES = [
  { key: 'dawn', label: '清晨', grad: 'linear-gradient(180deg, #B8D8F5, #F6CEA8)' },
  { key: 'morning', label: '晴晨', grad: 'linear-gradient(180deg, #8EC0F7, #CFE4FA)' },
  { key: 'afternoon', label: '午后', grad: 'linear-gradient(180deg, #B6B9D8, #F3A580)' },
  { key: 'evening', label: '暮色', grad: 'linear-gradient(180deg, #8A85CE, #B4C8EB)' },
  { key: 'auto', label: '自动循环', grad: 'linear-gradient(145deg, #b8d8f5 0%, #f5c8a4 48%, #968bc8 100%)' }
];

export const PRESETS = {
  cafe: {
    key: 'cafe',
    shopName: '拾光咖啡小店',
    projectTitle: '清晨第一杯手冲 · 15秒小店短片',
    brief: { goal: '到店种草 / 日常氛围', platform: '抖音 / 小红书 · 9:16', tone: '清晨自然暖光 · 温柔治愈', avoid: '不生硬促销、保持真实松弛' },
    userPrompt: '想为我的咖啡小店拍一条 15 秒短视频，突出清晨刚开门、阳光照在手冲咖啡上的温柔氛围。',
    directorReply: '很有画面感的想法。我已经结合你的小店记忆整理了创意简报与 4 镜分镜脚本——确认无误可直接生成视频，或点任意镜头进入编辑器细调。',
    shots: [
      { id: 's1', code: '第 1 镜', role: '开场吸引', duration: 4, shotSize: '近景特写', cameraMotion: '慢慢推进', kbClass: 'kb-push', transition: '软切', lighting: '清晨窗边斜射暖光', script: '推开门，让清晨第一缕阳光和咖啡香一起落下来。', prompt: 'Morning sunlight streaming through cafe window onto ceramic pour-over coffee cup, rising steam, warm oak table.', image: ASSETS.cafe, altImage: ASSETS.florist, status: 'planned', progress: 0 },
      { id: 's2', code: '第 2 镜', role: '细节特写', duration: 3, shotSize: '微距特写', cameraMotion: '温柔定格', kbClass: 'kb-static', transition: '软切', lighting: '通透自然逆光', script: '慢下来等一滴醇香落下，今天的好心情刚刚开始。', prompt: 'Macro translucent droplet suspended in soft morning side light, shallow depth of field, calm editorial texture.', image: ASSETS.droplet, altImage: ASSETS.cafe, status: 'planned', progress: 0 },
      { id: 's3', code: '第 3 镜', role: '角落一瞥', duration: 4, shotSize: '中景静物', cameraMotion: '柔和横移', kbClass: 'kb-pan', transition: '叠化', lighting: '纱帘漫射柔光', script: '窗台换了今天新采的洋桔梗，留了一个靠窗的位置给你。', prompt: 'White lisianthus in ceramic vase beside linen curtain, sunlit plaster wall shadows.', image: ASSETS.florist, altImage: ASSETS.limestone, status: 'planned', progress: 0 },
      { id: 's4', code: '第 4 镜', role: '到店邀请', duration: 4, shotSize: '中景收尾', cameraMotion: '轻轻拉远', kbClass: 'kb-pull', transition: '自然淡出', lighting: '温润水光反射', script: '路过街角时，进来喝一杯热咖啡吧。', prompt: 'Calm architectural still life on sunlit limestone with gentle water ripples.', image: ASSETS.limestone, altImage: ASSETS.cafe, status: 'planned', progress: 0 }
    ]
  },
  florist: {
    key: 'florist',
    shopName: '街角花房',
    projectTitle: '今日清晨洋桔梗 · 15秒上新短片',
    brief: { goal: '花材上新 / 老客提醒', platform: '小红书 / 视频号 · 9:16', tone: '蓝暖交织晨光 · 清淡诗意', avoid: '不过度滤镜、还原花瓣自然质感' },
    userPrompt: '我们花店今天到了很温柔的白色洋桔梗，想拍一条安静高级的 15 秒短视频发给老顾客。',
    directorReply: '白洋桔梗配清晨天光会非常动人。我为你整理好了简报和 4 镜轻声口播，确认满意就能直接生成视频。',
    shots: [
      { id: 's1', code: '第 1 镜', role: '花束初见', duration: 4, shotSize: '中景主视觉', cameraMotion: '慢慢推进', kbClass: 'kb-push', transition: '软切', lighting: '纱帘边蓝暖晨光', script: '清晨六点半修剪好的白洋桔梗，刚好接住第一缕阳光。', prompt: 'White lisianthus and eucalyptus in stoneware vase next to linen curtain, sky blue and warm peach morning light.', image: ASSETS.florist, altImage: ASSETS.limestone, status: 'planned', progress: 0 },
      { id: 's2', code: '第 2 镜', role: '露珠微距', duration: 3, shotSize: '微距特写', cameraMotion: '温柔定格', kbClass: 'kb-static', transition: '软切', lighting: '清透侧逆光', script: '花瓣上还带着清晨的水汽，清淡又克制。', prompt: 'Macro clear morning dew droplet in soft warm side light, serene editorial film grain.', image: ASSETS.droplet, altImage: ASSETS.florist, status: 'planned', progress: 0 },
      { id: 's3', code: '第 3 镜', role: '店面日常', duration: 4, shotSize: '近景氛围', cameraMotion: '柔和横移', kbClass: 'kb-pan', transition: '叠化', lighting: '木桌自然晨光', script: '泡一壶热茶，把刚醒来的花束摆在最显眼的窗边。', prompt: 'Morning sunbeams over warm oak table with steaming ceramic cup in cozy boutique shop.', image: ASSETS.cafe, altImage: ASSETS.florist, status: 'planned', progress: 0 },
      { id: 's4', code: '第 4 镜', role: '温柔收尾', duration: 4, shotSize: '静物全景', cameraMotion: '轻轻拉远', kbClass: 'kb-pull', transition: '自然淡出', lighting: '柔和石面反光', script: '今天也适合带一束花回家，小店随时等你。', prompt: 'Minimalist ceramic vessel and sunlit water ripples on pale limestone.', image: ASSETS.limestone, altImage: ASSETS.florist, status: 'planned', progress: 0 }
    ]
  },
  boutique: {
    key: 'boutique',
    shopName: '素屿生活方式店',
    projectTitle: '植萃香氛好物 · 15秒质感短片',
    brief: { goal: '新品种草 / 品牌质感', platform: 'TikTok / 小红书 · 9:16', tone: '克制柔和奢华 · 微距光影', avoid: '不夸大功效、不变形瓶身包装' },
    userPrompt: '想为店里新上架的植萃好物拍一条 15 秒极简高级的短片，不要太像硬广。',
    directorReply: '明白，我们用“日常仪式感”代替推销话术。这是为你准备好的简报与 4 镜脚本，可随时在编辑器或语音里继续微调。',
    shots: [
      { id: 's1', code: '第 1 镜', role: '触感开场', duration: 3, shotSize: '微距特写', cameraMotion: '温柔定格', kbClass: 'kb-static', transition: '软切', lighting: '清晨侧逆柔光', script: '每一滴，都是清晨植物的轻盈呼吸。', prompt: 'Macro botanical serum droplet from glass pipette over travertine stone, warm side light.', image: ASSETS.droplet, altImage: ASSETS.limestone, status: 'planned', progress: 0 },
      { id: 's2', code: '第 2 镜', role: '器物特写', duration: 4, shotSize: '近景主视觉', cameraMotion: '慢慢推进', kbClass: 'kb-push', transition: '软切', lighting: '橄榄叶斑驳晨光', script: '温润的磨砂琥珀瓶身，静静立在晨光里。', prompt: 'Frosted amber glass serum bottle on travertine stone with dappled olive leaf sunlight shadows.', image: ASSETS.bottle, altImage: ASSETS.droplet, status: 'planned', progress: 0 },
      { id: 's3', code: '第 3 镜', role: '真实体验', duration: 4, shotSize: '近景特写', cameraMotion: '柔和横移', kbClass: 'kb-pan', transition: '叠化', lighting: '窗边散射暖光', script: '轻触即融的水感质地，只留通透与安宁。', prompt: 'Luminous hydrated cheek gently applying clear serum drop in warm natural window side light.', image: ASSETS.skin, altImage: ASSETS.bottle, status: 'planned', progress: 0 },
      { id: 's4', code: '第 4 镜', role: '平静收尾', duration: 4, shotSize: '中景静物', cameraMotion: '轻轻拉远', kbClass: 'kb-pull', transition: '自然淡出', lighting: '石灰岩水波柔光', script: '回到最松弛的日常状态，来小店亲自试试吧。', prompt: 'Frosted amber bottle beside ceramic dish and sunlit water ripples on pale limestone.', image: ASSETS.limestone, altImage: ASSETS.bottle, status: 'planned', progress: 0 }
    ]
  }
};
