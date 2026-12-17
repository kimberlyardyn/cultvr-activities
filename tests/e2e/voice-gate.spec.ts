import { expect, test } from "@playwright/test";

for (const rate of [44100, 48000]) {
  test(`live mic filters distant speech and keeps soft answers at ${rate} Hz`, async ({ page }) => {
    await page.goto("/login");
    const levels = await page.evaluate(async (rate) => {
      const ctx = new OfflineAudioContext(1, rate * 2, rate);
      await ctx.audioWorklet.addModule("/voice-gate.js");
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, rate * 2, rate);
      const input = source.buffer.getChannelData(0);
      // Distant sound, a click, then a short answer with a soft onset.
      for (let i = 0; i < rate; i++) {
        const time = i / rate;
        const amplitude = time < 0.4 ? 0.025 : time < 0.7 ? 0 : time < 0.73 ? 0.01 : 0.08;
        input[i] = amplitude * Math.sin(2 * Math.PI * 220 * time);
      }
      input[Math.round(rate * 0.5)] = 1;
      const gate = new AudioWorkletNode(ctx, "voice-gate", { outputChannelCount: [1] });
      source.connect(gate).connect(ctx.destination);
      source.start();
      const samples = (await ctx.startRendering()).getChannelData(0);
      function rms(start: number, end: number) {
        const section = samples.slice(start * rate, end * rate);
        return Math.sqrt(section.reduce((sum, x) => sum + x * x, 0) / section.length);
      }
      return {
        background: rms(0, 0.75),
        onset: rms(0.79, 0.81),
        answer: rms(0.85, 1.05),
        tail: rms(1.5, 2),
      };
    }, rate);
    expect(levels.background).toBeLessThan(0.001);
    expect(levels.onset).toBeGreaterThan(0.003);
    expect(levels.answer).toBeGreaterThan(0.05);
    expect(levels.tail).toBeGreaterThan(0);
    expect(levels.tail).toBeLessThan(0.001);
  });
}
