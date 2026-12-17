import { microphone } from "@/lib/voice-input";

export type LiveMicrophone = { stream: MediaStream; stop: () => void };

export async function openLiveMicrophone(): Promise<LiveMicrophone> {
  const raw = await navigator.mediaDevices.getUserMedia(microphone);
  let context: AudioContext | undefined;
  let stream = raw;
  const stop = () => {
    raw.getTracks().forEach((track) => track.stop());
    if (stream !== raw) stream.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => {});
  };
  try {
    context = new AudioContext();
    await context.audioWorklet.addModule("/voice-gate.js");
    if (context.state === "suspended") await context.resume();
    const output = context.createMediaStreamDestination();
    output.channelCount = 1;
    const gate = new AudioWorkletNode(context, "voice-gate", { outputChannelCount: [1] });
    context.createMediaStreamSource(raw).connect(gate).connect(output);
    stream = output.stream;
    raw.getAudioTracks()[0].addEventListener("ended", stop, { once: true });
  } catch {
    // Older browsers still have browser noise suppression and server VAD.
    void context?.close().catch(() => {});
    context = undefined;
    stream = raw;
  }
  return { stream, stop };
}
