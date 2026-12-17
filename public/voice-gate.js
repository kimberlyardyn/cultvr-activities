// Process on the audio thread so scrolling or a busy page can't clip speech.
// Levels are relative to digital full scale, not physical distance.
class VoiceGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.delay = new Float32Array(Math.round(sampleRate * 0.08));
    this.index = 0;
    this.energy = 0;
    this.frames = 0;
    this.loudWindows = 0;
    this.hold = 0;
    this.gain = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0][0];
    for (let i = 0; i < output.length; i++) {
      const x = input?.[i] ?? 0;
      this.energy += x * x;
      if (++this.frames >= sampleRate * 0.02) {
        const rms = Math.sqrt(this.energy / this.frames);
        this.energy = this.frames = 0;
        // Require two consecutive loud windows to open. Once open, keep
        // softer syllables and the delayed tail, including word endings.
        this.loudWindows = rms >= 0.025 ? this.loudWindows + 1 : 0;
        if (this.loudWindows >= 2) this.hold = 14;
        else if (this.hold > 0) this.hold--;
      }
      const delayed = this.delay[this.index];
      this.delay[this.index] = x;
      this.index = (this.index + 1) % this.delay.length;
      this.gain += ((this.hold ? 1 : 0) - this.gain) * 0.01;
      // Keep WebRTC sending during digital silence so server VAD receives
      // the quiet tail it needs to end the turn. No room audio when shut.
      output[i] = delayed * this.gain + (Math.random() - 0.5) * 0.002;
    }
    return true;
  }
}
registerProcessor("voice-gate", VoiceGate);
