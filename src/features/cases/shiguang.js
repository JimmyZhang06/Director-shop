import data from './shiguang.json';
import { button, link, markdown, node } from '../creation/views.js';
import './shiguang.css';

const media = '/cases/shiguang/';
const captions = {0:'带走？', 2:'今天，在这儿喝。', 8:'那就坐一会儿。', 9:'拾光咖啡小店 · 今日推荐：手冲咖啡'};
const directions = ['俯拍杯盖滑过柜台','固定机位拍亚麻帘随风移动','中近景拍陶杯落桌','斜侧近景拍豆粒落入称量杯','特写拍干粉落进滤纸','低机位拍鹅颈壶嘴靠近，不出水','俯斜微距拍注水闷蒸','平行柜台侧拍递杯','客人视角端杯朝窗边走','侧后方定机位，坐下后留住画面'];
const focusShots = [2,5,6];
const motions = {
  1:'薄亚麻帘被微风吹得轻轻鼓起再回落。镜头固定，不做推拉；无人、无杯，橡木椅保持在窗边。',
  4:'手倾斜金属称量杯，细咖啡粉持续落进滤纸，自然堆高。只拍干粉，不出现整豆或水流。',
  5:'深色鹅颈壶嘴从右侧移入，缓慢靠近干粉，在滤杯上方留出空气间隙并停住。镜内不注水。',
};
const brief = {subject:'拾光咖啡小店 · 今日手冲',goal:'让路过的顾客愿意进店坐下，点一杯手冲',platform:'竖屏短视频 · 9:16',tone:'暖窗光、暖橡木，写实克制',duration:18,constraints:'杯型和人物连续；不用静态插镜替代动作，字幕与配乐留到后期。'};
const record = (id, kind, instruction, result, source_script_id = null) => ({id,kind,instruction,result,status:'ready',source_script_id});
const shots = data.shots.map((s,i) => ({
  id:'shiguang-'+(i+1),role:s.title,duration:(Math.round(s.end*100)-Math.round(s.start*100))/100,
  shotSize:[0,4,5,6].includes(i)?'特写':'中近景',cameraMotion:directions[i],lighting:'浅金侧窗光',
  prompt:directions[i],script:captions[i]||'无口播',image:media+'shot-'+String(i+1).padStart(2,'0')+'.jpg',
  image_prompt:data.look+'\n\n'+s.imagePrompt,
  video:media+'shot-'+String(i+1).padStart(2,'0')+'.mp4',
  video_prompt:(motions[i] || directions[i]+'，保持动作连贯。')+' 9:16，暖橡木与浅金侧窗光。画面不加字幕、标识或音乐。',
}));
const first = '好的，你现在想想如何去做一条爆款的小店产品推荐视频，加上配乐这些，不同的分镜呀什么的，字幕这些呢就你手动加上去就好，你先给一版方案给我';
const revise = '我觉得这个分镜设计不够有吸引力，有点单调和重复了。你可以参照Tiktok的爆款视频是如何设计的，以及说字幕这些都需要好好设计，具备文艺艺术感一些';
const pickup = '把静态插镜换成视频吧。空椅、落粉、壶嘴分开处理，其他镜头和配乐保留。';
const script = 'shiguang-script';
const board = 'shiguang-board';
export const shiguangProject = {
  id:'shiguang-archive', title:'《今天，在这儿喝》', role:'viewer', idea:first, brief, revision:4,
  confirmed_script_id:script, confirmed_storyboard_id:board, storyboard:{shots},
  records:[
    record('shiguang-brief','script',first,{version:1, question:'如果只让观众记住一件事，我建议先定「为什么不带走，想坐下来喝」。用杯盖抛出问题，窗边空椅给出答案，手冲细节再把产品带出来。'}),
    record(script,'script',revise,{version:2, message:'开头用「带走？」打断预期；中段把称豆、落粉、注水剪紧；最后放慢，留给客人坐下的动作。字幕后期加粗，不让生成模型画字。',segments:[
      {label:'开场',duration:3.63,voiceover:'无口播',subtitle:'带走？ / 今天，在这儿喝。',visual:'外带杯盖、空椅、陶杯落桌'},
      {label:'手冲',duration:5.37,voiceover:'无口播',subtitle:'',visual:'称豆、落粉、壶嘴、注水闷蒸'},
      {label:'留下',duration:9,voiceover:'无口播',subtitle:'那就坐一会儿。',visual:'递杯、走向窗边、坐下与店名收尾'},
    ]}),
    record(board,'storyboard','可以，你先使用imagegen技能生成分镜参考图',{version:3,message:'把一条短片拆成 **10 镜**，杯型、人物和侧窗光保持一致，每一镜都有自己的构图和动作。',shots},script),
    record('shiguang-shots','archive','分镜确认。先看每一镜的效果，再决定要不要换某一镜。',{message:'确认分镜后，在「逐镜提示词」里按镜头核对关键帧、视频指令和对应片段。要改哪一镜，就改这一镜，不必重做整条。',generation:true}),
    record('shiguang-inserts','archive',pickup,{message:'三处插镜分别有独立的视频和提示词：第 2 镜让帘子动起来，第 5 镜拍清粉末落下，第 6 镜只让壶嘴靠近，把出水留到下一镜。',shotNumbers:focusShots}),
    record('shiguang-final','archive','这三镜可以了，放回原来的时间轴，字幕加粗。',{message:'用三条动态插镜替换原来的静态镜头，沿用其余镜头和配乐。成片与单镜素材分开保存。',final:true}),
  ],
};

function makeVideo(key,poster) {
  const video=node('video');
  video.controls=true;
  video.playsInline=true;
  video.preload='none';
  video.src=media+key+'.mp4';
  video.poster=media+poster+'.jpg';
  return video;
}
const download=(label,file)=>{const el=link(label,media+file);el.download=file;return el;};

function pauseOtherVideos(video) {
  video.closest('#chatStream')?.querySelectorAll('video').forEach(other => {
    if (other !== video) other.pause();
  });
}

export function archiveShotMedia(shot, index, copy) {
  const key = 'shot-' + String(index + 1).padStart(2, '0');
  const group = node('div', '', 'studio-archive');
  const video = makeVideo(key, key);
  video.setAttribute('aria-label', `播放第 ${index + 1} 镜：${shot.role}`);
  video.addEventListener('play', () => pauseOtherVideos(video));
  const controls = node('div', '', 'studio-actions');
  controls.append(download('下载此镜 MP4', key + '.mp4'));
  group.append(video, controls);
  for (const [label, value] of [['视频提示词', shot.video_prompt], ['关键帧提示词', shot.image_prompt]]) {
    const prompt = node('details');
    prompt.append(node('summary', '展开' + label), node('pre', value, 'studio-prompt-text'),
      button('复制' + label, () => copy(value)));
    group.append(prompt);
  }
  return group;
}

export function archiveCard(item,copy) {
  const card=node('section','','director-reply studio-artifact studio-archive');
  card.id=item.id;
  card.append(node('h3',item.result.final?'看成片 · 全动态版':item.result.generation?'视频生成 · 逐镜预览':'插镜更新 · 3 个镜头','font-serif text-xl'),markdown(item.result.message));
  if (item.result.final) {
    const video=makeVideo('final','poster');
    video.setAttribute('aria-label', '播放 18 秒成片');
    video.addEventListener('play', () => pauseOtherVideos(video));
    const foot=node('div','','studio-actions');
    foot.append(download('下载成片 MP4','final.mp4'),download('字幕轨 .ass','subtitles.ass'));
    card.append(video,foot);
  }
  if (item.result.generation) {
    const controls=node('div','','studio-actions');
    controls.append(button('查看 10 镜视频与提示词',()=>document.querySelector('[data-archive-board]')?.click(),true));
    card.append(controls);
  }
  for (const n of item.result.shotNumbers || []) {
    const shot=shots[n-1];
    const group=node('details','','studio-segment studio-archive-source');
    group.append(node('summary','第 '+String(n).padStart(2,'0')+' 镜 · '+shot.role+' · '+shot.duration+' 秒'));
    group.append(archiveShotMedia(shot, n - 1, copy));
    group.addEventListener('toggle', () => { if (!group.open) group.querySelector('video')?.pause(); });
    card.append(group);
  }
  return card;
}
