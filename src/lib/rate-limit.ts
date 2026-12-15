import { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";

type Rule = { limit: number; seconds: number };

/**
 * Per-student limits for the routes that cost money (OpenAI). Generous for
 * real use — they only stop runaway loops or someone scripting requests.
 */
const RULES = {
  agent: [
    { limit: 20, seconds: 60 },
    { limit: 400, seconds: 86_400 },
  ],
  chat: [
    { limit: 20, seconds: 60 },
    { limit: 400, seconds: 86_400 },
  ],
  // Live profile notes: one call per student turn during profile setup.
  notes: [
    { limit: 20, seconds: 60 },
    { limit: 400, seconds: 86_400 },
  ],
  speak: [
    { limit: 40, seconds: 60 },
    { limit: 800, seconds: 86_400 },
  ],
  transcribe: [
    { limit: 40, seconds: 60 },
    { limit: 800, seconds: 86_400 },
  ],
  voice_token: [
    { limit: 6, seconds: 60 },
    { limit: 60, seconds: 86_400 },
  ],
  // Live (speech-to-speech) agent voice: one per start or resume.
  agent_voice: [
    { limit: 10, seconds: 60 },
    { limit: 120, seconds: 86_400 },
  ],
  digest: [
    { limit: 6, seconds: 60 },
    { limit: 40, seconds: 86_400 },
  ],
  brain: [
    { limit: 2, seconds: 60 },
    { limit: 3, seconds: 86_400 },
  ],
  execute: [
    { limit: 30, seconds: 60 },
    { limit: 500, seconds: 86_400 },
  ],
} satisfies Record<string, Rule[]>;

export type RateLimitedRoute = keyof typeof RULES;

/**
 * Returns a 429 response if the student is over a limit for this route,
 * otherwise null (and the request is counted). Allows the request if the
 * limiter isn't set up (no service key, or the migration isn't applied).
 */
export async function rateLimit(userId: string, route: RateLimitedRoute): Promise<NextResponse | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  const { data, error } = await admin.rpc("rate_limit_hit", {
    p_user: userId,
    p_route: route,
    p_limits: RULES[route],
  });
  if (error) {
    console.error("Rate limit check failed:", error.message);
    return null;
  }
  const window = Number(data) || 0;
  if (!window) return null;
  const daily = window >= 86_400;
  return NextResponse.json(
    {
      error: daily
        ? "You've reached today's limit for this feature. Please try again tomorrow."
        : "You're going a bit fast. Please wait a minute and try again.",
    },
    { status: 429, headers: { "Retry-After": String(daily ? 3600 : 60) } },
  );
}
