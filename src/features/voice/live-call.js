import prerollModule from './voice-preroll.js?url&no-inline';

const SAMPLE_MS = 30;
const MIN_VOICED_MS = 180;
const SHORT_PAUSE_MS = 1050;
const THINKING_PAUSE_MS = 1450;
const MAX_TURN_MS = 45000;
const PLAYBACK_TAIL_MS = 180;

function waveAudio(frames) {
  const length = frames.reduce((total, frame) => total + frame.length, 0);
  const header = new DataView(new ArrayBuffer(44));
  const stamp = (offset, value) => [...value].forEach((character, index) => header.setUint8(offset + index, character.charCodeAt(0)));
  stamp(0, 'RIFF');
  header.setUint32(4, 36 + length * 2, true);
  stamp(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint32(28, 32000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  stamp(36, 'data');
  header.setUint32(40, length * 2, true);
  return new Blob([header, ...frames], {type: 'audio/wav'});
}

export function startLiveCall({ transcribe, respond, synthesize, onStatus, onMute, onTranscript, enablePreroll }) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error('此浏览器暂不支持语音通话，可以改用文字。');

  const context = new AudioContext();
  const audioSession = navigator.audioSession;
  const previousSessionType = audioSession?.type;
  if (audioSession) audioSession.type = 'play-and-record';
  const activation = resumeContext();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let stream;
  let track;
  let source;
  let analyser;
  let meter;
  let timer;
  let recording;
  let player;
  let preroll;
  let recentAudio = [];
  let muted = false;
  let blockedAudio;
  let phase;
  let noise = 0.005;
  let listenAfter = 0;

  async function resumeContext() {
    if (context.state === 'running') return true;
    let timeout;
    try {
      await Promise.race([context.resume(), new Promise(resolve => { timeout = setTimeout(resolve, 1800); })]);
      return context.state === 'running';
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  function report(next, text) {
    if (next === 'listening' && phase !== next) recentAudio = [];
    phase = next;
    onStatus(next, text);
  }

  function listen(message) {
    if (!track) return report('error', '麦克风未连接，可以重新连接或继续输入文字。');
    if (context.state !== 'running' || document.hidden || track.muted) {
      return report('paused', '音频已暂停，轻点继续通话。');
    }
    report('listening', muted ? '麦克风已静音' : message || '正在聆听');
  }

  function clearPlayer() {
    if (!player) return;
    player.onended = null;
    player.stop();
    player.disconnect();
    player = null;
    listenAfter = performance.now() + PLAYBACK_TAIL_MS;
  }

  function stopRecording(discard = false) {
    const capture = recording;
    if (!capture) return;
    if (capture.frames) {
      recording = null;
      recentAudio = [];
      if (!discard) {
        if (capture.voicedMs >= MIN_VOICED_MS && capture.frames.length) void turn(waveAudio(capture.frames));
        else listen();
      }
      return;
    }
    if (discard) {
      clearTimeout(capture.stopTimer);
      recording = null;
    }
    if (capture.stopping) return;
    if (capture.recorder.state !== 'inactive') {
      capture.stopping = true;
      capture.recorder.stop();
      if (!discard) {
        capture.stopTimer = setTimeout(() => {
          if (recording !== capture) return;
          recording = null;
          listen('录音未能结束，请再说一次。');
        }, 2000);
      }
    } else if (!discard) {
      recording = null;
      listen('没有录到声音，请再说一次。');
    }
  }

  function releaseMicrophone() {
    clearInterval(timer);
    stopRecording(true);
    source?.disconnect();
    if (preroll) {
      preroll.port.close();
      preroll.disconnect();
      preroll = null;
    }
    recentAudio = [];
    source = null;
    track = null;
    stream?.getTracks().forEach(item => item.stop());
    stream = null;
  }

  function failConnection(message) {
    releaseMicrophone();
    report('error', message);
  }

  function play(buffer) {
    if (context.state !== 'running' || document.hidden) {
      blockedAudio = buffer;
      report('blocked', '轻点播放，继续通话');
      return;
    }
    const reply = context.createBufferSource();
    reply.buffer = buffer;
    reply.connect(context.destination);
    blockedAudio = null;
    player = reply;
    reply.onended = () => {
      reply.disconnect();
      if (signal.aborted || player !== reply) return;
      player = null;
      listenAfter = performance.now() + PLAYBACK_TAIL_MS;
      listen();
    };
    reply.start();
    report('speaking', '导演正在说话');
  }

  async function turn(input) {
    const typed = typeof input === 'string';
    try {
      report('thinking', typed ? '导演正在回复…' : '正在转写…');
      const text = typed ? input : await transcribe(input, signal);
      if (signal.aborted) return;
      if (!text?.trim()) return listen('没有听清，请再说一次。');
      if (!typed) onTranscript?.(text);
      report('thinking', '导演正在回复…');
      const reply = await respond(text, signal, typed ? 'text' : 'voice');
      if (signal.aborted) return;
      if (!reply) return listen();
      report('thinking', '回复已到，正在准备播报…');
      const audio = await synthesize(reply, signal);
      if (signal.aborted) return;
      const buffer = await context.decodeAudioData(await audio.arrayBuffer());
      if (!signal.aborted) play(buffer);
    } catch (error) {
      if (!signal.aborted) listen(error.message || '这句未能处理，可以继续说或改用文字。');
    }
  }

  function startRecording(now) {
    if (preroll && recentAudio.length) {
      recording = {frames: recentAudio.splice(0), start: now, lastVoice: now, voicedMs: SAMPLE_MS};
      report('recording', '正在听你说');
      return;
    }
    try {
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('此浏览器的录音格式暂不支持。');
      const recorder = new MediaRecorder(stream, { mimeType });
      const capture = { recorder, start: now, lastVoice: now, voicedMs: SAMPLE_MS };
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        clearTimeout(capture.stopTimer);
        if (signal.aborted || recording !== capture) return;
        recording = null;
        if (capture.voicedMs < MIN_VOICED_MS) return listen();
        if (!chunks.length) return listen('没有录到声音，请再说一次。');
        void turn(new Blob(chunks, { type: recorder.mimeType || mimeType }));
      }, { once: true });
      recorder.addEventListener('error', () => {
        if (recording !== capture || signal.aborted) return;
        stopRecording(true);
        listen('这句录音已中断，请再说一次。');
      }, { once: true });
      recorder.start();
      recording = capture;
      report('recording', '正在听你说');
    } catch (error) {
      failConnection(error.message);
    }
  }

  function sample() {
    if (muted || document.hidden || track?.muted || context.state !== 'running' ||
        (phase !== 'listening' && phase !== 'recording')) return;
    const now = performance.now();
    if (now < listenAfter || recording?.stopping) return;
    analyser.getFloatTimeDomainData(meter);
    const rms = Math.sqrt(meter.reduce((sum, value) => sum + value * value, 0) / meter.length);
    if (recording) {
      if (rms >= Math.max(0.014, noise * 1.5)) {
        recording.lastVoice = now;
        recording.voicedMs += SAMPLE_MS;
      }
      const pause = recording.voicedMs <= 450 ? THINKING_PAUSE_MS : SHORT_PAUSE_MS;
      if (now - recording.lastVoice >= pause || now - recording.start >= MAX_TURN_MS) stopRecording();
    } else if (rms >= Math.max(0.019, noise * 2.5)) {
      startRecording(now);
    } else {
      noise = noise * 0.96 + rms * 0.04;
    }
  }

  function audioStateChanged() {
    if (signal.aborted || phase === 'connecting' || phase === 'thinking') return;
    if (phase === 'speaking' && (context.state !== 'running' || document.hidden)) {
      blockedAudio = player.buffer;
      clearPlayer();
      report('blocked', '轻点播放，继续通话');
    } else if (phase === 'listening' || phase === 'recording' || phase === 'paused') {
      if (phase === 'recording' && (context.state !== 'running' || document.hidden || track?.muted)) stopRecording(true);
      if (!recording) listen();
    }
  }

  async function connect() {
    report('connecting', '正在打开麦克风…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        return failConnection('此浏览器暂不支持录音，可以继续输入文字。');
      }
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (signal.aborted) {
        microphone.getTracks().forEach(item => item.stop());
        return;
      }
      stream = microphone;
      [track] = stream.getAudioTracks();
      if (!track) return failConnection('麦克风未连接，可以重新连接。');
      track.enabled = !muted;
      track.addEventListener('ended', () => {
        if (!signal.aborted && stream === microphone) failConnection('麦克风已断开，请重新连接。');
      }, {signal});
      for (const event of ['mute', 'unmute']) track.addEventListener(event, audioStateChanged, {signal});
      analyser = context.createAnalyser();
      source = context.createMediaStreamSource(stream);
      source.connect(analyser);
      meter = new Float32Array(analyser.fftSize);
      if (enablePreroll && context.audioWorklet && window.AudioWorkletNode) {
        try {
          await context.audioWorklet.addModule(prerollModule);
          if (signal.aborted) return;
          preroll = new AudioWorkletNode(context, 'director-voice-preroll');
          preroll.port.onmessage = ({data}) => {
            if (muted || document.hidden || track?.muted || performance.now() < listenAfter) return;
            if (recording?.frames) recording.frames.push(data);
            else if (phase === 'listening') {
              recentAudio.push(data);
              if (recentAudio.length > 8) recentAudio.shift();
            }
          };
          source.connect(preroll).connect(context.destination);
        } catch { /* MediaRecorder remains available if audio worklets are blocked. */ }
      }
      if (signal.aborted) return;
      timer = setInterval(sample, SAMPLE_MS);
      await activation;
      if (!signal.aborted) listen();
    } catch (error) {
      if (!signal.aborted) failConnection(error.name === 'NotAllowedError'
        ? '请允许麦克风访问，或改用文字。' : '无法打开麦克风，请重试或改用文字。');
    }
  }

  context.addEventListener('statechange', audioStateChanged, {signal});
  document.addEventListener('visibilitychange', audioStateChanged, {signal});
  void connect();
  return {
    close() {
      if (signal.aborted) return;
      lifetime.abort();
      clearPlayer();
      releaseMicrophone();
      if (audioSession) audioSession.type = previousSessionType;
      void context.close().catch(() => {});
    },
    toggleMute() {
      muted = !muted;
      if (track) track.enabled = !muted;
      onMute(muted);
      if (recording) stopRecording(true);
      if (phase === 'listening' || phase === 'recording') listen();
    },
    interrupt() {
      if (phase !== 'speaking') return;
      clearPlayer();
      listen();
    },
    async resumeAudio() {
      if (!['blocked', 'paused'].includes(phase)) return;
      const resumed = await resumeContext();
      if (signal.aborted) return;
      if (resumed && blockedAudio) play(blockedAudio);
      else if (resumed && !track?.muted) listen();
      else failConnection('音频未能恢复，请重新连接或继续用文字。');
    },
    sendText(text) {
      if (phase === 'thinking' || phase === 'connecting') return;
      stopRecording(true);
      clearPlayer();
      blockedAudio = null;
      void turn(text);
    },
  };
}
