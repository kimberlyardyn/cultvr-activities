import { NextResponse } from "next/server";
import { z } from "zod";

import { refreshInsightsForUser } from "@/lib/agent/insights";
import { hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { loadLatestThread } from "@/lib/agent/threads";

// Insights older than this are recomputed on open, so the panel is useful even
// before (or between) background-job runs.
const INSIGHT_MAX_AGE_MS = 20 * 3600_000;

async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET() {
  if (!hasSupabaseEnv()) {
    return NextResponse.json({ insights: [], log: [], setupNeeded: false });
  }
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // A blank profile (no activities or awards) gets the profile-setup welcome.
  const [activityCount, awardCount] = await Promise.all([
    supabase.from("activities").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("awards").select("id", { count: "exact", head: true }).eq("user_id", user.id),
  ]);
  const profileEmpty =
    !activityCount.error && !awardCount.error && !activityCount.count && !awardCount.count;

  const readInsights = () =>
    supabase
      .from("agent_insights")
      .select("id,kind,title,detail,prompt,created_at")
      .eq("user_id", user.id)
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(6);

  let insights = await readInsights();
  if (insights.error) {
    // Tables not migrated yet — the panel still works, just without history.
    return NextResponse.json({ insights: [], log: [], setupNeeded: true, profileEmpty });
  }

  const newest = insights.data?.[0]?.created_at as string | undefined;
  if (!newest || Date.now() - new Date(newest).getTime() > INSIGHT_MAX_AGE_MS) {
    const refreshed = await refreshInsightsForUser(supabase, user.id);
    if (refreshed.ok) insights = await readInsights();
  }

  const log = await supabase
    .from("agent_actions")
    .select("id,tool,args,reason,status,result,created_at")
    .eq("user_id", user.id)
    .neq("tool", "web_search") // search usage is only kept for the daily limit
    .neq("status", "proposed") // pending suggestions are returned separately
    .order("created_at", { ascending: false })
    .limit(10);

  // Saved conversation and suggestions still waiting for approval, so they
  // survive reloads and show up on any device.
  const dayAgo = new Date(Date.now() - 20 * 3_600_000).toISOString();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const [thread, pending, plan, recentAuto, dueTasks, dueGoals] = await Promise.all([
    loadLatestThread(supabase, user.id),
    supabase
      .from("agent_actions")
      .select("proposal_id,tool,args,reason,created_at")
      .eq("user_id", user.id)
      .eq("status", "proposed")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: true })
      .limit(20),
    // Today's plan from the daily planner (if made in the last 20 hours).
    supabase
      .from("agent_plans")
      .select("summary,next_steps,created_at")
      .eq("user_id", user.id)
      .gte("created_at", dayAgo)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Things the agent added or did on its own this week (each can be undone).
    supabase
      .from("agent_actions")
      .select("id,tool,result,status,created_at")
      .eq("user_id", user.id)
      .in("status", ["executed", "undone"])
      .not("undo", "is", null)
      .neq("tool", "remember")
      .gte("created_at", weekAgo)
      .order("created_at", { ascending: false })
      .limit(8),
    supabase
      .from("tasks")
      .select("id,title,due_date")
      .eq("user_id", user.id)
      .neq("status", "done")
      .not("due_date", "is", null)
      .lte("due_date", soon)
      .order("due_date", { ascending: true })
      .limit(6),
    supabase
      .from("goals")
      .select("id,title,target_date,status")
      .eq("user_id", user.id)
      .not("target_date", "is", null)
      .lte("target_date", soon)
      .order("target_date", { ascending: true })
      .limit(4),
  ]);

  return NextResponse.json({
    insights: insights.data ?? [],
    log: log.data ?? [],
    setupNeeded: Boolean(log.error),
    profileEmpty,
    thread,
    plan: plan.data ?? null,
    recentAuto: (recentAuto.data ?? []).map((a) => ({
      id: a.id,
      tool: a.tool,
      detail: a.result ?? a.tool,
      undone: a.status === "undone",
      created_at: a.created_at,
    })),
    comingUp: [
      ...(dueTasks.data ?? []).map((t) => ({ kind: "task", id: t.id, title: t.title, date: t.due_date })),
      ...(dueGoals.data ?? [])
        .filter((g) => g.status !== "achieved" && g.status !== "completed")
        .map((g) => ({ kind: "goal", id: g.id, title: g.title, date: g.target_date })),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    pendingProposals: (pending.data ?? [])
      .filter((p) => p.proposal_id)
      .map((p) => ({ id: p.proposal_id, tool: p.tool, args: p.args, reason: p.reason ?? undefined })),
  });
}

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("dismiss_insight"), id: z.string().max(100) }),
  z.object({
    action: z.literal("log_dismissed"),
    proposalId: z.string().max(200).optional(),
    tool: z.string().max(60),
    args: z.record(z.string(), z.unknown()),
    reason: z.string().max(400).optional(),
  }),
]);

export async function POST(request: Request) {
  if (!hasSupabaseEnv()) return NextResponse.json({ ok: false });
  const parsed = postSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (parsed.data.action === "dismiss_insight") {
    const { error } = await supabase
      .from("agent_insights")
      .update({ status: "dismissed" })
      .eq("id", parsed.data.id)
      .eq("user_id", user.id);
    return NextResponse.json({ ok: !error });
  }

  // A saved suggestion is marked dismissed; otherwise log the dismissal.
  if (parsed.data.proposalId) {
    const { data } = await supabase
      .from("agent_actions")
      .update({ status: "dismissed", result: "Dismissed by student" })
      .eq("user_id", user.id)
      .eq("proposal_id", parsed.data.proposalId)
      .eq("status", "proposed")
      .select("id");
    if (data?.length) return NextResponse.json({ ok: true });
  }

  const { error } = await supabase.from("agent_actions").insert({
    user_id: user.id,
    tool: parsed.data.tool,
    args: parsed.data.args,
    reason: parsed.data.reason ?? null,
    status: "dismissed",
    result: "Dismissed by student",
  });
  return NextResponse.json({ ok: !error });
}
