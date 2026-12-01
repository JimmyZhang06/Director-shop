// Gentle morning Web Audio synth
let audioCtx = null;
let ambientNodes = [];
export function toggleAmbientSound(turnOn) {
  try {
    if (!turnOn) {
      ambientNodes.forEach(n => { try { n.stop(); } catch (e) {} });
      ambientNodes = [];
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const freqs = [261.63, 329.63, 392.0, 493.88];
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.028, audioCtx.currentTime + 1.2);
    gain.connect(audioCtx.destination);
    freqs.forEach(f => {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      osc.connect(gain);
      osc.start();
      ambientNodes.push(osc);
    });
  } catch (e) {}
}

// Subtle mechanical stopwatch gear click when user scrubs
let lastGearTickAt = 0;
export function playGearTick(isMajor = false) {
  try {
    const now = performance.now();
    if (now - lastGearTickAt < 28) return;
    lastGearTickAt = now;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isMajor ? 1480 : 980, t0);
    osc.frequency.exponentialRampToValueAtTime(isMajor ? 520 : 360, t0 + 0.018);
    gain.gain.setValueAtTime(isMajor ? 0.032 : 0.016, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.024);
  } catch (e) {}
}
