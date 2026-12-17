"use client";

import { microphone } from "@/lib/voice-input";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Hands-free, turn-based voice conversation for the agent (voice "Step 1"):
 *
 *   listen → detect end of speech → transcribe (/api/transcribe)
 *   → onUtterance(text) returns the agent's reply → speak it (/api/agent/speak)
 *   → listen again …
 *
 * Turn detection is a simple volume (RMS) check on the mic. Playback goes
 * through the same AudioContext the student unlocked with their tap, so
 * browsers that restrict autoplay (incl. iOS Safari) still play replies.
 * The mic is not recorded while the agent speaks, so it never hears itself,
 * but it is watched: if the student starts talking over the agent ("barge
 * in"), the agent stops and listens.
 */

// "connecting" is only used by the live (speech-to-speech) voice.
export type VoicePhase = "off" | "connecting" | "listening" | "hearing" | "thinking" | "speaking";

const SPEECH_RMS = 0.025; // minimum volume we ever treat as speech
// Background sound (music, a fan, a TV): each turn first measures the room for
// a moment, and speech must be clearly louder than that.
const CALIBRATE_MS = 300;
const NOISE_MULTIPLIER = 2.5;
// A turn only counts once there's this much speech in it, so clicks, a cough,
// or a burst of music aren't sent to transcription.
const MIN_VOICED_MS = 250;
const END_OF_TURN_MS = 1300; // silence after speech that ends the turn
const NO_SPEECH_MS = 9000; // give up on a turn if nothing is said
const MAX_TURN_MS = 60_000; // hard cap per turn
const MAX_SILENT_TURNS = 2; // pause the conversation after this many empty turns
// Barge-in: the student's voice must clearly stand out from whatever of the
// agent's own voice leaks back into the mic (tracked as a running baseline),
// stay up briefly, and not come in the first moment of a reply.
const BARGE_IN_FLOOR = 0.018; // never trigger below this
const BARGE_IN_RATIO = 2.2; // ...or below this multiple of the leak baseline
const BARGE_IN_MS = 200; // total loud time needed (speech comes in bursts)
const BARGE_IN_GRACE_MS = 350;

const PCM_SAMPLE_RATE = 24000; // OpenAI "pcm" speech: 24 kHz, 16-bit, mono
const MIN_CHUNK_SAMPLES = 2400; // queue audio in ~0.1s slices

function concatBytes(a: Uint8Array, b: Uint8Array) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

function pickMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

export function useVoiceConversation({
  onUtterance,
  onAutoPause,
}: {
  /** Send the student's words to the agent; resolve with the reply to speak. */
  onUtterance: (text: string) => Promise<string | null>;
  /** Called when the conversation pauses itself after a stretch of silence. */
  onAutoPause?: () => void;
}) {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [notice, setNotice] = useState<string | null>(null);

  const onUtteranceRef = useRef(onUtterance);
  const onAutoPauseRef = useRef(onAutoPause);
  useEffect(() => {
    onUtteranceRef.current = onUtterance;
    onAutoPauseRef.current = onAutoPause;
  }, [onUtterance, onAutoPause]);

  const activeRef = useRef(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  // Streamed speech: every scheduled audio chunk, the open stream reader, and
  // a token that invalidates a reply when it is interrupted or stopped.
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const speakTokenRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const bargeRafRef = useRef<number | null>(null);
  const silentTurnsRef = useRef(0);
  // Bumped on every start/stop, so work begun before a pause or stop (a
  // transcription or agent reply still in flight) is dropped after a resume.
  const sessionRef = useRef(0);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    activeRef.current = false;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (bargeRafRef.current) cancelAnimationFrame(bargeRafRef.current);
    bargeRafRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    speakTokenRef.current += 1;
    void readerRef.current?.cancel().catch(() => {});
    readerRef.current = null;
    for (const source of sourcesRef.current) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    sourcesRef.current = [];
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    analyserRef.current = null;
    void ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    setPhase("off");
  }, []);

  useEffect(() => stop, [stop]);

  function handleSilentTurn() {
    silentTurnsRef.current += 1;
    if (silentTurnsRef.current >= MAX_SILENT_TURNS) {
      stop();
      if (onAutoPauseRef.current) onAutoPauseRef.current();
      else setNotice("Voice paused. Tap the mic whenever you want to keep talking.");
      return;
    }
    listen();
  }

  /** Speak a reply, playing the audio as it streams in (raw 24 kHz PCM). */
  async function speak(text: string) {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const token = ++speakTokenRef.current;
    const current = () =>
      activeRef.current && ctxRef.current === ctx && speakTokenRef.current === token;
    setPhase("speaking");
    watchForBargeIn(current);

    const play: { pending: Uint8Array; head: number; streamDone: boolean } = {
      pending: new Uint8Array(0),
      head: 0,
      streamDone: false,
    };
    let last: AudioBufferSourceNode | null = null;

    const finish = () => {
      sourcesRef.current = [];
      listen();
    };

    // Turn whole 16-bit samples into an AudioBuffer queued right after the
    // previous chunk, so playback is seamless while the rest is still arriving.
    const schedule = (bytes: Uint8Array, flush: boolean) => {
      const merged = concatBytes(play.pending, bytes);
      const usable = merged.length - (merged.length % 2);
      if (!flush && usable / 2 < MIN_CHUNK_SAMPLES) {
        play.pending = merged;
        return;
      }
      play.pending = merged.slice(usable);
      if (!usable) return;
      const view = new DataView(merged.buffer, merged.byteOffset, usable);
      const count = usable / 2;
      const buffer = ctx.createBuffer(1, count, PCM_SAMPLE_RATE);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      play.head = Math.max(play.head, ctx.currentTime + 0.03);
      source.start(play.head);
      play.head += buffer.duration;
      sourcesRef.current.push(source);
      last = source;
      source.onended = () => {
        if (play.streamDone && last === source && current()) finish();
      };
    };

    try {
      const res = await fetch("/api/agent/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error("speech failed");
      if (res.body) {
        const reader = res.body.getReader();
        readerRef.current = reader;
        for (;;) {
          const { done, value } = await reader.read();
          if (!current()) return;
          if (done) break;
          if (value?.length) schedule(value, false);
        }
        readerRef.current = null;
      } else {
        schedule(new Uint8Array(await res.arrayBuffer()), false);
      }
      if (!current()) return;
      schedule(new Uint8Array(0), true);
      play.streamDone = true;
      // Nothing to play, or it already finished before the stream closed.
      if (!last || ctx.currentTime >= play.head) finish();
    } catch {
      // Speech failed — the reply is still on screen; keep the conversation going.
      if (current()) finish();
    }
  }

  /** While the agent speaks, listen for the student talking over it. */
  function watchForBargeIn(current: () => boolean) {
    const analyser = analyserRef.current;
    if (!analyser) return;
    if (bargeRafRef.current) cancelAnimationFrame(bargeRafRef.current);
    const samples = new Float32Array(analyser.fftSize);
    let startedAt = 0;
    let lastAt = 0;
    // Loud time adds up across syllables and drains slowly in the gaps, so
    // ordinary bursty speech counts, but a single cough or click doesn't.
    let loudMs = 0;
    let baseline = 0.004;
    const grace: number[] = [];
    const tick = (now: number) => {
      if (!current() || analyserRef.current !== analyser) {
        bargeRafRef.current = null;
        return;
      }
      if (!startedAt) startedAt = now;
      const dt = lastAt ? Math.min(now - lastAt, 100) : 0;
      lastAt = now;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);
      // During the first moment, measure the room plus the agent's own voice
      // leaking back (music, TV, speakers) so steady background sound can't
      // count as the student talking.
      if (now - startedAt <= BARGE_IN_GRACE_MS) {
        grace.push(rms);
        bargeRafRef.current = requestAnimationFrame(tick);
        return;
      }
      if (grace.length) {
        const sorted = [...grace].sort((a, b) => a - b);
        baseline = Math.max(baseline, sorted[Math.floor(sorted.length / 2)] ?? 0);
        grace.length = 0;
      }
      const threshold = Math.max(BARGE_IN_FLOOR, baseline * BARGE_IN_RATIO);
      const loud = rms > threshold;
      // Learn the leak level from quieter frames only, so the student's own
      // voice doesn't raise the bar while they're talking over the agent.
      if (!loud) baseline = baseline * 0.97 + rms * 0.03;
      {
        loudMs = loud ? loudMs + dt : Math.max(0, loudMs - dt * 0.4);
        if (loudMs >= BARGE_IN_MS) {
          bargeRafRef.current = null;
          interrupt(true, baseline);
          return;
        }
      }
      bargeRafRef.current = requestAnimationFrame(tick);
    };
    bargeRafRef.current = requestAnimationFrame(tick);
  }

  async function handleRecording(blob: Blob) {
    const session = sessionRef.current;
    const live = () => activeRef.current && sessionRef.current === session;
    setPhase("thinking");
    try {
      const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
      const form = new FormData();
      form.append("audio", new File([blob], `turn.${ext}`, { type: blob.type || "audio/webm" }));
      const res = await fetch("/api/transcribe", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { text?: string };
      if (!live()) return;
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!res.ok || !text) {
        handleSilentTurn();
        return;
      }
      silentTurnsRef.current = 0;
      const reply = await onUtteranceRef.current(text);
      if (!live()) return;
      if (reply) await speak(reply);
      else listen();
    } catch {
      if (live()) {
        stop();
        setNotice("Voice hit a problem. Tap the mic to try again.");
      }
    }
  }

  /** `alreadyTalking`: the student is mid-sentence (they interrupted). */
  function listen(alreadyTalking = false, noiseLevel = 0) {
    const stream = streamRef.current;
    const analyser = analyserRef.current;
    if (!activeRef.current || !stream || !analyser) return;

    const mimeType = pickMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let heard = alreadyTalking;

    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      if (recorderRef.current !== recorder) return;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      if (!activeRef.current) return;
      if (!heard) {
        handleSilentTurn();
        return;
      }
      void handleRecording(new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }));
    };

    recorderRef.current = recorder;
    recorder.start();
    setPhase(alreadyTalking ? "hearing" : "listening");

    const samples = new Float32Array(analyser.fftSize);
    // Timestamps come from requestAnimationFrame's own clock.
    let startedAt = 0;
    let lastVoiceAt = 0;
    let lastAt = 0;
    let voicedMs = alreadyTalking ? MIN_VOICED_MS : 0;
    // Room noise: measured for a moment at the start (unless the student is
    // already mid-sentence), then slowly tracked from the quiet moments.
    let noiseFloor = noiseLevel;
    let calibrating = !alreadyTalking;
    const calibration: number[] = [];

    const tick = (now: number) => {
      if (recorderRef.current !== recorder || recorder.state !== "recording") return;
      if (!startedAt) {
        startedAt = now;
        lastVoiceAt = now;
      }
      const dt = lastAt ? Math.min(now - lastAt, 100) : 0;
      lastAt = now;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);

      if (calibrating) {
        calibration.push(rms);
        if (now - startedAt >= CALIBRATE_MS) {
          calibrating = false;
          const sorted = [...calibration].sort((a, b) => a - b);
          const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
          // A very loud start is the student talking right away, not the room.
          noiseFloor = median > 0.15 ? 0 : median;
        }
      } else {
        const threshold = Math.max(SPEECH_RMS, noiseFloor * NOISE_MULTIPLIER);
        if (rms > threshold) {
          voicedMs += dt;
          lastVoiceAt = now;
          if (!heard && voicedMs >= MIN_VOICED_MS) {
            heard = true;
            setPhase("hearing");
          }
        } else {
          // Isolated clicks should not add up to a turn across seconds of silence.
          if (!heard && now - lastVoiceAt > 200) voicedMs = 0;
          noiseFloor = noiseFloor * 0.98 + rms * 0.02;
        }
      }
      const turnOver = heard ? now - lastVoiceAt > END_OF_TURN_MS : now - startedAt > NO_SPEECH_MS;
      if (turnOver || now - startedAt > MAX_TURN_MS) {
        recorder.stop();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  /** Begin a hands-free conversation. Call from a tap/click. If `opener` is
   *  given, the agent says it first, then starts listening. */
  async function start(opener?: string) {
    if (activeRef.current || ctxRef.current) return;
    const session = ++sessionRef.current;
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNotice("Voice isn't supported in this browser.");
      return;
    }
    try {
      // Created inside the tap so playback is allowed later.
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      await ctx.resume();
      if (session !== sessionRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia(microphone);
      if (session !== sessionRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
      activeRef.current = true;
      silentTurnsRef.current = 0;
      if (opener) void speak(opener);
      else listen();
    } catch {
      if (session !== sessionRef.current) return;
      stop();
      setNotice("Microphone access is blocked. Allow it in your browser to talk to the agent.");
    }
  }

  /** Stop the agent mid-reply and hand the turn back to the student. */
  function interrupt(byVoice = false, noiseLevel = 0) {
    speakTokenRef.current += 1; // drop the rest of this reply
    if (bargeRafRef.current) cancelAnimationFrame(bargeRafRef.current);
    bargeRafRef.current = null;
    void readerRef.current?.cancel().catch(() => {});
    readerRef.current = null;
    for (const source of sourcesRef.current) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    sourcesRef.current = [];
    if (activeRef.current) listen(byVoice, noiseLevel);
  }

  /** End the student's turn now instead of waiting for silence. */
  function finishTurn() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") recorder.stop();
  }

  return { phase, notice, start, stop, interrupt, finishTurn };
}
