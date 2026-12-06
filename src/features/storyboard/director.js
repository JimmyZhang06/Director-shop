import { editorState } from './state.js';
import { state } from '../../app/state.js';
import { pushVersion } from './model.js';

export function applyDirectorInstruction(instruction) {
  const text = instruction.trim();
  if (!text) return null;

  let targetIdx = editorState.shots.findIndex(s => s.id === editorState.activeShotId);
  if (targetIdx < 0) targetIdx = 0;

  const m = text.match(/第\s*([1-9一二三四五六])\s*镜/);
  const cnMap = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
  if (m) {
    const num = cnMap[m[1]] || parseInt(m[1], 10);
    if (num >= 1 && num <= editorState.shots.length) targetIdx = num - 1;
  }

  const shot = editorState.shots[targetIdx];
  const notes = [];

  const durMatch = text.match(/([2-8])\s*秒/);
  if (durMatch) {
    shot.duration = parseInt(durMatch[1], 10);
    notes.push(`${shot.code} 时长调整为 ${shot.duration} 秒`);
  }

  if (/全片|整体|所有|统一/.test(text)) {
    const gentle = [
      '清晨的光慢慢照进店里，一切都刚刚好。',
      '把用心做好的一件小事，安静地摆在你面前。',
      '不用匆忙，在这里留一点温柔给自己。',
      '今天，也欢迎你推门进来坐坐。'
    ];
    editorState.shots.forEach((s, i) => { if (gentle[i]) s.script = gentle[i]; });
    notes.push('已将全片脚本统一为温暖、真诚的小店口吻');
  } else {
    if (/推进|推镜/.test(text)) { shot.cameraMotion = '慢慢推进'; shot.kbClass = 'kb-push'; notes.push(`${shot.code} 改为「慢慢推进」`); }
    else if (/拉远/.test(text)) { shot.cameraMotion = '轻轻拉远'; shot.kbClass = 'kb-pull'; notes.push(`${shot.code} 改为「轻轻拉远」`); }
    else if (/横移/.test(text)) { shot.cameraMotion = '柔和横移'; shot.kbClass = 'kb-pan'; notes.push(`${shot.code} 改为「柔和横移」`); }

    if (/温柔|温暖|自然|精简|留白|口播|脚本|文案|改/.test(text) || notes.length === 0) {
      if (/精简|留白|短/.test(text)) {
        shot.script = '清晨的第一束光，刚好落在这一刻。';
      } else if (/温柔|温暖|推门/.test(text)) {
        shot.script = '推开门，把城市的喧嚣留在外面，这里刚好有光和温度。';
      } else {
        const cleanTopic = text.replace(/^(我想拍|帮我拍|想拍|拍一条|做一个)/, '').slice(0, 18);
        state.projectTitle = `${cleanTopic} · 15秒短片`;
        shot.script = `清晨的光落在店里，把「${cleanTopic}」最真实的样子留给你。`;
      }
      notes.push(`${shot.code} 口播已更新为：「${shot.script}」`);
    }
  }

  editorState.activeShotId = shot.id;
  pushVersion(`调整 ${shot.code}`);
  return { shot, summary: `已经为你改好了（更新至 ${editorState.storyboardVersion}）：\n• ${notes.join('\n• ')}` };
}
