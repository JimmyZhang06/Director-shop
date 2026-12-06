import { productionState } from './state.js';
import { editorState } from '../storyboard/state.js';
import { state } from '../../app/state.js';
import { showToast } from '../../shared/dom.js';
import { getTotalDuration } from '../storyboard/model.js';

export function exportPackage() {
  const payload = {
    shop_name: state.shopName,
    project_title: state.projectTitle,
    brief: state.creationFlow?.project?.brief ?? state.brief,
    storyboard_version: editorState.storyboardVersion,
    review_status: productionState.status,
    total_duration_seconds: getTotalDuration(),
    shots: editorState.shots.map(s => ({
      code: s.code, role: s.role, duration: s.duration,
      shot_size: s.shotSize, camera_motion: s.cameraMotion,
      transition: s.transition, lighting: s.lighting, script: s.script, prompt: s.prompt,
      image_prompt: s.image_prompt, video_prompt: s.video_prompt,
    }))
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DIRECTOR_${editorState.storyboardVersion}_Package.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('已导出 JSON 脚本包');
}
