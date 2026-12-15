import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";

import { applyUndo, type UndoSpec } from "@/lib/agent/actions";
import { hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { logRouteError } from "@/lib/error-log";

const schema = z.object({ id: z.string().uuid() });

/** Undo an action the agent took automatically (logged with an undo recipe). */
export async function POST(request: Request) {
  if (!hasSupabaseEnv()) return NextResponse.json({ error: "Not available." }, { status: 503 });
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: row, error } = await supabase
    .from("agent_actions")
    .select("id,status,undo")
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error || !row) return NextResponse.json({ error: "That action wasn't found." }, { status: 404 });
  if (row.status === "undone") return NextResponse.json({ ok: true });
  if (row.status !== "executed" || !row.undo) {
    return NextResponse.json({ error: "This action can't be undone." }, { status: 400 });
  }

  try {
    await applyUndo(supabase, user.id, row.undo as UndoSpec);
  } catch (e) {
    await logRouteError("/api/agent/undo", e, user.id);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't undo that." }, { status: 500 });
  }
  await supabase.from("agent_actions").update({ status: "undone" }).eq("id", row.id).eq("user_id", user.id);
  revalidatePath("/dashboard");
  return NextResponse.json({ ok: true });
}
