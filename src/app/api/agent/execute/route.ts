import { revalidatePath } from "next/cache";
import { after, NextResponse } from "next/server";
import { z } from "zod";

import { runAction } from "@/lib/agent/actions";
import { emitEvent } from "@/lib/agent/events";
import { appendMessages } from "@/lib/agent/threads";
import { isAgentToolName } from "@/lib/agent/tools";
import { indexWorkspaceForUser } from "@/lib/agent/workspace-index";
import { hasOpenAIEnv, hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

const requestSchema = z.object({
  actions: z
    .array(
      z.object({
        id: z.string().max(100).optional(),
        tool: z.string().max(60),
        args: z.record(z.string(), z.unknown()),
        reason: z.string().max(400).optional(),
      }),
    )
    .min(1)
    .max(10),
  // Conversation to record the result in (optional).
  threadId: z.string().uuid().optional(),
});

type ExecuteResult = { id?: string; tool: string; ok: boolean; detail: string };

export async function POST(request: Request) {
  if (!hasSupabaseEnv()) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 200 });
  }

  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid execute payload." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limited = await rateLimit(user.id, "execute");
  if (limited) return limited;

  const results: ExecuteResult[] = [];
  const logRows: Array<Record<string, unknown>> = [];

  for (const action of parsed.data.actions) {
    if (!isAgentToolName(action.tool)) {
      results.push({ id: action.id, tool: action.tool, ok: false, detail: "Unknown tool." });
      continue;
    }

    let ok = false;
    let detail: string;
    try {
      detail = (await runAction(supabase, user.id, action.tool, action.args)).detail;
      ok = true;
    } catch (e) {
      detail =
        e instanceof z.ZodError
          ? "Invalid arguments."
          : e instanceof Error
            ? e.message
            : "Execution failed.";
    }

    results.push({ id: action.id, tool: action.tool, ok, detail });
    const row = {
      user_id: user.id,
      tool: action.tool,
      args: action.args,
      reason: action.reason ?? null,
      status: ok ? "executed" : "failed",
      result: detail,
    };
    // A saved suggestion (proposal) becomes the log entry; otherwise add one.
    let updated = false;
    if (action.id) {
      const { data } = await supabase
        .from("agent_actions")
        .update({ status: row.status, result: row.result, args: row.args })
        .eq("user_id", user.id)
        .eq("proposal_id", action.id)
        .eq("status", "proposed")
        .select("id");
      updated = Boolean(data?.length);
    }
    if (!updated) logRows.push(row);
    if (ok) await emitEvent(supabase, user.id, "action_executed", { tool: action.tool, summary: detail });
  }

  // Execution log. Best-effort: if the table isn't migrated yet, the actions
  // above still ran; the client keeps a local log instead.
  let logged = true;
  if (logRows.length) {
    const { error } = await supabase.from("agent_actions").insert(logRows);
    logged = !error;
    if (error) console.error("agent_actions insert failed:", error.message);
  }

  // Keep the saved conversation in step with what was approved.
  const saved = results.filter((r) => r.ok);
  if (parsed.data.threadId && saved.length) {
    await appendMessages(supabase, user.id, parsed.data.threadId, [
      {
        role: "result",
        text: saved.map((r) => r.detail).join("; "),
        data: {
          items: results.map((r, i) => ({
            tool: r.tool,
            args: parsed.data.actions[i]?.args ?? {},
            ok: r.ok,
            detail: r.detail,
          })),
        },
      },
    ]);
  }

  // Event-driven background job: the workspace changed, so refresh the RAG
  // index after the response is sent.
  if (results.some((r) => r.ok) && hasOpenAIEnv()) {
    after(async () => {
      try {
        await indexWorkspaceForUser(supabase, user.id);
      } catch (error) {
        console.error("Agent reindex after execute failed:", error);
      }
    });
  }

  revalidatePath("/dashboard");
  return NextResponse.json({ results, logged });
}
