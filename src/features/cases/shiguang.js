import data from './shiguang.json';
import { button, link, markdown, node } from '../creation/views.js';
import { goToStage } from '../../app/router.js';
import './shiguang.css';

const media = '/cases/shiguang/';
const captions = {0:'带走？', 2:'今天，在这儿喝。', 8:'那就坐一会儿。', 9:'拾光咖啡小店 · 今日推荐：手冲咖啡'};
const directions = ['俯拍杯盖滑过柜台','固定机位拍亚麻帘随风移动','中近景拍陶杯落桌','斜侧近景拍豆粒落入称量杯','特写拍干粉落进滤纸','低机位拍鹅颈壶嘴靠近，不出水','俯斜微距拍注水闷蒸','平行柜台侧拍递杯','客人视角端杯朝窗边走','侧后方定机位，坐下后留住画面'];
const motions = {
  1:'薄亚麻帘被微风吹得轻轻鼓起再回落。镜头固定，不做推拉；无人、无杯，橡木椅保持在窗边。',
  4:'手倾斜金属称量杯，细咖啡粉持续落进滤纸，自然堆高。只拍干粉，不出现整豆或水流。',
  5:'深色鹅颈壶嘴从右侧移入，缓慢靠近干粉，在滤杯上方留出空气间隙并停住。镜内不注水。',
};
const brief = {subject:'拾光咖啡小店 · 今日手冲',goal:'让路过的顾客愿意进店坐下，点一杯手冲',platform:'竖屏短视频 · 9:16',tone:'暖窗光、暖橡木，写实克制',duration:18,constraints:'杯型和人物连续；不用静态插镜替代动作，字幕与配乐留到后期。'};
const record = (id, kind, instruction, result, source_script_id = null) => ({id,kind,instruction,result,status:'ready',source_script_id});
const shots = data.shots.map((s, i) => {
  const number = String(i + 1).padStart(2, '0');
  return {
    id: `shiguang-${i + 1}`, code: `第 ${i + 1} 镜`, role: s.title,
    duration: (Math.round(s.end * 100) - Math.round(s.start * 100)) / 100,
    shotSize: [0, 4, 5, 6].includes(i) ? '特写' : '中近景', cameraMotion: directions[i], lighting: '浅金侧窗光',
    prompt: directions[i], script: '', subtitle: captions[i] ?? '', status: 'selected',
    image: `${media}reference-${number}.png`, poster: `${media}shot-${number}.jpg`,
    image_prompt: `${data.look}\n\n${s.imagePrompt}`, video: `${media}shot-${number}.mp4`,
    video_prompt: (motions[i] || directions[i] + '，保持动作连贯。') + ' 9:16，暖橡木与浅金侧窗光。画面不加字幕、标识或音乐。',
  };
});
const first = '好的，你现在想想如何去做一条爆款的小店产品推荐视频，加上配乐这些，不同的分镜呀什么的，字幕这些呢就你手动加上去就好，你先给一版方案给我';
const revise = '我觉得这个分镜设计不够有吸引力，有点单调和重复了。你可以参照Tiktok的爆款视频是如何设计的，以及说字幕这些都需要好好设计，具备文艺艺术感一些';
const pickup = '把静态插镜换成视频吧。空椅、落粉、壶嘴分开处理，其他镜头和配乐保留。';
const script = 'shiguang-script';
const board = 'shiguang-board';
export const shiguangProject = {
  id:'shiguang-archive', title:'《今天，在这儿喝》', role:'viewer', idea:first, brief, revision:4,
  confirmed_script_id:script, confirmed_storyboard_id:board, storyboard:{shots, number:3},
  film: {video: `${media}final.mp4`, poster: `${media}poster.jpg`, subtitles: `${media}subtitles.ass`},
  records:[
    record('shiguang-brief','script',first,{version:1, question:'如果只让观众记住一件事，我建议先定「为什么不带走，想坐下来喝」。用杯盖抛出问题，窗边空椅给出答案，手冲细节再把产品带出来。'}),
    record(script,'script',revise,{version:2, message:'开头用「带走？」打断预期；中段把称豆、落粉、注水剪紧；最后放慢，留给客人坐下的动作。字幕后期加粗，不让生成模型画字。',segments:[
      {label:'开场',duration:3.63,voiceover:'无口播',subtitle:'带走？ / 今天，在这儿喝。',visual:'外带杯盖、空椅、陶杯落桌'},
      {label:'手冲',duration:5.37,voiceover:'无口播',subtitle:'',visual:'称豆、落粉、壶嘴、注水闷蒸'},
      {label:'留下',duration:9,voiceover:'无口播',subtitle:'那就坐一会儿。',visual:'递杯、走向窗边、坐下与店名收尾'},
    ]}),
    record(board,'storyboard','可以，你先使用imagegen技能生成分镜参考图',{version:3,message:'已生成 10 张分镜参考图。杯型、人物和侧窗光保持一致，每一镜都有自己的构图和动作。',shots},script),
    record('shiguang-shots','archive','分镜确认。先看每一镜的效果，再决定要不要换某一镜。',{title:'分镜已确认',message:'10 镜分镜和对应提示词已保存，可以逐镜回看。'}),
    record('shiguang-inserts','archive',pickup,{title:'第 2、5、6 镜补拍完成',message:'第 2 镜让帘子动起来，第 5 镜拍清粉末落下，第 6 镜只让壶嘴靠近，把出水留到下一镜。独立片段和提示词已保存。'}),
    record('shiguang-final','archive','这三镜可以了，放回原来的时间轴，字幕加粗。',{title:'成片已完成 · 18 秒',message:'三条动态插镜已放回时间轴，沿用其余镜头和配乐。成片与单镜素材分开保存。',final:true}),
  ],
};

export function archiveCard(item) {
  const {result} = item;
  const references = item.kind === 'storyboard';
  const card = node('section', '', 'director-reply studio-artifact');
  card.append(node('h3', references ? '生成分镜参考图' : result.title, 'font-serif text-xl'), markdown(result.message));
  if (references) {
    const gallery = node('ol', '', 'studio-archive-frames');
    for (const shot of result.shots) {
      const frame = node('li');
      const reference = link(`${shot.code} · ${shot.role}`, shot.image);
      reference.target = '_blank';
      reference.rel = 'noopener';
      const image = node('img');
      image.src = shot.image;
      image.loading = 'lazy';
      image.alt = '';
      reference.prepend(image);
      frame.append(reference);
      gallery.append(frame);
    }
    card.append(gallery);
  }
  const actions = node('div', '', 'studio-actions');
  actions.append(result.final ? button('看成片', () => goToStage('production')) :
    button('查看已保存的分镜', () => goToStage('editor')));
  card.append(actions);
  return card;
}
