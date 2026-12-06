class VoicePreroll extends AudioWorkletProcessor {
  constructor() {
    super();
    this.clock = 0;
    this.total = 0;
    this.count = 0;
    this.block = new Int16Array(480);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.total += sample;
      this.count += 1;
      this.clock += 16000;
      if (this.clock < sampleRate) continue;
      this.clock -= sampleRate;
      const level = Math.max(-1, Math.min(1, this.total / this.count));
      this.block[this.offset++] = Math.round(level * 32767);
      this.total = 0;
      this.count = 0;
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Int16Array(480);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('director-voice-preroll', VoicePreroll);
