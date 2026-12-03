const SAMPLE_MS = 30;
const END_OF_TURN_MS = 850;

export function startLiveCall({ transcribe, respond, synthesize, onStatus, onMute }) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) {
    throw new Error('此浏览器暂不支持语音通话，可以改用文字。');
  }

  const context = new AudioContext();
  const unlocked = context.resume().then(() => true, () => false);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let stream;
  let analyser;
  let meter;
  let timer;
  let recording;
  let player;
  let muted = false;
  let blockedAudio;
  let phase;

  function report(next, text) {
    if (next === 'error') releaseMicrophone();
    phase = next;
    onStatus(next, text);
  }

  function listen() {
    if (!stream) return report('error', '麦克风未连接，可以重新连接或继续输入文字。');
    report('listening', muted ? '麦克风已静音' : '正在聆听');
  }

  function clearPlayer() {
    if (!player) return;
    player.onended = null;
    player.stop();
    player = null;
  }

  function stopRecording(discard = false) {
    if (!recording) return;
    const { recorder } = recording;
    if (discard) recording = null;
    if (recorder.state === 'recording') recorder.stop();
  }

  function releaseMicrophone() {
    clearInterval(timer);
    stopRecording(true);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  }

  function play(buffer) {
    if (context.state !== 'running') {
      blockedAudio = buffer;
      report('blocked', '轻点播放，继续通话');
      return;
    }
    blockedAudio = null;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    player = source;
    source.onended = () => {
      player = null;
      listen();
    };
    source.start();
    report('speaking', '导演正在说话');
  }

  async function turn(input) {
    try {
      report('thinking', typeof input === 'string' ? '导演正在回复…' : '正在转写…');
      const text = typeof input === 'string' ? input : await transcribe(input, signal);
      if (signal.aborted) return;
      if (!text?.trim()) return listen();
      report('thinking', '导演正在回复…');
      const reply = await respond(text, signal);
      if (signal.aborted) return;
      if (!reply) return listen();
      const audio = await synthesize(reply, signal);
      if (signal.aborted) return;
      const buffer = await context.decodeAudioData(await audio.arrayBuffer());
      if (!signal.aborted) play(buffer);
    } catch (error) {
      if (!signal.aborted) report('error', error.message);
    }
  }

  function startRecording(now, pendingInterrupt = false) {
    try {
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('此浏览器的录音格式暂不支持。');
      const recorder = new MediaRecorder(stream, { mimeType });
      const capture = { recorder, start: now, lastVoice: now, pendingInterrupt };
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        if (signal.aborted || recording !== capture) return;
        recording = null;
        if (!chunks.length || capture.lastVoice - capture.start < 150) return listen();
        void turn(new Blob(chunks, { type: mimeType }));
      }, { once: true });
      recorder.addEventListener('error', () => {
        if (recording !== capture || signal.aborted) return;
        stopRecording(true);
        report('error', '录音中断，请重试。');
      }, { once: true });
      recorder.start();
      recording = capture;
      if (!pendingInterrupt) report('recording', '正在听你说');
    } catch (error) {
      report('error', error.message);
    }
  }

  function sample() {
    if (muted || signal.aborted || !['listening', 'recording', 'speaking'].includes(phase)) return;
    analyser.getFloatTimeDomainData(meter);
    const rms = Math.sqrt(meter.reduce((sum, value) => sum + value * value, 0) / meter.length);
    const now = performance.now();
    if (recording?.pendingInterrupt) {
      if (rms < 0.065 && phase === 'speaking') stopRecording(true);
      else if (now - recording.start >= 120 || phase !== 'speaking') {
        recording.pendingInterrupt = false;
        clearPlayer();
        report('recording', '正在听你说');
      }
    } else if (recording) {
      if (rms >= 0.017) recording.lastVoice = now;
      if (now - recording.lastVoice >= END_OF_TURN_MS || now - recording.start >= 45000) stopRecording();
    } else if (phase === 'speaking') {
      if (rms >= 0.065) startRecording(now, true);
    } else if (rms >= 0.022) startRecording(now);
  }

  async function connect() {
    report('connecting', '正在打开麦克风…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        return report('error', '此浏览器暂不支持录音，可以继续输入文字。');
      }
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (signal.aborted) {
        microphone.getTracks().forEach(track => track.stop());
        return;
      }
      stream = microphone;
      stream.getAudioTracks().forEach(track => {
        track.enabled = !muted;
        track.addEventListener('ended', () => {
          if (!signal.aborted) report('error', '麦克风已断开，请重新连接。');
        });
      });
      analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      meter = new Float32Array(analyser.fftSize);
      timer = setInterval(sample, SAMPLE_MS);
      if (await unlocked) {
        if (!signal.aborted) listen();
      } else if (!signal.aborted) report('error', '无法启动音频，请重新连接。');
    } catch (error) {
      if (!signal.aborted) report('error', error.name === 'NotAllowedError'
        ? '请允许麦克风访问，或改用文字。' : '无法打开麦克风，请重试或改用文字。');
    }
  }

  void connect();
  return {
    close() {
      lifetime.abort();
      clearPlayer();
      releaseMicrophone();
      void context.close().catch(() => {});
    },
    toggleMute() {
      muted = !muted;
      stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
      onMute(muted);
      if (recording) stopRecording(true);
      if (phase === 'listening' || phase === 'recording') listen();
    },
    interrupt() {
      if (phase !== 'speaking') return;
      stopRecording(true);
      clearPlayer();
      listen();
    },
    async resumeAudio() {
      if (!blockedAudio) return;
      try {
        await context.resume();
        if (!signal.aborted && blockedAudio) play(blockedAudio);
      } catch {
        if (!signal.aborted) report('blocked', '音频未能播放，请再试一次。');
      }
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
