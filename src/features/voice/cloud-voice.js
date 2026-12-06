import './cloud-voice.css';
import { brandLogo } from '../../app/appearance.js';
import { state } from '../../app/state.js';
import { editorState } from '../storyboard/state.js';
import { api } from '../../services/api-client.js';
import { hasSavedStoryboard, sendCloudChat } from '../projects/cloud.js';
import { sendCreationMessage } from '../creation/operations.js';
import { renderIcons } from '../../shared/icons.js';
import { startLiveCall } from './live-call.js';

function spokenReply(record) {
  if (record?.status !== 'ready') return '';
  const result = record.result;
  return result?.spoken || result?.question || result?.message || result?.voiceover || '';
}

async function waitForReply(flow, key, signal) {
  const deadline = Date.now() + 120000;
  while (!signal.aborted) {
    const record = flow.project.records.find(item => item.id === key);
    if (record && record.status !== 'generating') return record;
    if ((!record && !flow.generation?.checkUntil) || Date.now() >= deadline) {
      throw new Error('这次回复仍在处理中，可在项目对话中查看。');
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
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
          <p data-heard class="cloud-voice-caption" hidden></p>
          <button type="button" data-correct class="cloud-voice-quiet floating-pill" hidden>更正转写</button>
          <p data-reply class="cloud-voice-caption" aria-live="polite" hidden></p>
          <button type="button" data-retry class="cloud-voice-quiet floating-pill" hidden>重新连接</button>
          <button type="button" data-play class="cloud-voice-quiet floating-pill" hidden>播放回复</button>
        </div>
        <form id="cloudVoiceForm" hidden>
          <label class="cloud-voice-label">转写或输入指令
            <textarea name="text" rows="2" required maxlength="2000" placeholder="今天想拍什么？"></textarea>
          </label>
        </form>
      </div>
    </div>
    <footer class="cloud-voice-footer">
      <div class="cloud-voice-actions" data-call-actions hidden>
        <button type="button" data-mute class="cloud-voice-control floating-pill" aria-pressed="false">
          <i data-lucide="mic" class="h-5 w-5" aria-hidden="true"></i><span>静音</span>
        </button>
        <button type="button" data-interrupt class="cloud-voice-control floating-pill" disabled>
          <i data-lucide="pause" class="h-5 w-5" aria-hidden="true"></i><span>打断</span>
        </button>
        <button type="button" data-typing class="cloud-voice-control floating-pill" aria-expanded="false" aria-controls="cloudVoiceForm">
          <i data-lucide="keyboard" class="h-5 w-5" aria-hidden="true"></i><span>文字</span>
        </button>
        <button type="button" data-hangup class="cloud-voice-control cloud-voice-hangup">
          <i data-lucide="phone-off" class="h-5 w-5" aria-hidden="true"></i><span>挂断</span>
        </button>
      </div>
      <div class="cloud-voice-actions" data-text-actions hidden>
        <button type="button" data-record class="cloud-voice-quiet floating-pill">
          <i data-lucide="mic" class="h-5 w-5" aria-hidden="true"></i><span>开始录音</span>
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
  const reply = find('[data-reply]');
  const heard = find('[data-heard]');
  const correct = find('[data-correct]');
  const recordButton = find('[data-record]');
  const submit = find('[type=submit]');
  const mute = find('[data-mute]');
  const typing = find('[data-typing]');
  const retry = find('[data-retry]');
  const play = find('[data-play]');
  const interrupt = find('[data-interrupt]');
  const theme = document.querySelector('meta[name="theme-color"]');
  let call;
  let lifetime;
  let recorder;
  let timer;
  let session = 0;
  let busy = false;
  let flow;
  let projectId;
  let dictation;
  let transcript = '';

  function refresh() {
    const recording = recorder?.state === 'recording';
    recordButton.disabled = busy;
    recordButton.querySelector('span').textContent = recording ? '停止并转写' : '开始录音';
    submit.disabled = !input.value.trim() || (dictation
      ? busy || recording : ['thinking', 'connecting'].includes(dialog.dataset.voiceStatus));
  }

  function setStatus(phase, message) {
    dialog.dataset.voiceStatus = phase;
    status.textContent = message;
    dialog.toggleAttribute('data-recording', phase === 'recording');
    retry.hidden = dictation || phase !== 'error';
    play.hidden = !['blocked', 'paused'].includes(phase);
    play.textContent = phase === 'paused' ? '继续通话' : '播放回复';
    interrupt.disabled = phase !== 'speaking';
    correct.hidden = !transcript || ['connecting', 'thinking', 'recording'].includes(phase);
    refresh();
  }

  function setMuted(muted) {
    mute.setAttribute('aria-pressed', String(muted));
    mute.querySelector('span').textContent = muted ? '取消静音' : '静音';
    dialog.toggleAttribute('data-voice-muted', muted);
  }

  function setTyping(open) {
    form.hidden = find('[data-text-actions]').hidden = !open;
    typing.setAttribute('aria-expanded', String(open));
    recordButton.hidden = !dictation;
  }

  async function transcribe(blob, signal) {
    return api(`/speech/transcriptions?project_id=${projectId}`, {
      method: 'POST', body: blob, timeout: 90000, signal,
    });
  }

  async function respond(text, signal, channel = 'text') {
    const activeFlow = flow;
    const currentProject = activeFlow ? state.creationFlow?.project : state.cloudProject;
    if (currentProject?.id !== projectId) throw new Error('项目已切换，请重新打开语音。');
    if (activeFlow ? (activeFlow.busy || activeFlow.generation?.checkUntil ||
                      activeFlow.project.records.some(item => item.status === 'generating')) : !hasSavedStoryboard()) {
      throw new Error(activeFlow ? '请等待当前操作完成，或切换到最新版本。' : '请先保存当前云端分镜。');
    }
    let response;
    if (activeFlow) {
      let record = await sendCreationMessage(text, renderAll, {channel,
        shotId: state.stage === 'editor' && activeFlow.project.director_chat ? editorState.activeShotId : undefined});
      if (signal.aborted) return;
      if (activeFlow.error) throw new Error(activeFlow.error);
      const key = record?.id || activeFlow.generation?.key;
      if (key && (!record || record.status === 'generating')) record = await waitForReply(activeFlow, key, signal);
      if (signal.aborted) return;
      if (record?.status !== 'ready') throw new Error(activeFlow.error || '导演生成未完成，请在项目对话中查看。');
      response = spokenReply(record);
    } else {
      await sendCloudChat(text);
      renderAll();
      if (signal.aborted) return;
      response = state.messages.at(-1)?.text || '';
    }
    reply.textContent = response;
    reply.hidden = !response;
    return response;
  }

  function connectCall() {
    call?.close();
    call = null;
    setMuted(false);
    try {
      call = startLiveCall({
        transcribe: async (blob, signal) => {
          const transcript = await transcribe(blob, signal);
          if (transcript.mock) throw new Error('当前语音识别使用模拟配置，请切换真实语音服务。');
          return transcript.text;
        },
        respond,
        synthesize: (text, signal) => api('/speech/synthesis', {
          method: 'POST', body: { project_id: projectId, text: text.slice(0, 2000) },
          responseType: 'blob', timeout: 90000, signal,
        }),
        onStatus: setStatus,
        onMute: setMuted,
        enablePreroll: Boolean(flow?.project?.director_chat),
        onTranscript(text) {
          transcript = text;
          heard.textContent = '你说 · ' + text;
          heard.hidden = false;
        },
      });
    } catch (error) {
      setStatus('error', error.message);
    }
  }

  function stopDictation() {
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
  }

  recordButton.addEventListener('click', async () => {
    if (recorder) return stopDictation();
    if (busy) return;
    const token = session;
    const { signal } = lifetime;
    busy = true;
    setStatus('connecting', '正在打开麦克风…');
    let stream;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('此浏览器暂不支持录音，可以直接输入文字。');
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!dialog.open || token !== session) return;
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('此浏览器的录音格式暂不支持。');
      const capture = recorder = new MediaRecorder(stream, { mimeType });
      const chunks = [];
      capture.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
      capture.addEventListener('stop', async () => {
        stream.getTracks().forEach(track => track.stop());
        if (recorder === capture) recorder = null;
        if (!dialog.open || token !== session) return;
        busy = true;
        setStatus('thinking', '正在转写…');
        try {
          const result = await transcribe(new Blob(chunks, { type: mimeType }), signal);
          if (token !== session) return;
          input.value = result.text;
          setStatus('idle', result.mock ? '已填入模拟转写，可编辑后发送。' : '转写完成，可编辑后发送。');
        } catch (error) {
          if (token === session) setStatus('idle', error.message);
        } finally {
          if (token === session) {
            busy = false;
            refresh();
          }
        }
      }, { once: true });
      capture.start();
      timer = setTimeout(stopDictation, 58000);
      setStatus('recording', '正在录音…');
    } catch (error) {
      recorder = null;
      if (token === session) setStatus('idle', error.message);
    } finally {
      if (!recorder || token !== session) stream?.getTracks().forEach(track => track.stop());
      if (token === session) {
        busy = false;
        refresh();
      }
    }
  });

  function close(restoreFocus = true) {
    if (!dialog.open) return;
    session += 1;
    lifetime?.abort();
    busy = false;
    call?.close();
    call = null;
    stopDictation();
    recorder?.stream.getTracks().forEach(track => track.stop());
    recorder = null;
    dialog.close();
    if (restoreFocus && trigger?.isConnected) trigger.focus({preventScroll: true});
    theme?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--sky-bottom-color').trim());
  }

  input.addEventListener('input', refresh);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || submit.disabled) return;
    if (dictation) {
      const chat = document.getElementById('chatInput');
      chat.value = [chat.value.trim(), text].filter(Boolean).join('\n').slice(0, chat.maxLength);
      chat.dispatchEvent(new Event('input', {bubbles: true}));
      close();
      chat.focus();
    } else if (call) {
      input.value = '';
      setTyping(false);
      call.sendText(text);
    } else {
      const { signal } = lifetime;
      setStatus('thinking', '导演正在回复…');
      try {
        await respond(text, signal);
        if (signal.aborted) return;
        input.value = '';
        setTyping(false);
        setStatus('idle', '已同步到项目对话。');
      } catch (error) {
        if (!signal.aborted) setStatus('error', error.message);
      }
    }
  });
  mute.addEventListener('click', () => call?.toggleMute());
  interrupt.addEventListener('click', () => call?.interrupt());
  retry.addEventListener('click', connectCall);
  play.addEventListener('click', () => call?.resumeAudio());
  typing.addEventListener('click', () => {
    const opening = form.hidden;
    setTyping(opening);
    if (opening) input.focus();
  });
  correct.addEventListener('click', () => {
    if (!transcript) return;
    setTyping(true);
    input.value = transcript;
    input.focus();
    refresh();
  });
  find('[data-close]').addEventListener('click', () => close());
  find('[data-hangup]').addEventListener('click', () => close());
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  let trigger;
  function open(quickDictation = false, opener) {
    if (dialog.open) return;
    trigger = opener;
    lifetime = new AbortController();
    flow = state.creationFlow && !state.creationFlow.example ? state.creationFlow : null;
    const project = flow ? flow.project : state.cloudProject;
    projectId = project?.id;
    dictation = quickDictation;
    find('[data-call-actions]').hidden = !projectId || dictation;
    find('[data-project-link]').hidden = Boolean(projectId);
    find('h2').textContent = dictation ? '语音听写' : '语音导演';
    submit.textContent = dictation ? '填入聊天输入框' : '发送给导演';
    reply.textContent = '';
    reply.hidden = true;
    heard.textContent = '';
    heard.hidden = true;
    transcript = '';
    form.reset();
    setMuted(false);
    setTyping(Boolean(projectId && dictation));
    setStatus('idle', projectId ? (dictation ? '录音后可以编辑转写内容。' : '') : '新建或打开项目，即可开始语音创作。');
    renderIcons();
    dialog.showModal();
    theme?.setAttribute('content', '#cbdfff');
    if (projectId && !dictation) connectCall();
  }
  return {open, close};
}
