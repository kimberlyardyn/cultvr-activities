import { NextResponse } from "next/server";
import { z } from "zod";

import { env, hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { COACH_VOICE, COACH_VOICE_STYLE, ttsSupportsStyle } from "@/lib/agent/voice";
import { getOpenAI } from "@/lib/openai";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";
import { logRouteError } from "@/lib/error-log";

export const runtime = "nodejs";

/**
 * Text-to-speech for the agent's voice mode: turns a (short) agent reply into
 * audio the panel plays back. Auth-gated so the OpenAI key can't be spent by
 * anonymous callers.
 */

const requestSchema = z.object({ text: z.string().min(1).max(2000) });

function forSpeech(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_#>`~]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}

export async function POST(request: Request) {
  if (!hasOpenAIEnv()) {
    return NextResponse.json({ error: "OPENAI_API_KEY is not configured." }, { status: 500 });
  }

  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const limited = await rateLimit(user.id, "speak");
    if (limited) return limited;
  }

  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid speech payload." }, { status: 400 });
  }
  const input = forSpeech(parsed.data.text);
  if (!input) return NextResponse.json({ error: "Nothing to say." }, { status: 400 });

  try {
    const speech = await getOpenAI().audio.speech.create({
      model: env.openaiTtsModel,
      voice: COACH_VOICE,
      input,
      // Same detailed description every time, so the voice doesn't drift
      // between replies (older tts-1 models don't take one and are steady anyway).
      ...(ttsSupportsStyle(env.openaiTtsModel) ? { instructions: COACH_VOICE_STYLE } : {}),
      // Raw 24 kHz 16-bit mono PCM, streamed through as OpenAI generates it,
      // so the client can start playing within a fraction of a second instead
      // of waiting for the whole file.
      response_format: "pcm",
    });
    return new Response(speech.body, {
      headers: {
        "Content-Type": "audio/pcm",
        "X-Audio-Sample-Rate": "24000",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Agent speech failed:", error);
    await logRouteError("/api/agent/speak", error);
    return NextResponse.json({ error: "Could not generate speech." }, { status: 502 });
  }
}
