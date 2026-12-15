import { NextResponse } from "next/server";

import { env, hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";
import { logRouteError } from "@/lib/error-log";

export const runtime = "nodejs";

/**
 * Transcribes a recorded voice note to text (OpenAI audio transcription). Used
 * by the Open Session free-write surface so a student can dictate a note. This
 * is plain speech-to-text — no chat, no coach, no model responses.
 */
export async function POST(request: Request) {
  if (!hasOpenAIEnv()) {
    return NextResponse.json({ error: "OPENAI_API_KEY is not configured." }, { status: 500 });
  }

  // Gate behind auth so the OpenAI key can't be spent by anonymous callers.
  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const limited = await rateLimit(user.id, "transcribe");
    if (limited) return limited;
  }

  const form = await request.formData();
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: "No audio provided." }, { status: 400 });
  }
  // OpenAI caps uploads at 25MB; reject earlier with a friendly message.
  if (audio.size > 25 * 1024 * 1024) {
    return NextResponse.json(
      { error: "That recording is too long. Try a shorter voice note." },
      { status: 413 },
    );
  }

  const upstream = new FormData();
  upstream.append("file", audio, audio.name || "voice-note.webm");
  upstream.append("model", "gpt-4o-transcribe");
  // Context helps the model hear speech (not invent words from background
  // music or silence). It's a hint, not a forced language.
  upstream.append(
    "prompt",
    "A high school student talking with a college counselor about classes, activities, goals, and college plans. If there is no clear speech, return nothing.",
  );

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.openaiApiKey}` },
    body: upstream,
  });

  if (!res.ok) {
    const detail = await res.text();
    console.error("Transcription failed:", detail);
    await logRouteError("/api/transcribe", new Error(`Transcription failed (${res.status}): ${detail.slice(0, 300)}`));
    return NextResponse.json(
      { error: "Transcription failed. Please try again." },
      { status: 502 },
    );
  }

  const data = (await res.json()) as { text?: string };
  const text = typeof data.text === "string" ? data.text.trim() : "";
  return NextResponse.json({ text: isLikelyNoise(text) ? "" : text });
}

// Phrases speech-to-text models commonly invent from silence or music.
const NOISE_PHRASES = [
  /^(thank you|thanks) (so much )?for watching[.!]?$/i,
  /^(please )?(like and )?subscribe[.!]?$/i,
  /^subtitles? (by|created by)/i,
  /^(music|applause|silence|\[music\]|\(music\))[.!]?$/i,
  /^you[.!]?$/i,
  /^ご視聴ありがとうございました/,
  /^字幕/,
  /^감사합니다[.!]?$/,
  /^продолжение следует/i,
];

function isLikelyNoise(text: string) {
  if (!text) return true;
  // From silence, the model sometimes returns a label from its own prompt
  // ("context:") or echoes the prompt back instead of real speech.
  if (/^(context|prompt|transcript(ion)?)\s*:?\s*$/i.test(text)) return true;
  if (/college counselor about classes|if there is no clear speech/i.test(text)) return true;
  // Only punctuation, symbols, or music notes.
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  return NOISE_PHRASES.some((re) => re.test(text));
}
