import { NextResponse } from "next/server";
import { z } from "zod";

import {
  MAX_NOTES_PER_SECTION,
  PROFILE_NOTE_SECTIONS,
  sanitizeProfileNotes,
} from "@/lib/agent/profile-notes";
import { env, hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { getOpenAI } from "@/lib/openai";
import { rateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { logRouteError } from "@/lib/error-log";

export const maxDuration = 30;

/**
 * Live profile notes for the board beside the chat during profile setup. The
 * client calls this after each student turn, alongside the agent's reply, with
 * the recent conversation and the notes so far; it returns the updated notes.
 * Nothing is saved here: the notes are a visual draft.
 */

const requestSchema = z.object({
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
    .min(1)
    .max(40),
  notes: z.unknown().optional(),
});

const sectionSchema = {
  type: "array",
  maxItems: MAX_NOTES_PER_SECTION,
  items: { type: "string" },
} as const;

const NOTES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: PROFILE_NOTE_SECTIONS.map((s) => s.key),
  properties: Object.fromEntries(PROFILE_NOTE_SECTIONS.map((s) => [s.key, sectionSchema])),
};

const SYSTEM_PROMPT = `You keep short live notes about a high school student while they talk with their college coach during profile setup. The notes appear on a board beside the chat, organized into sections, so the student sees their profile take shape.

Sections:
${PROFILE_NOTE_SECTIONS.map((s) => `- ${s.key} (${s.label}): ${s.hint}`).join("\n")}

Return the full updated notes:
- Start from the current notes and keep them. Later statements win: if the student corrects something (e.g. "actually I'm in 10th grade") or asks to change or remove a note, fix or drop that note, and never add a removed note back later.
- Add only what the STUDENT said or clearly confirmed. Never add the coach's suggestions or questions as facts, and never invent or infer details.
- Each note is a short phrase of 2-8 words in the student's own terms, e.g. "11th grade", "Lincoln High, public", "Austin, TX", "Loves biology". One idea per note; an activity note can run to about 12 words.
- ONE note per activity or award in activities (awards and honors go there too): combine its details into that one note, e.g. "Varsity soccer captain, 12 hrs/wk", "Robotics: built drivetrain, regional semis". Fold new details into it instead of adding another note, and never spread one activity's details across other sections. If the current notes already split one activity over several notes, merge them into one. Wrong: "Varsity soccer captain", "Played since 9th grade", "Fall season" as three notes. Right: "Varsity soccer since 9th, captain, fall". Put each fact in one section only (e.g. a family job goes in activities, not also in background).
- background: only what the student chose to share, in their words.
- ideas: things the student wants to try, build, or work toward, including goals; not what they want to do in this chat (e.g. "fill out activities").
- At most ${MAX_NOTES_PER_SECTION} notes per section; keep the most useful. Leave a section empty if nothing fits.
- Write the notes in English unless the student is speaking another language.`;

export async function POST(request: Request) {
  if (!hasOpenAIEnv()) return NextResponse.json({ notes: null });

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid notes payload." }, { status: 400 });
  }

  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const limited = await rateLimit(user.id, "notes");
    if (limited) return limited;
  }

  const current = sanitizeProfileNotes(parsed.data.notes);
  const conversation = parsed.data.messages
    .slice(-16)
    .map((m) => `${m.role === "assistant" ? "coach" : "student"}: ${m.content}`)
    .join("\n");

  try {
    const response = await getOpenAI().responses.create({
      model: env.openaiModel,
      input: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Current notes:\n${JSON.stringify(current)}\n\nConversation so far:\n${conversation}`,
        },
      ],
      text: { format: { type: "json_schema", name: "profile_notes", schema: NOTES_SCHEMA, strict: true } },
    });
    return NextResponse.json({ notes: sanitizeProfileNotes(JSON.parse(response.output_text || "{}")) });
  } catch (e) {
    console.error("Profile notes failed:", e);
    await logRouteError("/api/agent/notes", e);
    return NextResponse.json({ error: "Couldn't update notes." }, { status: 500 });
  }
}
