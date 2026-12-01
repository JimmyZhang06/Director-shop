import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { applyDirectorInstruction } from '../storyboard/director.js';
import { renderEditor } from '../storyboard/editor.js';
import { renderIcons } from '../../shared/icons.js';

function openVoice() {
  state.voice.open = true;
  state.voice.status = 'listening';
  state.voice.muted = false;
  state.voice.pendingChanges = [];
  document.getElementById('voiceOverlay').classList.remove('hidden');
  document.getElementById('voiceActiveStage').classList.remove('hidden');
  document.getElementById('voiceControlsBar').classList.remove('hidden');
  document.getElementById('voiceSummaryStage').classList.add('hidden');
  updateVoiceText('“我在听。直接说说你今天想为小店拍什么，或者哪一镜想怎么改。”');
  drawVoiceWave();
  renderIcons();
}
function closeVoice() {
  state.voice.open = false;
  cancelAnimationFrame(state.voice.animFrame);
  document.getElementById('voiceOverlay').classList.add('hidden');
}
function updateVoiceText(txt) {
  const labels = { listening: '聆听中...', thinking: '导演思考中...', speaking: '导演回复中...', interrupted: '已打断，请继续说', muted: '已静音', ended: '纪要已整理' };
  document.getElementById('voiceStateBadge').textContent = labels[state.voice.status] || '聆听中';
  if (txt) document.getElementById('voiceLiveText').textContent = txt;
}
function drawVoiceWave() {
  const canvas = document.getElementById('voiceCanvas');
  const ctx = canvas.getContext('2d');
  let phase = 0;
  function loop() {
    if (!state.voice.open) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const w = canvas.width, h = canvas.height, mid = h / 2;
    const r = state.voice.status === 'speaking' ? 62 + Math.sin(phase * 2) * 8 : 48 + Math.sin(phase) * 4;
    const g = ctx.createRadialGradient(w / 2, mid, 6, w / 2, mid, r);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    g.addColorStop(0.55, 'rgba(232, 197, 168, 0.42)');
    g.addColorStop(1, 'rgba(232, 197, 168, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(w / 2, mid, r, 0, Math.PI * 2); ctx.fill();

    const amp = state.voice.status === 'muted' ? 2 : state.voice.status === 'speaking' ? 30 : 15;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.strokeStyle = i === 0 ? 'rgba(30, 34, 39, 0.65)' : 'rgba(196, 132, 92, 0.38)';
      ctx.lineWidth = i === 0 ? 1.6 : 1;
      for (let x = 0; x <= w; x += 4) {
        const norm = x / w;
        const env = Math.sin(norm * Math.PI);
        const y = mid + Math.sin(norm * (7 + i * 2.5) + phase * (1 + i * 0.2)) * amp * env * (1 - i * 0.25);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    phase += state.voice.status === 'speaking' ? 0.075 : 0.036;
    state.voice.animFrame = requestAnimationFrame(loop);
  }
  cancelAnimationFrame(state.voice.animFrame);
  loop();
}

export function initVoice(renderAll) {
  document.getElementById('btnOpenVoice').addEventListener('click', openVoice);
  document.getElementById('btnCopilotVoice').addEventListener('click', openVoice);
  document.getElementById('btnCloseVoiceX').addEventListener('click', closeVoice);
  document.querySelectorAll('.voice-sim-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const spoken = btn.dataset.voiceSim;
      state.voice.status = 'thinking';
      updateVoiceText(`你刚才说：“${spoken}”`);
      setTimeout(() => {
        if (!state.voice.open || state.voice.status !== 'thinking') return;
        state.voice.status = 'speaking';
        state.voice.pendingChanges.push(spoken);
        updateVoiceText('好的，记下来了。聊完之后我会整理给你确认，再同步到分镜里。');
      }, 800);
    });
  });
  document.getElementById('btnVoiceMute').addEventListener('click', () => {
    state.voice.muted = !state.voice.muted;
    state.voice.status = state.voice.muted ? 'muted' : 'listening';
    updateVoiceText(state.voice.muted ? '已静音。' : '继续听你说...');
  });
  document.getElementById('btnVoiceInterrupt').addEventListener('click', () => {
    state.voice.status = 'interrupted';
    updateVoiceText('好，我停下来听你说。');
  });
  document.getElementById('btnVoiceEnd').addEventListener('click', () => {
    state.voice.status = 'ended';
    updateVoiceText();
    document.getElementById('voiceActiveStage').classList.add('hidden');
    document.getElementById('voiceControlsBar').classList.add('hidden');
    document.getElementById('voiceSummaryStage').classList.remove('hidden');
    const list = state.voice.pendingChanges.length ? state.voice.pendingChanges : ['将第 1 镜口播调整得更温柔自然'];
    state.voice.pendingChanges = list;
    document.getElementById('voiceSummaryContent').innerHTML = list.map(t => `<div class="bg-white/70 rounded-xl px-3.5 py-2.5 border border-ink-primary/8 text-ink-primary">• ${escapeHtml(t)}</div>`).join('');
  });
  document.getElementById('btnDiscardVoiceSummary').addEventListener('click', () => { closeVoice(); showToast('已保留聊天记录，未改动分镜'); });
  document.getElementById('btnApplyVoiceSummary').addEventListener('click', () => {
    state.voice.pendingChanges.forEach(c => applyDirectorInstruction(c));
    closeVoice();
    state.stage = 'editor';
    renderAll();
    renderEditor(true);
    showToast(`已同步到分镜 ${state.storyboardVersion}`);
  });
}
