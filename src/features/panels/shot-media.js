import { editorState } from '../storyboard/state.js';
import { showToast } from '../../shared/dom.js';
import { goToStage } from '../../app/router.js';
import { pushVersion } from '../storyboard/model.js';
import { mountMediaLibrary } from './local-media.js';

export function applyRecipe() {
  const durations = [4, 3, 4, 4];
  const movements = ['慢慢推进', '温柔定格', '柔和横移', '轻轻拉远'];
  const previews = ['kb-push', 'kb-static', 'kb-pan', 'kb-pull'];
  editorState.shots.slice(0, durations.length).forEach((shot, index) => {
    shot.duration = durations[index];
    shot.cameraMotion = movements[index];
    shot.kbClass = previews[index];
  });
  pushVersion('Morning Light Film');
  editorState.activeShotId = editorState.shots[0].id;
  goToStage('editor');
  showToast('已应用配方节奏，并保存为新分镜版本');
}

export function mountShotMedia(body, key) {
  const upload = document.createElement('section');
  upload.className = 'space-y-3 rounded-2xl border border-white bg-white/50 p-4';
  body.prepend(upload);
  return mountMediaLibrary(upload, key, image => {
    const shot = editorState.shots.find(item => item.id === editorState.activeShotId);
    if (!shot) return;
    shot.altImage = shot.image;
    shot.image = image;
    pushVersion('导入画面');
    goToStage('editor');
    showToast('已将画面用于当前镜头');
  });
}
