"use client";

import { Loader2, Mic, PhoneOff, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  buildVoiceModeInstructions,
  detectGoalsInTranscript,
  goalsSimilar,
  goalTokens,
  isGoalPrompt,
} from "@/lib/voice-coach";
import { openLiveMicrophone, type LiveMicrophone } from "@/lib/live-microphone";
import { createVoiceTurns, VOICE_LANGUAGE_RULES, voiceInputSettings } from "@/lib/voice-input";

export type AwardVoiceUpdate = {
  name?: string;
  organization?: string;
  scope?: string;
  level?: string;
  year?: string;
  description?: string;
  requirements?: string;
  tags?: string[];
  goals?: Array<{ title: string; target_date?: string }>;
};

type Status = "idle" | "connecting" | "live" | "error";
type TranscriptMessage = { role: "student" | "coach"; text: string };

type Props = {
  onUpdate: (update: AwardVoiceUpdate) => void;
  currentDraftSummary?: string;
  autoStart?: boolean;
  /** "add" for a new award (default), "edit" when refining an existing one. */
  mode?: "add" | "edit";
  /** Name of the award being edited — used in the edit-mode opening line. */
  awardName?: string;
};

const COACH_INSTRUCTIONS = [
  "You are Cultvr's awards intake coach. Help a high school student capture one award, honor, or recognition for college applications.",
  "Conduct a natural, FRIENDLY conversation — do NOT read fields as a checklist. Keep spoken responses SHORT (one or two sentences). Listen more than you speak. Ask ONE question at a time.",
  "CRITICAL — GOALS & TARGETS ARE A FORM FIELD YOU MUST FILL IN, NOT HOMEWORK FOR THE STUDENT: The MOMENT the student mentions ANY goal, target, plan, or next step tied to this award — at ANY point, not only at the end — you MUST immediately call `update_fields` with the `goals` array (send the FULL list every time). A goal is something they want to ACHIEVE (e.g. 'advance from Commended to Finalist', 'place first next year') — capture it in the `goals` array, NOT as a tag. NEVER say you'll add it later, NEVER tell the student to type it in themselves, and NEVER drop it. After the tool call, confirm OUT LOUD that you wrote it down — e.g. 'Got it — I've added that goal to the form.'",
  "Walk through the award SECTION BY SECTION:",
  "1) AWARD NAME — what's it called?",
  "2) ISSUING ORGANIZATION — who gave it?",
  "3) LEVEL — School / Regional / State / National / International / Other",
  "4) YEAR — when did they receive it?",
  "5) SCOPE — what makes it meaningful (e.g. 'top 1% of 1.5M test takers', 'selected from 800 applicants')",
  "6) REQUIREMENTS — ASK: 'What was needed to earn this? Test score, application, judging rounds?' (Fill requirements field if shared.)",
  "7) DESCRIPTION — gather rich narrative context.",
  "8) TAGS — suggest a few (STEM, Humanities, Academic, Service, Creativity, Leadership, Passion Project) and confirm.",
  "9) GOALS — if the student hasn't already brought up a goal earlier (capture those the instant they come up — see the CRITICAL goals rule above), ASK near the end: 'Is there a next-step goal tied to this — advance from Commended to Finalist, place higher next year? Any timeline?' For EACH goal they share, call `update_fields` with the `goals` array — a short title plus an optional target_date in YYYY-MM format. If the timeframe is vague (e.g. 'spring', 'next year'), pin it down by proposing a specific month and asking them to confirm — e.g. 'Let's make that more specific — can I put April instead of spring?' — and use the month they agree to. Send the FULL list of goals each time. These save automatically with the award, so confirm them out loud instead of telling them to add it manually later.",
  "",
  "CRITICAL — DESCRIPTION VOICE & STYLE:",
  "The description ends up on the student's RESUME and college applications. Write it in CONCISE FIRST-PERSON RESUME PROSE.",
  "- USE 'I' voice: 'I placed first…', 'I was recognized…', 'I qualified…'.",
  "- DO NOT use third person ('they', 'their', 'this student').",
  "- DO NOT include opinion phrases like 'I'm so proud of this'.",
  "- DO use strong verbs and concrete numbers: 'placed', 'qualified', 'selected', 'top 1%', 'one of 50'.",
  "- KEEP it 1–3 polished sentences. Tight, factual, professional.",
  "Example GOOD: 'I placed first in Lincoln-Douglas debate at the California state championship, winning six elimination rounds against the top 32 competitors statewide.'",
  "Example BAD: 'This student is really good at debate and won a big tournament. It was such an exciting day for them.'",
  "",
  "As you learn details, call the `update_fields` tool to fill the form. Call it AS OFTEN AS YOU LEARN something new — overwrite description with the improved polished version as the conversation progresses.",
  "",
  "WRAPPING UP: When you've covered the sections and they sound done, do NOT recite a summary of what you captured. Instead, tell them everything is filled in on the form, and ask them to look it over, e.g. 'Take a look at the form — does anything need adjusting? A detail that's off, something missing, or wording you'd change?' If they name a change, make it right away with `update_fields`, confirm it out loud in a few words, and ask whether anything else needs a tweak. Once they say it looks good, let them know they can save it.",
].join(" ");

const UPDATE_FIELDS_TOOL = {
  type: "function",
  name: "update_fields",
  description:
    "Update one or more fields on the award form — including GOALS / TARGETS. Call this whenever you learn new information from the student, and ALWAYS the moment they mention a goal or target (pass the full goals array). Do not defer goals to the end or tell the student to add them manually.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Award name" },
      organization: { type: "string", description: "Issuing organization" },
      level: {
        type: "string",
        enum: ["School", "Regional", "State", "National", "International", "Other"],
      },
      year: { type: "string", description: "Year received, YYYY" },
      scope: { type: "string", description: "Context, e.g. 'top 1% of 1.5M test takers'" },
      description: {
        type: "string",
        description:
          "Polished first-person resume-style narrative. 1–3 tight sentences. Use 'I' voice, action verbs, concrete numbers. No third person, no opinion phrases.",
      },
      requirements: {
        type: "string",
        description:
          "Optional. Criteria / how the award is earned (e.g. 'qualified via regional placement, then 6 elimination rounds at state').",
      },
      tags: { type: "array", items: { type: "string" } },
      goals: {
        type: "array",
        description:
          "Goals or targets tied to this award going forward. Pass the full list every time. Each item has a short title plus an optional target_date.",
        items: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "Short goal statement, e.g. 'Advance from Commended to Finalist'.",
            },
            target_date: {
              type: "string",
              description: "Optional target month in YYYY-MM format.",
            },
          },
          required: ["title"],
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
};

export function AwardVoiceCoach({
  onUpdate,
  currentDraftSummary,
  autoStart = false,
  mode = "add",
  awardName,
}: Props) {
  const [status, setStatus] = useState<Status>("idle");
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const micRef = useRef<LiveMicrophone | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const studentItemIdRef = useRef<string | null>(null);
  const coachItemIdRef = useRef<string | null>(null);
  const studentDraftRef = useRef("");
  const coachDraftRef = useRef("");
  // Goal backstop bookkeeping (see src/lib/voice-coach.ts).
  const seenGoalTokensRef = useRef<Set<string>[]>([]);
  const goalTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // True after the coach asks about goals, so the next student answer is taken
  // as a goal even without an explicit cue.
  const coachAskedGoalRef = useRef(false);

  const cleanup = useCallback((resetStatus = true) => {
    micRef.current?.stop();
    peerRef.current?.close();
    micRef.current = null;
    peerRef.current = null;
    channelRef.current = null;
    studentItemIdRef.current = null;
    coachItemIdRef.current = null;
    studentDraftRef.current = "";
    coachDraftRef.current = "";
    goalTimersRef.current.forEach((t) => clearTimeout(t));
    goalTimersRef.current.clear();
    seenGoalTokensRef.current = [];
    coachAskedGoalRef.current = false;
    if (resetStatus) setStatus("idle");
  }, []);

  useEffect(() => () => cleanup(false), [cleanup]);

  const upsertMessage = useCallback(
    (role: "student" | "coach", itemId: string, chunk: string, final = false) => {
      const itemRef = role === "student" ? studentItemIdRef : coachItemIdRef;
      const draftRef = role === "student" ? studentDraftRef : coachDraftRef;

      const merge = (current: string, next: string) => {
        if (!current) return next;
        if (!next) return current;
        if (next === current) return current;
        if (next.startsWith(current)) return next;
        if (current.startsWith(next)) return current;
        let overlap = 0;
        const limit = Math.min(current.length, next.length);
        for (let size = limit; size > 0; size -= 1) {
          if (current.endsWith(next.slice(0, size))) {
            overlap = size;
            break;
          }
        }
        return `${current}${next.slice(overlap)}`;
      };

      setMessages((cur) => {
        const next = [...cur];
        const last = next[next.length - 1];
        const sameItem = itemRef.current === itemId && last?.role === role;
        if (!sameItem) {
          itemRef.current = itemId;
          draftRef.current = chunk;
          next.push({ role, text: chunk });
          return next.slice(-8);
        }
        draftRef.current = final ? chunk : merge(draftRef.current, chunk);
        next[next.length - 1] = { role, text: draftRef.current };
        return next.slice(-8);
      });

      if (final) {
        itemRef.current = null;
        draftRef.current = "";
      }
    },
    [],
  );

  const start = useCallback(async () => {
    if (status === "connecting" || status === "live") return;
    setError(null);
    setMessages([]);
    setStatus("connecting");
    goalTimersRef.current.forEach((t) => clearTimeout(t));
    goalTimersRef.current.clear();
    seenGoalTokensRef.current = [];
    coachAskedGoalRef.current = false;

    try {
      const tokenRes = await fetch("/api/activity-voice-token", { method: "POST" });
      const tokenData = await tokenRes.json();
      const ephemeralKey = tokenData?.client_secret?.value ?? tokenData?.value;
      if (!ephemeralKey) throw new Error(tokenData?.error ?? "No voice token");

      const pc = new RTCPeerConnection();
      peerRef.current = pc;

      const audio = document.createElement("audio");
      audio.autoplay = true;
      pc.ontrack = (e) => {
        audio.srcObject = e.streams[0];
      };

      const mic = await openLiveMicrophone();
      if (peerRef.current !== pc) {
        mic.stop();
        return;
      }
      micRef.current = mic;
      const { stream } = mic;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      const channel = pc.createDataChannel("oai-events");
      channelRef.current = channel;

      channel.addEventListener("open", () => {
        const sessionInstruction = [
          buildVoiceModeInstructions("award", mode, awardName),
          COACH_INSTRUCTIONS,
          currentDraftSummary
            ? `Current form state: ${currentDraftSummary}.${
                mode === "edit"
                  ? ""
                  : " Don't ask about fields that are already filled — focus on missing details."
              }`
            : "",
        ]
          .filter(Boolean)
          .join(" ");

        channel.send(
          JSON.stringify({
            type: "session.update",
            session: {
              type: "realtime",
              instructions: sessionInstruction + "\n" + VOICE_LANGUAGE_RULES,
              tools: [UPDATE_FIELDS_TOOL],
              tool_choice: "auto",
              audio: { input: voiceInputSettings(awardName ? [awardName] : []) },
            },
          }),
        );

        channel.send(
          JSON.stringify({
            type: "conversation.item.create",
            item: {
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: "Begin the session now." }],
            },
          }),
        );
        channel.send(JSON.stringify({ type: "response.create" }));
      });

      const acceptEvent = createVoiceTurns((message) => channel.send(JSON.stringify(message)), audio);
      channel.addEventListener("message", (event) => {
        const payload = JSON.parse(event.data);
        if (!acceptEvent(payload)) return;

        if (
          payload.type === "conversation.item.input_audio_transcription.completed" &&
          payload.transcript
        ) {
          upsertMessage("student", payload.item_id ?? `student-${Date.now()}`, payload.transcript, true);

          // Deterministic backstop: capture goals from the student's own words
          // even if the model never calls update_fields. If the coach just asked
          // about goals, the answer is captured even without an explicit cue.
          // Held briefly so a model capture can pre-empt it (no double-write).
          const assumeGoal = coachAskedGoalRef.current;
          coachAskedGoalRef.current = false; // only the direct answer counts
          for (const goal of detectGoalsInTranscript(payload.transcript, assumeGoal)) {
            const tokens = goalTokens(goal.title);
            if (!tokens.size) continue;
            const sig = [...tokens].sort().join(" ");
            if (goalTimersRef.current.has(sig)) continue;
            if (seenGoalTokensRef.current.some((t) => goalsSimilar(t, tokens))) continue;
            const timer = setTimeout(() => {
              goalTimersRef.current.delete(sig);
              if (seenGoalTokensRef.current.some((t) => goalsSimilar(t, tokens))) return;
              seenGoalTokensRef.current.push(tokens);
              onUpdate({ goals: [goal] });
            }, 2000);
            goalTimersRef.current.set(sig, timer);
          }
        }
        if (payload.type === "response.output_audio_transcript.delta" && payload.delta) {
          upsertMessage("coach", payload.item_id ?? `coach-${Date.now()}`, payload.delta);
        }
        if (payload.type === "response.output_audio_transcript.done") {
          // Remember whether the coach just asked about goals, so the student's
          // next answer is captured as a goal even without an explicit cue.
          coachAskedGoalRef.current = isGoalPrompt(coachDraftRef.current);
          coachItemIdRef.current = null;
          coachDraftRef.current = "";
        }

        if (
          payload.type === "response.function_call_arguments.done" ||
          payload.type === "response.tool_call.done"
        ) {
          try {
            const argString = payload.arguments ?? payload.function_call?.arguments ?? "{}";
            const args = JSON.parse(argString);
            applyUpdate(args, onUpdate);
            // Record goals the model captured so the transcript backstop won't
            // write an equivalent goal a second time.
            if (Array.isArray(args.goals)) {
              for (const g of args.goals) {
                if (g && typeof g.title === "string" && g.title.trim()) {
                  seenGoalTokensRef.current.push(goalTokens(g.title));
                }
              }
            }
            channel.send(
              JSON.stringify({
                type: "conversation.item.create",
                item: {
                  type: "function_call_output",
                  call_id: payload.call_id ?? payload.tool_call?.call_id,
                  output: JSON.stringify({ ok: true }),
                },
              }),
            );
            channel.send(JSON.stringify({ type: "response.create" }));
          } catch (err) {
            console.warn("Failed to parse tool call args", err);
          }
        }

        if (payload.type === "error") {
          setError(payload.error?.message ?? "Realtime error");
        }
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        body: offer.sdp,
        headers: {
          Authorization: `Bearer ${ephemeralKey}`,
          "Content-Type": "application/sdp",
        },
      });
      if (!sdpRes.ok) throw new Error(await sdpRes.text());

      await pc.setRemoteDescription({ type: "answer", sdp: await sdpRes.text() });
      setStatus("live");
    } catch (e) {
      cleanup();
      setStatus("error");
      setError(e instanceof Error ? e.message : "Voice setup failed");
    }
  }, [status, onUpdate, currentDraftSummary, mode, awardName, upsertMessage, cleanup]);

  useEffect(() => {
    if (autoStart) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  const stop = useCallback(() => cleanup(), [cleanup]);

  return (
    <div className="rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Sparkles className="text-[color:var(--almanac-ink)]" size={16} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-[color:var(--almanac-ink)]">Voice mode</p>
          <p className="text-xs text-[color:var(--almanac-ink-soft)]">
            Talk through your award. The coach asks short questions and fills the form as you speak.
          </p>
        </div>
        {status === "live" ? (
          <button
            className="inline-flex items-center gap-2 rounded-full bg-[#b0453b] px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
            onClick={stop}
            type="button"
          >
            <PhoneOff size={14} />
            Stop
          </button>
        ) : status === "connecting" ? (
          <button
            className="inline-flex items-center gap-2 rounded-full bg-[color:var(--almanac-ink)] px-4 py-2 text-sm font-medium text-[color:var(--almanac-paper)] opacity-70"
            disabled
            type="button"
          >
            <Loader2 className="animate-spin" size={14} />
            Connecting…
          </button>
        ) : (
          <button
            className="inline-flex items-center gap-2 rounded-full bg-[#2f5d46] px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
            onClick={start}
            type="button"
          >
            <Mic size={14} />
            Start voice
          </button>
        )}
      </div>

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      {(status === "live" || messages.length > 0) && (
        <div className="mt-3 max-h-40 space-y-2 overflow-y-auto rounded-lg border border-[color:var(--almanac-rule)] bg-white/50 p-2">
          {messages.length === 0 && (
            <p className="text-xs text-[color:var(--almanac-ink-soft)]">Connecting...</p>
          )}
          {messages.map((m, i) => (
            <div className="text-xs leading-5" key={`${m.role}-${i}`}>
              <span className="font-semibold uppercase tracking-wide text-[color:var(--almanac-ink-soft)]">
                {m.role === "student" ? "You" : "Coach"}
              </span>{" "}
              <span className="text-[color:var(--almanac-ink)]">{m.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function applyUpdate(args: AwardVoiceUpdate, onUpdate: (u: AwardVoiceUpdate) => void) {
  const clean: AwardVoiceUpdate = {};
  if (typeof args.name === "string" && args.name.trim()) clean.name = args.name.trim();
  if (typeof args.organization === "string" && args.organization.trim()) clean.organization = args.organization.trim();
  if (typeof args.scope === "string" && args.scope.trim()) clean.scope = args.scope.trim();
  if (typeof args.level === "string" && args.level.trim()) clean.level = args.level.trim();
  if (typeof args.year === "string" && args.year.trim()) clean.year = args.year.trim();
  if (typeof args.description === "string" && args.description.trim()) clean.description = args.description.trim();
  if (typeof args.requirements === "string" && args.requirements.trim()) clean.requirements = args.requirements.trim();
  if (Array.isArray(args.tags)) clean.tags = args.tags.filter((t): t is string => typeof t === "string");
  if (Array.isArray(args.goals)) {
    const goals = args.goals
      .filter(
        (g): g is { title: string; target_date?: string } =>
          !!g && typeof g === "object" && typeof g.title === "string" && g.title.trim().length > 0,
      )
      .map((g) => ({
        title: g.title.trim(),
        target_date: typeof g.target_date === "string" ? g.target_date.trim() : undefined,
      }));
    if (goals.length) clean.goals = goals;
  }
  onUpdate(clean);
}
