import { state } from '../../app/state.js';
import { api } from '../../services/api-client.js';
import { hasSavedStoryboard, sendCloudChat } from '../projects/cloud.js';

export function initCloudVoice(renderAll) {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog milk-card text-ink-primary';
  dialog.setAttribute('aria-labelledby', 'cloudVoiceTitle');
  dialog.innerHTML = `
    <header class="relative pr-10">
      <button type="button" data-close class="floating-pill account-close" aria-label="关闭">×</button>
      <h2 id="cloudVoiceTitle" class="font-serif text-2xl">语音导演</h2>
    </header>
    <form class="mt-4 grid gap-3">
      <button type="button" data-record class="account-option">开始录音</button>
      <label class="account-field">转写或输入指令
        <textarea name="text" rows="3" required maxlength="2000" class="tool-input mt-1 bg-white/75"></textarea>
      </label>
      <button type="submit" class="voice-orb account-submit">发送给导演</button>
    </form>
    <p role="status" class="account-status"></p>
    <p data-reply class="mt-3 text-sm leading-relaxed"></p>
    <button type="button" data-tts class="account-option mt-2" hidden>生成语音回复</button>
    <audio class="mt-2 w-full" controls hidden></audio>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const form = find('form');
  const status = find('[role=status]');
  const recordButton = find('[data-record]');
  const submit = find('[type=submit]');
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
    submit.disabled ||= recorder?.state === 'recording';
    tts.hidden = !replyText;
    recordButton.textContent = recorder?.state === 'recording' ? '停止并转写' : '开始录音';
  }

  async function act(action) {
    if (busy) return;
    const token = session;
    busy = true;
    refresh();
    try {
      await action(token);
    } catch (error) {
      if (token === session) status.textContent = error.message;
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
            status.textContent = '正在转写…';
            const result = await api(`/speech/transcriptions?project_id=${projectId}`, {
              method: 'POST', body: new Blob(chunks, { type: mimeType }), timeout: 90000,
            });
            if (token !== session) return;
            form.elements.text.value = result.text;
            status.textContent = result.mock ? '已填入 Mock 转写，可编辑后发送。' : '转写完成，可编辑后发送。';
          });
        }, { once: true });
        recorder.start();
        timer = setTimeout(stopRecording, 58000);
        status.textContent = '正在录音…';
      } catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!state.cloudProject || state.cloudProject.id !== projectId || !hasSavedStoryboard()) {
      status.textContent = '请先保存当前云端分镜。';
      return;
    }
    const text = form.elements.text.value.trim();
    if (!text) return;
    act(async token => {
      status.textContent = '导演正在回复…';
      await sendCloudChat(text);
      renderAll();
      if (token !== session) return;
      clearAudio();
      replyText = state.messages.at(-1)?.text ?? '';
      reply.textContent = replyText;
      form.elements.text.value = '';
      status.textContent = '已同步到项目对话。';
    });
  });
  tts.addEventListener('click', () => act(async token => {
    clearAudio();
    status.textContent = '正在合成语音…';
    const blob = await api('/speech/synthesis', {
      method: 'POST', body: { project_id: projectId, text: replyText.slice(0, 2000) },
      responseType: 'blob', timeout: 90000,
    });
    if (token !== session) return;
    audioUrl = URL.createObjectURL(blob);
    audio.src = audioUrl;
    audio.hidden = false;
    status.textContent = '语音已生成，可播放或暂停。';
  }));
  find('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    session += 1;
    stopRecording();
    clearAudio();
  });

  return () => {
    if (busy || dialog.open) return;
    projectId = state.cloudProject.id;
    replyText = reply.textContent = status.textContent = '';
    form.reset();
    refresh();
    dialog.showModal();
  };
}
