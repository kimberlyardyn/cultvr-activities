import type { SupabaseClient } from "@supabase/supabase-js";

import { milestonesFor } from "@/lib/agent/milestones";
import { listPlaybooks } from "@/lib/agent/playbooks";
import { env } from "@/lib/env";
import { getOpenAI } from "@/lib/openai";
import { buildStudentSessionContext, formatStudentContextForPrompt } from "@/lib/student-context";

/**
 * The daily planner ("brain"): looks at everything about a student and decides
 * what matters today — a short summary, up to 3 next steps, and occasionally a
 * suggestion to approve. Saved in agent_plans for the Agent's Today view.
 */

export type NextStep = {
  title: string;
  why: string;
  kind: "chat" | "task" | "session" | "open";
  prompt: string | null;
  tab: string | null;
  task_id: string | null;
};

export type Plan = { summary: string; next_steps: NextStep[]; created_at?: string };

const TABS = ["action-plan", "notes", "timeline", "discover", "sessions"] as const;

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "next_steps", "proposals"],
  properties: {
    summary: {
      type: "string",
      description: "One or two warm sentences to the student about today: what matters most and why.",
    },
    next_steps: {
      type: "array",
      description: "1-3 next steps, most important first.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "why", "kind", "prompt", "tab", "task_id"],
        properties: {
          title: { type: "string", description: "Short and specific, starting with a verb." },
          why: { type: "string", description: "One short sentence: why now." },
          kind: {
            type: "string",
            enum: ["chat", "task", "session", "open"],
            description:
              "chat: talk it through with the coach (give a prompt). task: an existing open task to do now (give its id). session: a guided session. open: a page in the app (give the tab).",
          },
          prompt: {
            type: ["string", "null"],
            description: "For chat: what the student would say to start, in first person.",
          },
          tab: { type: ["string", "null"], enum: [...TABS, null] },
          task_id: { type: ["string", "null"], description: "For task: the exact open task id." },
        },
      },
    },
    proposals: {
      type: "array",
      description: "0-2 new tasks or goals to suggest (the student approves them). Only if clearly useful and not already in the plan.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["tool", "title", "due_date", "reason"],
        properties: {
          tool: { type: "string", enum: ["create_task", "create_goal"] },
          title: { type: "string" },
          due_date: { type: ["string", "null"] },
          reason: { type: "string" },
        },
      },
    },
  },
} as const;

type PlanOutput = Plan & {
  proposals: Array<{ tool: "create_task" | "create_goal"; title: string; due_date: string | null; reason: string }>;
};

/** Added to the planner when the student has no activities saved. */
const NO_ACTIVITIES_PLAN_RULE = `
- This student has NO activities saved yet. Unless something urgent is due, include one next step about it (usually first or second): kind "chat", a title like "Start your activities list", a why that briefly says activities are a big part of their growth and one of the main ways colleges get to know them, and the prompt "I don't have any activities saved yet. Can you help me get started?" Keep it low-pressure; the student chooses how and when. Don't also propose a task or goal for it.`;

function validDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export async function runBrain(supabase: SupabaseClient, userId: string): Promise<Plan> {
  const startedAt = new Date().toISOString();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();

  const [context, events, actions, playbooks, tasksRes, goalsRes, pendingRes] = await Promise.all([
    buildStudentSessionContext(supabase, userId),
    supabase
      .from("agent_events")
      .select("kind,payload,created_at")
      .eq("user_id", userId)
      .is("processed_at", null)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("agent_actions")
      .select("tool,status,result,created_at")
      .eq("user_id", userId)
      .neq("tool", "web_search")
      .gte("created_at", weekAgo)
      .order("created_at", { ascending: false })
      .limit(20),
    listPlaybooks(supabase),
    supabase.from("tasks").select("id,title,due_date,status").eq("user_id", userId).neq("status", "done").limit(30),
    supabase.from("goals").select("id,title,target_date,status").eq("user_id", userId).limit(20),
    supabase.from("agent_actions").select("args").eq("user_id", userId).eq("status", "proposed").limit(30),
  ]);

  const today = new Date();
  const openTasks = tasksRes.data ?? [];
  const pendingTitles = (pendingRes.data ?? [])
    .map((p) => (p.args as Record<string, unknown> | null)?.title)
    .filter((t): t is string => typeof t === "string");

  const response = await getOpenAI().responses.create({
    model: env.openaiModel,
    input: [
      {
        role: "system",
        content: `You are the planning brain of Cultvr, a college-coaching app for high school students. Once a day you decide what matters most for this student today. Today is ${today.toDateString()}.
- Be specific to THIS student (their grade, goals, tasks, recent activity). Prefer finishing what's started over adding new things.
- next_steps: 1-3, most important first. Mix kinds when useful: an overdue or due-soon task (kind "task" with its id), something to talk through with the coach (kind "chat" with a first-person prompt), a guided session (kind "session"), or a page to open (kind "open" with the tab).
- Use the milestone calendar only where it fits their grade and situation; phrase dates as "typically".
- proposals: at most 2, never duplicating their plan or pending suggestions.
- Warm, encouraging, plain language. Never invent facts about the student.${
          context.activities.length ? "" : NO_ACTIVITIES_PLAN_RULE
        }${
          context.adminInstructions ? `\n\nProgram guidance to follow:\n${context.adminInstructions.slice(0, 6000)}` : ""
        }`,
      },
      {
        role: "user",
        content: [
          `Student context:\n${formatStudentContextForPrompt(context)}`,
          `Open tasks (id · title · due):\n${openTasks.map((t) => `- [${t.id}] ${t.title}${t.due_date ? ` · due ${t.due_date}` : ""}`).join("\n") || "- none"}`,
          `Goals:\n${(goalsRes.data ?? []).map((g) => `- ${g.title} (${g.status}${g.target_date ? `, by ${g.target_date}` : ""})`).join("\n") || "- none"}`,
          `Pending suggestions (don't repeat):\n${pendingTitles.map((t) => `- ${t}`).join("\n") || "- none"}`,
          `What happened recently:\n${(events.data ?? []).map((e) => `- ${e.kind} ${JSON.stringify(e.payload ?? {})} (${String(e.created_at).slice(0, 10)})`).join("\n") || "- nothing new"}`,
          `What the agent did this week:\n${(actions.data ?? []).map((a) => `- ${a.status}: ${a.result ?? a.tool}`).join("\n") || "- nothing"}`,
          `Milestone calendar for now:\n${milestonesFor(context.profile?.grade_level).map((m) => `- ${m}`).join("\n") || "- none"}`,
          `Coaching playbooks available: ${playbooks.map((p) => p.name).join(", ") || "none"}`,
        ].join("\n\n"),
      },
    ],
    text: { format: { type: "json_schema", name: "daily_plan", schema: PLAN_SCHEMA, strict: true } },
  });

  const out = JSON.parse(response.output_text || "{}") as PlanOutput;
  const openIds = new Set(openTasks.map((t) => t.id as string));
  const nextSteps = (out.next_steps ?? [])
    .slice(0, 3)
    .map((s) => ({
      ...s,
      // Keep references valid: unknown task ids or tabs fall back to a chat step.
      task_id: s.kind === "task" && s.task_id && openIds.has(s.task_id) ? s.task_id : null,
      tab: s.tab && (TABS as readonly string[]).includes(s.tab) ? s.tab : null,
    }))
    .map((s) =>
      (s.kind === "task" && !s.task_id) || (s.kind === "open" && !s.tab)
        ? { ...s, kind: "chat" as const, prompt: s.prompt ?? s.title }
        : s,
    );
  const plan: Plan = { summary: out.summary ?? "", next_steps: nextSteps };

  await supabase.from("agent_plans").upsert(
    {
      user_id: userId,
      plan_date: startedAt.slice(0, 10),
      summary: plan.summary,
      next_steps: plan.next_steps,
      created_at: startedAt,
    },
    { onConflict: "user_id,plan_date" },
  );

  const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const proposals = (out.proposals ?? [])
    .slice(0, 2)
    .filter((p) => p.title?.trim() && !pendingTitles.some((t) => t.toLowerCase() === p.title.trim().toLowerCase()));
  if (proposals.length) {
    await supabase.from("agent_actions").insert(
      proposals.map((p) => ({
        user_id: userId,
        tool: p.tool,
        args:
          p.tool === "create_goal"
            ? { title: p.title.slice(0, 160), target_date: validDate(p.due_date), reason: p.reason }
            : { title: p.title.slice(0, 160), due_date: validDate(p.due_date), reason: p.reason },
        reason: p.reason,
        status: "proposed",
        source: "brain",
        proposal_id: `brain-${crypto.randomUUID()}`,
        expires_at: expires,
      })),
    );
  }

  await supabase
    .from("agent_events")
    .update({ processed_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("processed_at", null)
    .lte("created_at", startedAt);

  return { ...plan, created_at: startedAt };
}
