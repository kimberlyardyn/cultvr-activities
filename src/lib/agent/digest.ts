import type { SupabaseClient } from "@supabase/supabase-js";

import { runAction } from "@/lib/agent/actions";
import { emitEvent } from "@/lib/agent/events";
import { env } from "@/lib/env";
import { getOpenAI } from "@/lib/openai";

/**
 * Conversation review ("digest"): after a conversation, pull out what the
 * student committed to and turn it into tasks automatically (with Undo),
 * offer vaguer ideas as suggestions, and remember durable facts.
 */

export type AutoItem = { id: string | null; tool: string; summary: string; detail: string };

const DIGEST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["commitments", "ideas", "memories"],
  properties: {
    commitments: {
      type: "array",
      description: "Things the student clearly said they WILL do, or explicitly agreed to do.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "due_date", "quote", "outside_chat", "already_done"],
        properties: {
          title: { type: "string", description: "Short action starting with a verb, e.g. 'Email Ms. Lee about a rec letter'." },
          outside_chat: {
            type: "boolean",
            description:
              "True only for something the student will do on their own, outside this chat. False for anything they'd send, paste, upload, tell or show the coach, and for a decision to keep or leave something as it is.",
          },
          already_done: {
            type: "boolean",
            description: "True if it was already done or saved during this conversation.",
          },
          due_date: {
            type: ["string", "null"],
            description: "YYYY-MM-DD if a time was stated or clearly implied, else null.",
          },
          quote: { type: "string", description: "The student's own words that show the commitment (short)." },
        },
      },
    },
    ideas: {
      type: "array",
      description: "Useful next steps or goals that came up but the student did NOT commit to.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "title", "due_date", "reason", "outside_chat"],
        properties: {
          kind: { type: "string", enum: ["task", "goal"] },
          outside_chat: {
            type: "boolean",
            description: "Same test as for commitments: true only for something the student would do on their own, outside this chat.",
          },
          title: { type: "string" },
          due_date: { type: ["string", "null"] },
          reason: { type: "string", description: "One sentence tied to the conversation." },
        },
      },
    },
    memories: {
      type: "array",
      description: "Durable facts about the student worth remembering (strengths, interests, worries, preferences).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["memory_type", "label", "summary"],
        properties: {
          memory_type: {
            type: "string",
            enum: ["theme", "strength", "gap", "activity_evidence", "essay_seed", "college_fit", "coaching_preference"],
          },
          label: { type: "string" },
          summary: { type: "string" },
        },
      },
    },
  },
} as const;

type DigestOutput = {
  commitments: Array<{
    title: string;
    due_date: string | null;
    quote: string;
    outside_chat: boolean;
    already_done: boolean;
  }>;
  ideas: Array<{ kind: "task" | "goal"; title: string; due_date: string | null; reason: string; outside_chat: boolean }>;
  memories: Array<{ memory_type: string; label: string; summary: string }>;
};

// Words that don't tell two tasks apart ("by Dec 30", "the", "my").
const FILLER = new Set([
  "the", "and", "for", "with", "about", "your", "my", "his", "her", "their", "from", "into", "this", "that",
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

function words(text: string) {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !FILLER.has(w) && !/^\d+$/.test(w)),
  );
}

// "supplement" and "supplemental", "essay" and "essays" count as the same word.
function sameWord(a: string, b: string) {
  return a === b || (a.length >= 6 && b.length >= 6 && a.slice(0, 6) === b.slice(0, 6));
}

/** Roughly the same task (so we don't add duplicates). */
export function similar(a: string, b: string) {
  const wa = [...words(a)];
  const wb = [...words(b)];
  if (!wa.length || !wb.length) return false;
  const shared = wa.filter((w) => wb.some((v) => sameWord(w, v))).length;
  return shared / Math.min(wa.length, wb.length) >= 0.6;
}

/**
 * Not a real to-do: something to hand the coach in this chat ("Paste
 * activities list", "Send the algebra problem"), or a decision to change
 * nothing ("Leave the volunteer entry as is"). Testing showed these slipping
 * through as auto-added tasks.
 */
export function isChatChore(title: string) {
  const t = title.trim();
  if (/\b(leave|keep)\b.*\bas (it )?is\b|^(don['’]t|do not|no need to|nothing)\b/i.test(t)) return true;
  if (/^(paste|upload|type|copy)\b/i.test(t)) return true;
  // Vague, or more data entry with the coach: "Think about one thing wanted
  // in a college", "Add the rest of the awards".
  if (/^(think about|consider|reflect on|keep in mind)\b/i.test(t)) return true;
  if (/^(add|enter|fill (in|out)|finish adding)\b.*\b(awards?|activit(y|ies)|profile|details|info)\b/i.test(t)) return true;
  // "Send/share/show…" is real only with someone or somewhere to send it.
  return (
    /^(send|share|give|show|tell|provide|describe|explain|list)\b/i.test(t) &&
    !/\b(e-?mail|text|teacher|counsel+or|mentor|coach (at|from)|mr|mrs|ms|dr|prof\w*|school|college|university|application|admissions|portal|form|recommend\w*|letter|parent|mom|dad|club|team|advisor|principal|boss|manager)\b/i.test(
      t,
    )
  );
}

function validDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;
}

export async function digestThread(
  supabase: SupabaseClient,
  userId: string,
  threadId: string,
): Promise<{ ok: boolean; added: AutoItem[]; suggested: number; skipped?: string }> {
  const { data: thread } = await supabase
    .from("agent_threads")
    .select("id,digested_at")
    .eq("id", threadId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!thread) return { ok: false, added: [], suggested: 0, skipped: "not found" };

  let query = supabase
    .from("agent_messages")
    .select("role,text,created_at")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(80);
  if (thread.digested_at) query = query.gt("created_at", thread.digested_at);
  const { data: messages } = await query;
  const fresh = (messages ?? []).filter((m) => m.role !== "result");
  if (fresh.filter((m) => m.role === "user").length < 2) {
    return { ok: true, added: [], suggested: 0, skipped: "not enough new conversation" };
  }

  const [tasksRes, pendingRes, goalsRes] = await Promise.all([
    supabase.from("tasks").select("id,title,due_date,status").eq("user_id", userId).neq("status", "done").limit(40),
    supabase.from("agent_actions").select("args").eq("user_id", userId).eq("status", "proposed").limit(30),
    supabase.from("goals").select("title").eq("user_id", userId).limit(40),
  ]);
  const openTasks = tasksRes.data ?? [];
  const pendingTitles = (pendingRes.data ?? [])
    .map((p) => (p.args as Record<string, unknown> | null)?.title)
    .filter((t): t is string => typeof t === "string");
  const existing = [
    ...openTasks.map((t) => t.title as string),
    ...pendingTitles,
    ...(goalsRes.data ?? []).map((g) => g.title as string),
  ];

  const today = new Date();
  const transcript = fresh
    .map((m) => `${m.role === "user" ? "Student" : "Coach"}: ${String(m.text).slice(0, 1500)}`)
    .join("\n");

  const response = await getOpenAI().responses.create({
    model: env.openaiModel,
    input: [
      {
        role: "system",
        content: `You review a conversation between a high school student and their college coach and pull out follow-ups for the student's plan. Today is ${today.toDateString()} (${today.toISOString().slice(0, 10)}).
- commitments: ONLY real things the student clearly said they will do on their own, outside this chat ("I'll…", "I'm going to…", "I need to… by Friday"), or explicitly agreed to do when the coach suggested it. Up to 5. Never include: something to send, paste, upload, tell or show the coach (e.g. "paste my activities", "send you the problem", "send more awards to save"); a decision to keep or leave something as it is; anything already done or saved during this conversation; hypotheticals; the coach's ideas the student didn't accept.
- due_date: turn stated times into dates ("by Friday" -> the coming Friday; "this weekend" -> the coming Sunday; "next week" -> next week's Friday; "before winter break" -> leave null unless clear). Otherwise null.
- ideas: up to 2 specific, clearly useful next steps or goals that came up but weren't committed to, with the same exclusions as commitments. Skip generic advice; an empty list is fine.
- memories: up to 3 durable facts about the student (not small talk).
- Never repeat anything already in the student's plan or already suggested (listed below). Return empty arrays if there's nothing.`,
      },
      {
        role: "user",
        content: `Already in the plan or suggested:\n${existing.map((t) => `- ${t}`).join("\n") || "- (nothing yet)"}\n\nConversation:\n${transcript}`,
      },
    ],
    text: { format: { type: "json_schema", name: "conversation_digest", schema: DIGEST_SCHEMA, strict: true } },
  });

  let out: DigestOutput;
  try {
    out = JSON.parse(response.output_text || "{}") as DigestOutput;
  } catch {
    return { ok: false, added: [], suggested: 0, skipped: "unreadable model output" };
  }

  const added: AutoItem[] = [];
  const seen = [...existing];
  const log = async (tool: string, args: Record<string, unknown>, detail: string, undo: unknown) => {
    const { data } = await supabase
      .from("agent_actions")
      .insert({ user_id: userId, tool, args, status: "executed", result: detail, source: "digest", undo })
      .select("id")
      .single();
    return (data?.id as string | undefined) ?? null;
  };

  // Commitments the student made become tasks right away (with Undo).
  for (const c of (out.commitments ?? []).slice(0, 5)) {
    const title = c.title?.trim();
    if (!title || title.length < 2 || seen.some((t) => similar(t, title))) continue;
    if (c.outside_chat === false || c.already_done || isChatChore(title)) continue;
    seen.push(title);
    const args = {
      title: title.slice(0, 160),
      due_date: validDate(c.due_date),
      reason: `You said: "${c.quote.slice(0, 160)}"`,
    };
    try {
      const outcome = await runAction(supabase, userId, "create_task", args, { source: "conversation", threadId });
      const id = await log("create_task", args, outcome.detail, outcome.undo ?? null);
      added.push({ id, tool: "create_task", summary: args.title, detail: `Added: ${args.title}` });
    } catch (e) {
      console.error("Digest task failed:", e);
    }
  }

  // Vaguer ideas wait for the student's OK.
  let suggested = 0;
  const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
  for (const idea of (out.ideas ?? []).slice(0, 2)) {
    const title = idea.title?.trim();
    if (!title || title.length < 2 || seen.some((t) => similar(t, title))) continue;
    if (idea.outside_chat === false || isChatChore(title)) continue;
    seen.push(title);
    const tool = idea.kind === "goal" ? "create_goal" : "create_task";
    const date = validDate(idea.due_date);
    const args =
      tool === "create_goal"
        ? { title: title.slice(0, 160), target_date: date, reason: idea.reason }
        : { title: title.slice(0, 160), due_date: date, reason: idea.reason };
    const { error } = await supabase.from("agent_actions").insert({
      user_id: userId,
      tool,
      args,
      reason: idea.reason,
      status: "proposed",
      source: "digest",
      proposal_id: `digest-${crypto.randomUUID()}`,
      expires_at: expires,
    });
    if (!error) suggested += 1;
  }

  // Durable facts go to memory (quietly; undoable from the log).
  for (const m of (out.memories ?? []).slice(0, 3)) {
    try {
      const args = { memory_type: m.memory_type, label: m.label.slice(0, 80), summary: m.summary.slice(0, 600) };
      const outcome = await runAction(supabase, userId, "remember", args);
      await log("remember", args, outcome.detail, outcome.undo ?? null);
    } catch (e) {
      console.error("Digest memory failed:", e);
    }
  }

  const lastAt = (messages ?? []).at(-1)?.created_at ?? new Date().toISOString();
  await supabase.from("agent_threads").update({ digested_at: lastAt }).eq("id", threadId).eq("user_id", userId);
  await emitEvent(supabase, userId, "conversation_digested", { added: added.length, suggested });
  return { ok: true, added, suggested };
}
