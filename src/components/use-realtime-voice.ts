"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { VoicePhase } from "@/components/use-voice-conversation";

/**
 * Live, speech-to-speech conversation with the agent's coach (OpenAI Realtime
 * over WebRTC). The coach hears the student directly, so it replies as soon as
 * they finish a thought, and the student can interrupt it just by talking.
 *
 * The browser only gets a short-lived key from /api/agent/voice-session (the
 * coach's instructions are set there). What both sides say is reported back
 * as text, so the chat, the notes board, and the save cards keep up.
 */

export type RealtimeStart = "live" | "unavailable" | "blocked";

// Pause the conversation after this long with nobody talking.
const IDLE_PAUSE_MS = 75_000;
// Give up connecting after this long (then the old voice takes over).
const CONNECT_TIMEOUT_MS = 12_000;

type ServerEvent = {
  type: string;
  item_id?: string;
  response_id?: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  item?: { id?: string; type?: string };
  response?: {
    id?: string;
    status?: string;
    output?: Array<{
      id?: string;
      type?: string;
      content?: Array<{ type?: string; transcript?: string; text?: string }>;
    }>;
  };
  error?: { message?: string; code?: string };
};

export function useRealtimeVoice({
  onStudentText,
  onCoachText,
  onConsult,
  onAutoPause,
  onDropped,
}: {
  /** The student's words as they're transcribed (final once complete; "" if nothing was heard). */
  onStudentText: (id: string, text: string, final: boolean) => void;
  /** The coach's words as it speaks them. */
  onCoachText: (id: string, text: string, final: boolean) => void;
  /** The coach asked the agent for a lookup; resolve with the answer to say. */
  onConsult: (request: string) => Promise<string>;
  /** Called when the conversation pauses itself after a stretch of silence. */
  onAutoPause?: () => void;
  /** Called when a live conversation's connection drops. */
  onDropped?: () => void;
}) {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [notice, setNotice] = useState<string | null>(null);

  const callbacks = useRef({ onStudentText, onCoachText, onConsult, onAutoPause, onDropped });
  useEffect(() => {
    callbacks.current = { onStudentText, onCoachText, onConsult, onAutoPause, onDropped };
  });

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Each start() gets a new number, so a stopped conversation's late events are ignored.
  const sessionRef = useRef(0);
  const liveRef = useRef(false);

  // Per-conversation bookkeeping.
  const lastActivityRef = useRef(0);
  const studentTextRef = useRef(new Map<string, string>());
  const coachTextRef = useRef(new Map<string, string>());
  const finalRef = useRef(new Set<string>());
  // The opener is shown by the panel itself, so its transcript isn't reported.
  const hiddenResponsesRef = useRef(new Set<string>());
  const hideNextResponseRef = useRef(false);
  const responseActiveRef = useRef(false);
  // We asked for a reply and it hasn't started yet.
  const awaitingReplyRef = useRef(false);
  // A lookup answer was refused because the coach was mid-reply: ask again after.
  const replyAfterRef = useRef(false);
  const speakingRef = useRef(false);
  const consultsRef = useRef(0);
  // A lookup answer waits here if the coach is mid-reply when it arrives.
  const queuedOutputsRef = useRef<Array<{ callId: string; output: string }>>([]);

  const cleanup = useCallback(() => {
    sessionRef.current += 1;
    liveRef.current = false;
    if (idleTimerRef.current) clearInterval(idleTimerRef.current);
    idleTimerRef.current = null;
    try {
      channelRef.current?.close();
    } catch {
      // already closed
    }
    channelRef.current = null;
    pcRef.current?.getSenders().forEach((s) => s.track?.stop());
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
    }
    audioRef.current = null;
    queuedOutputsRef.current = [];
    consultsRef.current = 0;
    responseActiveRef.current = false;
    awaitingReplyRef.current = false;
    replyAfterRef.current = false;
    speakingRef.current = false;
  }, []);

  /** End the conversation (the chat so far is kept by the panel). */
  const stop = useCallback(() => {
    cleanup();
    setPhase("off");
  }, [cleanup]);

  useEffect(() => cleanup, [cleanup]);

  function sendEvent(event: Record<string, unknown>) {
    const channel = channelRef.current;
    if (channel?.readyState === "open") channel.send(JSON.stringify(event));
  }

  /** Phase while nobody is talking: waiting on a lookup, or listening. */
  function idlePhase() {
    return consultsRef.current > 0 ? "thinking" : "listening";
  }

  function flushOutputs() {
    if (responseActiveRef.current || !queuedOutputsRef.current.length) return;
    for (const { callId, output } of queuedOutputsRef.current.splice(0)) {
      sendEvent({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output } });
    }
    sendEvent({ type: "response.create" });
    responseActiveRef.current = true;
    awaitingReplyRef.current = true;
  }

  function reportCoach(id: string, text: string, final: boolean) {
    if (finalRef.current.has(id)) return;
    if (final) finalRef.current.add(id);
    callbacks.current.onCoachText(id, text, final);
  }

  function handleEvent(event: ServerEvent) {
    const cb = callbacks.current;
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        lastActivityRef.current = Date.now();
        setPhase("hearing");
        break;
      case "input_audio_buffer.speech_stopped":
        lastActivityRef.current = Date.now();
        setPhase("thinking");
        break;
      case "input_audio_buffer.committed":
        // Hold the student's place in the chat until their words come in.
        if (event.item_id && !studentTextRef.current.has(event.item_id)) {
          studentTextRef.current.set(event.item_id, "");
          cb.onStudentText(event.item_id, "", false);
        }
        break;
      case "conversation.item.input_audio_transcription.delta":
        if (event.item_id && event.delta && !finalRef.current.has(event.item_id)) {
          const text = (studentTextRef.current.get(event.item_id) ?? "") + event.delta;
          studentTextRef.current.set(event.item_id, text);
          cb.onStudentText(event.item_id, text, false);
        }
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (event.item_id && !finalRef.current.has(event.item_id)) {
          finalRef.current.add(event.item_id);
          cb.onStudentText(event.item_id, (event.transcript ?? "").trim(), true);
        }
        break;
      case "conversation.item.input_audio_transcription.failed":
        if (event.item_id && !finalRef.current.has(event.item_id)) {
          finalRef.current.add(event.item_id);
          cb.onStudentText(event.item_id, "", true);
        }
        break;
      case "response.created":
        responseActiveRef.current = true;
        awaitingReplyRef.current = false;
        if (hideNextResponseRef.current && event.response?.id) {
          hiddenResponsesRef.current.add(event.response.id);
          hideNextResponseRef.current = false;
        }
        break;
      case "response.output_audio_transcript.delta":
        if (event.item_id && event.delta && !hiddenResponsesRef.current.has(event.response_id ?? "")) {
          const text = (coachTextRef.current.get(event.item_id) ?? "") + event.delta;
          coachTextRef.current.set(event.item_id, text);
          reportCoach(event.item_id, text, false);
        }
        break;
      case "response.output_audio_transcript.done":
        if (event.item_id && !hiddenResponsesRef.current.has(event.response_id ?? "")) {
          const text = event.transcript ?? coachTextRef.current.get(event.item_id) ?? "";
          coachTextRef.current.set(event.item_id, text);
          reportCoach(event.item_id, text.trim(), true);
        }
        break;
      case "response.function_call_arguments.done": {
        if (event.name !== "consult_agent" || !event.call_id) break;
        const callId = event.call_id;
        let request = "";
        try {
          request = String((JSON.parse(event.arguments ?? "{}") as { request?: unknown }).request ?? "");
        } catch {
          request = "";
        }
        const session = sessionRef.current;
        consultsRef.current += 1;
        if (!speakingRef.current) setPhase("thinking");
        void cb
          .onConsult(request)
          .catch(() => "The lookup didn't work just now. Say you couldn't check it right now, and offer to try again later.")
          .then((answer) => {
            if (session !== sessionRef.current) return;
            consultsRef.current = Math.max(0, consultsRef.current - 1);
            queuedOutputsRef.current.push({ callId, output: answer || "No answer came back." });
            flushOutputs();
          });
        break;
      }
      case "response.done": {
        responseActiveRef.current = false;
        // No audio came with this reply (e.g. only a lookup): back to listening.
        if (!speakingRef.current) setPhase((p) => (p === "hearing" ? p : idlePhase()));
        const response = event.response;
        // A reply cut short (the student interrupted) may never send its
        // "done" transcript; finish it here with what was said.
        if (response && !hiddenResponsesRef.current.has(response.id ?? "")) {
          for (const item of response.output ?? []) {
            if (item.type !== "message" || !item.id || finalRef.current.has(item.id)) continue;
            const said =
              item.content?.map((c) => c.transcript ?? c.text ?? "").join(" ").trim() ||
              coachTextRef.current.get(item.id) ||
              "";
            if (said) reportCoach(item.id, said, true);
          }
        }
        if (replyAfterRef.current && !queuedOutputsRef.current.length) {
          replyAfterRef.current = false;
          sendEvent({ type: "response.create" });
          responseActiveRef.current = true;
          awaitingReplyRef.current = true;
        } else {
          replyAfterRef.current = false;
          flushOutputs();
        }
        break;
      }
      case "output_audio_buffer.started":
        speakingRef.current = true;
        lastActivityRef.current = Date.now();
        setPhase("speaking");
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        speakingRef.current = false;
        lastActivityRef.current = Date.now();
        setPhase((p) => (p === "hearing" ? p : idlePhase()));
        break;
      case "error":
        // e.g. a reply requested while one is still going; nothing to show.
        console.warn("Live voice:", event.error?.message ?? event.error?.code ?? "error");
        // A reply we asked for was refused: don't wait for it.
        if (awaitingReplyRef.current) {
          awaitingReplyRef.current = false;
          const opener = hideNextResponseRef.current;
          hideNextResponseRef.current = false;
          if (event.error?.code === "conversation_already_has_active_response") {
            // Another reply is going; say the lookup answer once it ends.
            if (!opener) replyAfterRef.current = true;
          } else {
            responseActiveRef.current = false;
            setPhase((p) => (p === "connecting" || p === "thinking" ? idlePhase() : p));
          }
        }
        break;
    }
  }

  /**
   * Begin a live conversation. Call from a tap. Resolves "live" once
   * connected, "blocked" if the mic is off-limits, or "unavailable" if live
   * voice can't start (use the turn-based voice instead).
   */
  async function start({
    opener,
    onboarding,
    history,
  }: {
    opener?: string;
    onboarding?: boolean;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<RealtimeStart> {
    if (liveRef.current || pcRef.current) return "live";
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      return "unavailable";
    }
    cleanup();
    const session = sessionRef.current;
    setPhase("connecting");

    // Created inside the tap, so the coach's voice is allowed to play.
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.setAttribute("playsinline", "");
    audioRef.current = audio;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      cleanup();
      setPhase("off");
      setNotice("Microphone access is blocked. Allow it in your browser to talk to the agent.");
      return "blocked";
    }
    if (session !== sessionRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return "live";
    }
    streamRef.current = stream;

    try {
      const tokenRes = await fetch("/api/agent/voice-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboarding: Boolean(onboarding), messages: history ?? [] }),
      });
      const token = (await tokenRes.json().catch(() => null)) as { value?: string } | null;
      if (!tokenRes.ok || !token?.value) throw new Error("no key");
      if (session !== sessionRef.current) return "live";

      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      pc.ontrack = (e) => {
        audio.srcObject = e.streams[0];
        void audio.play().catch(() => {});
      };
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      const channel = pc.createDataChannel("oai-events");
      channelRef.current = channel;

      studentTextRef.current = new Map();
      coachTextRef.current = new Map();
      finalRef.current = new Set();
      hiddenResponsesRef.current = new Set();
      hideNextResponseRef.current = false;

      const opened = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), CONNECT_TIMEOUT_MS);
        channel.addEventListener("open", () => {
          clearTimeout(timer);
          resolve(true);
        });
        channel.addEventListener("close", () => {
          clearTimeout(timer);
          resolve(false);
        });
      });
      channel.addEventListener("message", (e) => {
        if (session !== sessionRef.current) return;
        try {
          handleEvent(JSON.parse(e.data as string) as ServerEvent);
        } catch {
          // ignore malformed events
        }
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpRes = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        body: offer.sdp,
        headers: { Authorization: `Bearer ${token.value}`, "Content-Type": "application/sdp" },
      });
      if (!sdpRes.ok) throw new Error("call refused");
      await pc.setRemoteDescription({ type: "answer", sdp: await sdpRes.text() });
      if (!(await opened) || session !== sessionRef.current) {
        if (session !== sessionRef.current) return "live";
        throw new Error("no connection");
      }

      liveRef.current = true;
      lastActivityRef.current = Date.now();
      setPhase("listening");

      // A dropped connection ends the conversation; the chat so far is kept.
      const dropped = () => {
        if (session !== sessionRef.current || !liveRef.current) return;
        cleanup();
        setPhase("off");
        setNotice("The voice connection dropped. Tap the mic to keep talking.");
        callbacks.current.onDropped?.();
      };
      pc.addEventListener("connectionstatechange", () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") dropped();
      });
      channel.addEventListener("close", dropped);

      // Pause after a long stretch of silence, so the mic isn't left on.
      idleTimerRef.current = setInterval(() => {
        if (session !== sessionRef.current) return;
        const quiet = !speakingRef.current && !responseActiveRef.current && consultsRef.current === 0;
        if (quiet && Date.now() - lastActivityRef.current > IDLE_PAUSE_MS) {
          cleanup();
          setPhase("off");
          if (callbacks.current.onAutoPause) callbacks.current.onAutoPause();
          else setNotice("Voice paused. Tap the mic whenever you want to keep talking.");
        }
      }, 5000);

      if (opener) {
        // The coach says the opener first (the panel already shows it).
        hideNextResponseRef.current = true;
        responseActiveRef.current = true;
        awaitingReplyRef.current = true;
        sendEvent({
          type: "response.create",
          response: {
            instructions: `Say exactly this, word for word, in a warm, natural voice, and nothing else: "${opener}"`,
          },
        });
      }
      return "live";
    } catch {
      if (session !== sessionRef.current) return "live";
      cleanup();
      setPhase("off");
      return "unavailable";
    }
  }

  /** Tell the coach something it can't hear (e.g. what's on screen). */
  const addNote = useCallback((text: string) => {
    const channel = channelRef.current;
    if (!liveRef.current || channel?.readyState !== "open") return;
    channel.send(
      JSON.stringify({
        type: "conversation.item.create",
        item: { type: "message", role: "system", content: [{ type: "input_text", text }] },
      }),
    );
  }, []);

  return { phase, notice, start, stop, addNote };
}
