import { NextResponse } from "next/server";

import { runBrain } from "@/lib/agent/brain";
import { hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { logRouteError } from "@/lib/error-log";

export const maxDuration = 60;

/** Build today's plan now (when the Agent opens and there isn't one yet). */
export async function POST() {
  if (!hasSupabaseEnv() || !hasOpenAIEnv()) return NextResponse.json({ plan: null });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await rateLimit(user.id, "brain");
  if (limited) return limited;

  try {
    const plan = await runBrain(supabase, user.id);
    return NextResponse.json({ plan });
  } catch (e) {
    console.error("Planner failed:", e);
    await logRouteError("/api/agent/plan", e, user.id);
    return NextResponse.json({ error: "Couldn't plan your day right now." }, { status: 500 });
  }
}
