import './cloud-voice.css';
import { brandLogo } from '../../app/appearance.js';
import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';
import { hasSavedStoryboard, sendCloudChat } from '../projects/cloud.js';
import { sendCreationMessage } from '../creation/flow.js';
import { renderIcons } from '../../shared/icons.js';

function spokenReply(record) {
  if (record?.status !== 'ready') return '';
  const result = record.result;
  return result?.question || result?.message || result?.voiceover || '';
}

export function initCloudVoice(renderAll) {
  const dialog = document.createElement('dialog');
  dialog.className = 'voice-overlay cloud-voice text-ink-primary';
  dialog.setAttribute('aria-labelledby', 'cloudVoiceTitle');
  dialog.innerHTML = `
    <header class="cloud-voice-header">
      <div class="flex items-center gap-2.5">
        ${brandLogo}
        <h2 id="cloudVoiceTitle">语音导演</h2>
      </div>
      <button type="button" data-close class="cloud-voice-close floating-pill" aria-label="关闭" autofocus>
        <i data-lucide="x" class="h-5 w-5" aria-hidden="true"></i>
      </button>
    </header>
    <div class="cloud-voice-scroll">
      <div class="cloud-voice-content">
        <div class="cloud-voice-presence">
          <div class="voice-glow" aria-hidden="true"><div class="voice-glow-core"></div></div>
          <p role="status" class="cloud-voice-status"></p>
        </div>
        <section data-turn class="cloud-voice-turn" aria-label="导演回复" hidden>
          <p data-reply></p>
          <button type="button" data-tts class="cloud-voice-quiet floating-pill">
            <i data-lucide="volume-2" class="h-4 w-4" aria-hidden="true"></i>
            生成语音回复
          </button>
          <audio class="w-full" aria-label="导演的语音回复" controls hidden></audio>
        </section>
        <form id="cloudVoiceForm">
          <label class="cloud-voice-label">转写或输入指令
            <textarea name="text" rows="2" required maxlength="2000" placeholder="今天想拍什么？"></textarea>
          </label>
        </form>
      </div>
    </div>
    <footer class="cloud-voice-footer">
      <div class="cloud-voice-actions">
        <button type="button" data-record class="cloud-voice-quiet floating-pill">
          <i data-lucide="mic" class="h-5 w-5" aria-hidden="true"></i>
          <span>开始录音</span>
        </button>
        <button type="submit" form="cloudVoiceForm" class="cloud-voice-primary voice-orb">发送给导演</button>
      </div>
      <a href="/history" data-project-link class="cloud-voice-primary voice-orb" hidden>前往历史记录</a>
    </footer>`;
  document.querySelector('.app-shell').append(dialog);
  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const input = form.elements.text;
  const status = find('[role=status]');
  const recordButton = find('[data-record]');
  const recordLabel = recordButton.querySelector('span');
  const submit = find('[type=submit]');
  const title = find('h2');
  const actions = find('.cloud-voice-actions');
  const projectLink = find('[data-project-link]');
  const turn = find('[data-turn]');
  const tts = find('[data-tts]');
  const reply = find('[data-reply]');
  const audio = find('audio');
  let recorder;
  let timer;
  let session = 0;
  let audioUrl;
  let busy = false;
  let replyText = '';
  let projectId;
  let flow;
  let dictation = false;

  function stopRecording() {
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
  }

  function clearAudio() {
    audio.pause();
    audio.removeAttribute('src');
    audio.hidden = true;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
  }

  function refresh() {
    recordButton.disabled = submit.disabled = tts.disabled = busy;
    const recording = recorder?.state === 'recording';
    submit.disabled ||= recording || !input.value.trim();
    const recordPrimary = !busy && !recording && !input.value.trim();
    recordButton.classList.toggle('voice-orb', recordPrimary);
    recordButton.classList.toggle('floating-pill', !recordPrimary);
    turn.hidden = !replyText;
    recordLabel.textContent = recording ? '停止并转写' : '开始录音';
    dialog.toggleAttribute('data-recording', recording);
  }

  function setStatus(message, phase = 'idle') {
    dialog.dataset.voiceStatus = phase;
    status.textContent = message;
  }

  async function act(action) {
    if (busy) return;
    const token = session;
    busy = true;
    refresh();
    try {
      await action(token);
    } catch (error) {
      if (token === session) setStatus(error.message);
    } finally {
      busy = false;
      refresh();
    }
  }

  recordButton.addEventListener('click', () => {
    if (recorder?.state === 'recording') {
      stopRecording();
      return;
    }
    act(async token => {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('此浏览器暂不支持录音，可直接输入文字。');
      }
      setStatus('正在打开麦克风…');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== session || !dialog.open) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      try {
        const mimeType = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) throw new Error('浏览器录音格式暂不支持，请使用文字输入。');
        recorder = new MediaRecorder(stream, { mimeType });
        const chunks = [];
        recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
        recorder.addEventListener('stop', () => {
          stream.getTracks().forEach(track => track.stop());
          recorder = null;
          if (token !== session || !dialog.open) return;
          act(async () => {
            setStatus('正在转写…', 'thinking');
            const result = await api(`/speech/transcriptions?project_id=${projectId}`, {
              method: 'POST', body: new Blob(chunks, { type: mimeType }), timeout: 90000,
            });
            if (token !== session) return;
            input.value = result.text;
            setStatus(result.mock ? '已填入模拟转写，可编辑后发送。' : '转写完成，可编辑后发送。');
          });
        }, { once: true });
        recorder.start();
        timer = setTimeout(stopRecording, 58000);
        setStatus('正在录音…', 'listening');
      } catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
    });
  });
  input.addEventListener('input', refresh);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || recorder?.state === 'recording') return;
    const currentProject = flow ? state.creationFlow?.project : state.cloudProject;
    if (currentProject?.id !== projectId) {
      setStatus('项目已切换，请重新打开语音。');
      return;
    }
    const text = input.value.trim();
    if (!text) return;
    if (dictation) {
      const chatInput = document.getElementById('chatInput');
      chatInput.value = [chatInput.value.trim(), text].filter(Boolean).join('\n').slice(0, chatInput.maxLength);
      chatInput.dispatchEvent(new Event('input', {bubbles: true}));
      dialog.close();
      chatInput.focus();
      return;
    }
    if (flow ? document.getElementById('chatInput').disabled : !hasSavedStoryboard()) {
      setStatus(flow ? '请等待当前操作完成，或切换到最新版本。' : '请先保存当前云端分镜。');
      return;
    }
    act(async token => {
      setStatus('导演正在回复…', 'thinking');
      clearAudio();
      replyText = reply.textContent = '';
      refresh();
      if (flow) {
        const record = await sendCreationMessage(text, renderAll);
        if (token !== session) return;
        if (flow.error) throw new Error(flow.error);
        if (record && !['ready', 'generating'].includes(record.status)) {
          throw new Error('导演生成未完成，请在项目对话中查看状态。');
        }
        replyText = spokenReply(record);
      } else {
        await sendCloudChat(text);
        renderAll();
        if (token !== session) return;
        replyText = state.messages.at(-1)?.text ?? '';
      }
      if (token !== session) return;
      reply.textContent = replyText;
      input.value = '';
      setStatus(flow && !replyText ? '可在项目对话中查看这次生成的进度和结果。' : '已同步到项目对话。');
    });
  });
  tts.addEventListener('click', () => act(async token => {
    clearAudio();
    setStatus('正在合成语音…', 'thinking');
    const blob = await api('/speech/synthesis', {
      method: 'POST', body: { project_id: projectId, text: replyText.slice(0, 2000) },
      responseType: 'blob', timeout: 90000,
    });
    if (token !== session) return;
    audioUrl = URL.createObjectURL(blob);
    audio.src = audioUrl;
    audio.hidden = false;
    setStatus('语音已生成，可播放或暂停。');
  }));
  audio.addEventListener('playing', () => setStatus('正在播放导演的语音回复。', 'speaking'));
  audio.addEventListener('pause', () => {
    if (!audio.hidden) setStatus('语音已生成，可播放或暂停。');
  });
  find('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    session += 1;
    stopRecording();
    clearAudio();
  });

  return (quickDictation = false) => {
    if (busy || recorder || dialog.open) return;
    flow = state.creationFlow && !state.creationFlow.example ? state.creationFlow : null;
    const project = flow ? flow.project : state.cloudProject;
    projectId = project?.id;
    dictation = quickDictation;
    form.hidden = actions.hidden = !projectId;
    projectLink.hidden = Boolean(projectId);
    title.textContent = dictation ? '语音听写' : '语音导演';
    submit.textContent = dictation ? '填入聊天输入框' : '发送给导演';
    replyText = dictation ? '' : spokenReply(project?.records?.findLast(item => spokenReply(item)));
    reply.textContent = replyText;
    setStatus(projectId ? '点击录音，说说你想拍什么。' : '新建或打开项目，即可开始语音创作。');
    form.reset();
    refresh();
    renderIcons();
    dialog.showModal();
  };
}
