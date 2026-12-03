import { initCloudVoice } from './cloud-voice.js';
import { state } from '../../app/state.js';
import { escapeHtml, showToast } from '../../shared/dom.js';
import { applyDirectorInstruction } from '../storyboard/director.js';
import { renderEditor } from '../storyboard/editor.js';
import { renderIcons } from '../../shared/icons.js';

let replyTimer;

function openVoice() {
  clearTimeout(replyTimer);
  state.voice.open = true;
  state.voice.status = 'listening';
  state.voice.muted = false;
  state.voice.pendingChanges = [];
  document.getElementById('voiceOverlay').classList.remove('hidden');
  document.getElementById('voiceActiveStage').classList.remove('hidden');
  document.getElementById('voiceControlsBar').classList.remove('hidden');
  document.getElementById('voiceSummaryStage').classList.add('hidden');
  updateVoiceText('“我在听。直接说说你今天想为小店拍什么，或者哪一镜想怎么改。”');
  renderIcons();
}
function closeVoice() {
  clearTimeout(replyTimer);
  state.voice.open = false;
  document.getElementById('voiceOverlay').classList.add('hidden');
}
function updateVoiceText(txt) {
  const labels = { listening: '聆听中...', thinking: '导演思考中...', speaking: '导演回复中...', interrupted: '已打断，请继续说', muted: '已静音', ended: '纪要已整理' };
  const overlay = document.getElementById('voiceOverlay');
  overlay.dataset.voiceStatus = state.voice.status;
  overlay.toggleAttribute('data-voice-muted', state.voice.muted);
  document.getElementById('voiceStateBadge').textContent = labels[state.voice.status] || '聆听中';
  const mute = document.getElementById('btnVoiceMute');
  mute.setAttribute('aria-pressed', String(state.voice.muted));
  mute.title = state.voice.muted ? '取消静音' : '静音';
  if (txt) document.getElementById('voiceLiveText').textContent = txt;
}
export function initVoice(renderAll) {
  const openCloudVoice = initCloudVoice(renderAll);
  const usesCloudVoice = () => state.creationFlow ? !state.creationFlow.example : Boolean(state.cloudProject || location.pathname === '/');
  const showVoice = () => usesCloudVoice() ? openCloudVoice() : openVoice();
  document.getElementById('btnOpenVoice').addEventListener('click', showVoice);
  document.getElementById('btnCopilotVoice').addEventListener('click', showVoice);
  document.getElementById('btnCloseVoiceX').addEventListener('click', closeVoice);
  document.querySelectorAll('.voice-sim-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const spoken = btn.dataset.voiceSim;
      state.voice.status = 'thinking';
      updateVoiceText(`你刚才说：“${spoken}”`);
      clearTimeout(replyTimer);
      replyTimer = setTimeout(() => {
        if (!state.voice.open || state.voice.status !== 'thinking') return;
        state.voice.status = 'speaking';
        state.voice.pendingChanges.push(spoken);
        updateVoiceText('好的，记下来了。聊完之后我会整理给你确认，再同步到分镜里。');
      }, 800);
    });
  });
  document.getElementById('btnVoiceMute').addEventListener('click', () => {
    clearTimeout(replyTimer);
    state.voice.muted = !state.voice.muted;
    state.voice.status = state.voice.muted ? 'muted' : 'listening';
    updateVoiceText(state.voice.muted ? '已静音。' : '继续听你说...');
  });
  document.getElementById('btnVoiceInterrupt').addEventListener('click', () => {
    clearTimeout(replyTimer);
    state.voice.status = 'interrupted';
    updateVoiceText('好，我停下来听你说。');
  });
  document.getElementById('btnVoiceEnd').addEventListener('click', () => {
    clearTimeout(replyTimer);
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
  return () => {
    if (!usesCloudVoice()) return false;
    openCloudVoice(true);
    return true;
  };
}
