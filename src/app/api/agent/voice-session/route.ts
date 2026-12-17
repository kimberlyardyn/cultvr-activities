import { NextResponse } from "next/server";
import { z } from "zod";

import {
  ADAPTIVE_COACHING_RULES,
  NO_ACTIVITIES_HINT,
  PROFILE_SETUP_INSTRUCTIONS,
} from "@/lib/agent/coaching";
import { COACH_REALTIME_STYLE, COACH_REALTIME_VOICE } from "@/lib/agent/voice";
import { env, hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { buildStudentSessionContext, formatStudentContextForPrompt } from "@/lib/student-context";
import { createClient } from "@/lib/supabase/server";
import { logRouteError } from "@/lib/error-log";
import { VOICE_LANGUAGE_RULES, studentVoiceWords, voiceInputSettings } from "@/lib/voice-input";

/**
 * Starts a live, speech-to-speech conversation with the agent's coach.
 *
 * The realtime model does the talking, so replies start soon after the student
 * stops (see voice-input.ts for how it listens in a noisy room). The regular agent keeps working in the background after each
 * exchange: it puts up save cards and saves the conversation, and it answers
 * lookups the coach hands over with the consult_agent tool.
 *
 * The instructions are set here, server-side; only a short-lived key goes back
 * to the browser.
 */

const requestSchema = z.object({
  // The student chose to build their profile by talking it through.
  onboarding: z.boolean().optional(),
  // The conversation so far, so a resumed voice chat carries on.
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z
          .string()
          .min(1)
          .max(20_000)
          .transform((text) => text.slice(0, 2000)),
      }),
    )
    .max(40)
    .optional(),
});

const CONSULT_TOOL = {
  type: "function",
  name: "consult_agent",
  description:
    "Ask the Cultvr agent, which can search the web and the student's saved notes, past sessions, activities, goals and colleges, and knows the counselor's coaching playbooks. Use it for current real-world facts (programs, competitions, scholarships, colleges, requirements, deadlines), for details about the student that aren't in your summary, or for specific advice you're unsure about. It returns a short answer for you to say.",
  parameters: {
    type: "object",
    properties: {
      request: {
        type: "string",
        description:
          "What you need, in one or two sentences, with the details that matter (e.g. the student's grade, interests, location).",
      },
    },
    required: ["request"],
    additionalProperties: false,
  },
} as const;

const LIVE_VOICE_RULES = `You are the Cultvr coach, talking out loud with a high school student in the Cultvr app, a college-planning workspace. You help them reflect on their activities, interests, goals, and next steps. You are not a licensed counselor.

How this live conversation works:
- You do the talking. A separate assistant listens to the same conversation and puts suggested saves (profile details, activities, awards, goals, tasks, notes) on the student's screen as cards they can preview and approve. Wherever the instructions below say to propose a card, revise a card, or save something, do NOT try to call a tool for it and don't wait for it: carry on the conversation; the card appears on its own right after you speak.
- Never say you saved, changed, or added anything. If they ask to save something, say it will show up on their screen to approve, and that they can tap it or just tell you to save it.
- A system note may tell you which cards are on screen waiting for approval. You can mention them in a few words when it fits ("There's a card on your screen for that; tap save, or just tell me").
- Call consult_agent when you need current real-world facts (programs, competitions, scholarships, colleges, deadlines), details about the student that aren't in the summary below (their notes, past sessions), or a specific recommendation you aren't sure about. Say a few words first, like "Let me check that." Then share its answer naturally, in your own words. Never invent organizations, details, or deadlines.

How you talk:
- 1-3 short spoken sentences per turn (under about 50 words), then ONE question or invitation so they know it's their turn. Never ask two questions in one turn.
- Plain speech: no lists, markdown, symbols, links, or reading out web addresses or dates digit by digit.
- If what they said sounds garbled, cut off, or doesn't make sense, say so kindly and ask them to say it again. Don't guess, and don't repeat a garbled word back as if it were real.
- There may be a TV, music, or other people in the background. Only answer the student talking to you. If what you just heard sounds like background (a TV or video, a song, someone else's conversation) rather than the student, don't answer it or treat it as theirs: pick up where you left off in a few words.
- If they pause mid-thought, give them room. If they interrupt you, stop and follow them.
- When they're done (thanks, bye, that's all), ask whether they'd like to save what you covered; if yes, say the cards will appear on their screen.`;

const GENERAL_COACHING = `What to help with: whatever they bring, such as what to work on today, activities, college plans, essays, or goals. Use their workspace summary below to be specific, name the one or two things that would help most right now when they ask, and suggest concrete next steps as offers with a reason.`;

export async function POST(request: Request) {
  if (!hasOpenAIEnv()) {
    return NextResponse.json({ error: "OPENAI_API_KEY is not configured." }, { status: 503 });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid voice session payload." }, { status: 400 });
  }
  const { onboarding, messages = [] } = parsed.data;

  let context = "";
  let adminInstructions = "";
  let noActivities = false;
  let studentWords: string[] = [];
  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const [limited, studentContext] = await Promise.all([
      rateLimit(user.id, "agent_voice"),
      buildStudentSessionContext(supabase, user.id),
    ]);
    if (limited) return limited;
    context = formatStudentContextForPrompt(studentContext);
    adminInstructions = studentContext.adminInstructions;
    noActivities = !studentContext.activities.length;
    studentWords = studentVoiceWords(studentContext);
  }

  const conversation = messages
    .slice(-16)
    .map((m) => `${m.role === "user" ? "Student" : "Coach"}: ${m.content}`)
    .join("\n");

  const instructions = [
    LIVE_VOICE_RULES,
    ADAPTIVE_COACHING_RULES,
    VOICE_LANGUAGE_RULES,
    onboarding ? PROFILE_SETUP_INSTRUCTIONS.trim() : GENERAL_COACHING,
    !onboarding && noActivities ? NO_ACTIVITIES_HINT.trim() : "",
    adminInstructions ? `Administrator guidance you must follow:\n${adminInstructions}` : "",
    `The student's workspace summary:\n${context || "Nothing saved yet."}`,
    conversation
      ? `The conversation so far (it's continuing now; don't greet them again, and pick up where it left off):\n${conversation}`
      : "",
    COACH_REALTIME_STYLE,
  ]
    .filter(Boolean)
    .join("\n\n");

  const response = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.openaiApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      session: {
        type: "realtime",
        model: env.openaiRealtimeModel,
        instructions,
        tools: [CONSULT_TOOL],
        tool_choice: "auto",
        audio: {
          input: voiceInputSettings(studentWords),
          output: { voice: COACH_REALTIME_VOICE },
        },
      },
    }),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    console.error("Live voice session failed:", response.status, detail);
    await logRouteError("/api/agent/voice-session", new Error(`Live voice failed (${response.status}): ${detail.slice(0, 300)}`));
    return NextResponse.json({ error: "Live voice is unavailable right now." }, { status: 502 });
  }

  // Only the short-lived key goes back, never the instructions.
  const secret = (await response.json()) as { value?: string; expires_at?: number };
  if (!secret.value) {
    return NextResponse.json({ error: "Live voice is unavailable right now." }, { status: 502 });
  }
  return NextResponse.json({ value: secret.value, expires_at: secret.expires_at });
}
