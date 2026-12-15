import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";

import { digestThread } from "@/lib/agent/digest";
import { hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { logRouteError } from "@/lib/error-log";

export const maxDuration = 60;

const schema = z.object({ threadId: z.string().uuid() });

/**
 * Review a conversation for commitments, ideas and things to remember. Called
 * by the Agent panel when a conversation pauses or ends (also via
 * navigator.sendBeacon when the page is hidden, which sends text/plain).
 */
export async function POST(request: Request) {
  if (!hasSupabaseEnv() || !hasOpenAIEnv()) return NextResponse.json({ added: [], suggested: 0 });

  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await rateLimit(user.id, "digest");
  if (limited) return limited;

  try {
    const result = await digestThread(supabase, user.id, parsed.data.threadId);
    if (result.added.length || result.suggested) revalidatePath("/dashboard");
    return NextResponse.json({ added: result.added, suggested: result.suggested, skipped: result.skipped });
  } catch (e) {
    console.error("Digest failed:", e);
    await logRouteError("/api/agent/digest", e, user.id);
    return NextResponse.json({ error: "Couldn't review the conversation." }, { status: 500 });
  }
}
