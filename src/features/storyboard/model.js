import { editorState } from './state.js';

export function getTotalDuration() { return editorState.shots.reduce((sum, s) => sum + Number(s.duration || 0), 0); }
export function getEstimatedCost() { return editorState.shots.length * 6; }
export function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}
export function getShotRanges() {
  let acc = 0;
  return editorState.shots.map((s, idx) => {
    const start = acc;
    const end = acc + Number(s.duration || 3);
    acc = end;
    return { ...s, index: idx, start, end };
  });
}

export function pushVersion(label) {
  const v = `v1.${editorState.versions.length + 1}`;
  editorState.storyboardVersion = v;
  editorState.versions.push({ version: v, label: `${v} · ${label}`, shots: JSON.parse(JSON.stringify(editorState.shots)) });
}

export function renumberShots() { editorState.shots.forEach((s, i) => { s.code = `第 ${i + 1} 镜`; }); }
