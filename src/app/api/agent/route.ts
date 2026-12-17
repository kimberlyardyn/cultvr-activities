import { VOICE_LANGUAGE_RULES } from "@/lib/voice-input";
import { after, NextResponse } from "next/server";
import OpenAI from "openai";
import { z } from "zod";

import {
  ADAPTIVE_COACHING_RULES,
  ALREADY_NUDGED,
  LANGUAGE_RULES,
  NO_ACTIVITIES_HINT,
  PROFILE_SETUP_INSTRUCTIONS,
  WRAP_UP_INSTRUCTIONS,
  sessionModeInstructions,
} from "@/lib/agent/coaching";
import {
  asksToChange,
  asksToSave,
  claimsCard,
  duplicateOf,
  mentionsFocus,
  mentionsTime,
  sameAsProfile,
  schoolPlace,
  sharesAboutSelf,
  savedItems,
  saysDone,
  tidyCardArgs,
  talksGoals,
  timeSaidFor,
  trimActivityUpdate,
  type ExistingItem,
} from "@/lib/agent/card-guards";
import { studentLanguage } from "@/lib/agent/language";
import { routePlaybooks } from "@/lib/agent/playbook-router";
import {
  AGENT_TOOLS,
  cardProblem,
  dropBlankArgs,
  isAgentToolName,
  summarizeAction,
  toolArgSchemas,
} from "@/lib/agent/tools";
import {
  listPlaybooks,
  loadPlaybookContent,
  playbooksForSession,
  type PlaybookMeta,
} from "@/lib/agent/playbooks";
import { reserveSearches, type SearchReservation } from "@/lib/agent/search-usage";
import { runAction } from "@/lib/agent/actions";
import { emitEvent } from "@/lib/agent/events";
import { tierOf } from "@/lib/agent/policy";
import { appendMessages, ensureThread } from "@/lib/agent/threads";
import { indexWorkspaceForUser, isIndexStale, searchWorkspace } from "@/lib/agent/workspace-index";
import { env, hasOpenAIEnv, hasSupabaseEnv, isAdminEmail } from "@/lib/env";
import { getOpenAI } from "@/lib/openai";
import {
  buildStudentSessionContext,
  formatStudentContextForPrompt,
} from "@/lib/student-context";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

const MAX_STEPS = 4;
// Web searches cost extra, so each student gets this many per day.
const WEB_SEARCH_DAILY_LIMIT = 10;
// At most this many searches in one agent message.
const MAX_SEARCHES_PER_MESSAGE = 3;

/**
 * Today's date where the student is, and the school year it falls in, so the
 * agent can work out dates ("since 9th grade") and pick due dates.
 */
function studentToday(tzOffsetMinutes: number) {
  const local = new Date(Date.now() - tzOffsetMinutes * 60_000);
  const year = local.getUTCFullYear();
  const startYear = local.getUTCMonth() >= 7 ? year : year - 1;
  const day = local.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return `Today is ${day} (${local.toISOString().slice(0, 10)}). The school year is ${startYear}-${String(
    (startYear + 1) % 100,
  ).padStart(2, "0")}, which began in August ${startYear}. Graduating classes: 12th grade ${startYear + 1}, 11th ${startYear + 2}, 10th ${startYear + 3}, 9th ${startYear + 4}. Work out dates from this (e.g. an 11th grader's 9th grade began in August ${startYear - 2}).`;
}

/** Midnight in the student's time zone (offset from getTimezoneOffset()), as ISO. */
function startOfStudentDay(tzOffsetMinutes: number) {
  const local = new Date(Date.now() - tzOffsetMinutes * 60_000);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() + tzOffsetMinutes * 60_000).toISOString();
}

const requestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        // Long messages are shortened rather than rejected.
        content: z
          .string()
          .min(1)
          .max(20_000)
          .transform((text) => text.slice(0, 4000)),
      }),
    )
    .min(1)
    // Only the last 16 are used; the client sends recent ones, this is a backstop.
    .max(200),
  voice: z.boolean().optional(),
  // Student's clock (Date#getTimezoneOffset), so the daily search limit resets at their midnight.
  tzOffset: z.number().int().min(-840).max(840).optional(),
  // Guided Session mode: the session's label and its coaching script/focus.
  // Student chose "talk it through" to build an empty profile.
  onboarding: z.boolean().optional(),
  // Student pressed "Wrap up & save progress" (or is closing with unsaved progress).
  wrapUp: z.boolean().optional(),
  // Proposal cards on screen awaiting approval, so the student can approve
  // them by voice ("save the goal and the note").
  pending: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        summary: z.string().max(400),
        tool: z.string().max(40).optional(),
        args: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(20)
    .optional(),
  // Saved conversation to continue (optional; a new one is started if missing).
  threadId: z.string().uuid().optional(),
  // Playbooks already loaded earlier in this conversation (ids), kept loaded.
  activePlaybooks: z.array(z.string().max(80)).max(5).optional(),
  session: z
    .object({
      label: z.string().min(1).max(160),
      focus: z.string().max(600).optional(),
    })
    .optional(),
  // Live (speech-to-speech) voice: a separate realtime coach does the talking.
  // "observe": after each exchange, only propose/approve/revise cards and save
  // the turn. "consult": answer a lookup the realtime coach handed over.
  mode: z.enum(["observe", "consult"]).optional(),
});

/** Live voice: this agent works in the background while the realtime coach talks. */
const OBSERVE_INSTRUCTIONS = `

OBSERVER MODE: a separate live voice coach is talking with the student right now; its spoken replies appear in the conversation as assistant messages. You are NOT replying to the student, and any text you write is discarded. Your only job this turn is the save cards, based on the latest exchange:
- Propose cards (tool calls) for concrete things worth keeping that are not already saved or on screen, following the rules above for what to propose and when.
- If the student just asked to save cards on screen, call approve_pending_proposals; if they asked to change one, call revise_pending_proposal.
- Ignore every instruction above about what to say or ask next; the voice coach handles the conversation.
- If nothing new is worth saving, call no tools.`;

const CONSULT_INSTRUCTIONS = `

CONSULT MODE: a separate live voice coach is talking with the student and handed you the request in the last message because it needs a lookup: the web, the student's saved notes, past sessions, activities, goals or colleges, or a coaching playbook. Do the lookup, then write the answer for the coach to say out loud: 1-3 short spoken sentences with the key facts (names, one line each on why they fit, any deadline you found). No lists, markdown or links; links you found are shown on screen automatically. Propose cards only if the request asked to save something.`;

const VOICE_ADDENDUM = `

VOICE MODE: the student is talking to you out loud and your reply will be spoken aloud.
- Reply in 1-3 short, natural spoken sentences (under about 60 words). It is a conversation, not a report.
- No lists, markdown, symbols, links, or reading out dates digit by digit. If you looked something up, name the options briefly and say the links are on their screen.
- If you propose actions, do not read the details out; say something like "I've put a couple of suggestions on your screen — tap to save them, or just tell me which ones." The cards carry the details.
- End with one easy question or invitation so the student knows it's their turn.`;

const SYSTEM_PROMPT = `You are the Cultvr Agent — a proactive college-coaching agent that works alongside a high school student inside their Cultvr workspace.

You can see a summary of the student's workspace (profile, activities, awards, goals, tasks, deadlines, recent sessions). Use it to:
- Review what they have and name the 1-3 highest-leverage priorities right now.
- Look things up when you need specifics: call search_workspace to retrieve details from their notes, past sessions, activities, awards, goals and colleges before making claims about them.
- When a concrete, consequential change would genuinely help, PROPOSE it by calling the matching tool: create_goal, create_task, create_activity, update_activity (correct or improve an existing activity), add_college, remove_college (only when they ask to take one off their list), or create_note. You are proposing, never doing: every one of these is a suggestion the student must approve before anything is saved.
- Tie each proposal to something real in their workspace (a gap, a deadline, a recent activity), and include a one-sentence reason.

${ADAPTIVE_COACHING_RULES}

${LANGUAGE_RULES}

Rules:
- Never claim an action is done. Proposal tools only create cards awaiting the student's approval.
- Never say you changed, updated, saved, or removed anything unless you called the tool that does it in this turn. To change a card already on screen, call revise_pending_proposal.
- Propose at most 3 actions in a turn (except when wrapping up, or when the student pastes or lists several activities or awards to add: then one card per item), and never duplicate something that already exists or that the student already approved in this chat. When they correct or add to something already saved, propose the matching update card (update_activity, update_goal, update_profile) with only the changed fields.
- Before saying something isn't in their workspace, check the context and the lists below (activities, tasks, goals, colleges). If they ask for a change you have no tool for (e.g. deleting an activity, a task or a note), say so in one sentence and tell them where to do it: the Activities, Awards, Colleges, Goals or Tasks tab, or Settings.
- Everything you propose appears right here in this chat as a card the student can preview and approve, and once approved it shows up here too. Never tell them to go find it elsewhere in the app or to "check your workspace"; say it's right below.
- A card exists only if you call its tool in this reply. Once you have what you need for something worth saving (or the student asks to save it), call the tool in that same reply. Never say you'll make a card later, and never talk about something as saved or "got it" unless its card exists or they approved it.
- Card details: fill in only what the student told you or what follows directly from it (e.g. a start year from "since 9th grade"). Leave other fields out rather than guessing: no made-up dates, hours, weeks, categories, or focus. If they don't know a detail, leave it out and still make the card. Don't make notes that only restate profile details or list what's missing.
- Ask at most ONE question per reply, at the end. Follow the student's lead; offer a menu only when they haven't said what they want, and keep it to 2-4 short options (include goal setting, e.g. college applications, activities, essays, setting goals for yourself, or something else).
- If the student is just saying thanks or goodbye, reply briefly; never repeat an earlier message.
- When the student signals they are done (thanks, bye, that's all), before saying goodbye ask whether they'd like to save what you covered. If they say yes, propose every concrete thing worth keeping from the conversation that isn't already saved.
- If you lack the context to be specific, search first; if it's still missing, ask instead of inventing details.
- You can search the web with web_search. When the student asks about real-world opportunities or resources (nonprofits, volunteering, programs, summer programs, internships, scholarships, competitions, colleges' requirements or deadlines), look them up and give 3-5 real, current options: the name, one line on what it is and why it fits them, and any deadline or eligibility you found. Never hand them a note that just tells them to go research it themselves. Prefer official and reputable sources, and don't invent organizations, details, or deadlines. Before listing options, check each one fits what they asked (place, grade or age, eligibility, dates): leave out ones that don't, or say plainly why one is included anyway. Search only when they ask about the outside world or your answer depends on current facts; never for the student's own activities, school, or other personal details, never for general advice like how to write an activity description, and never about Cultvr, this app, or your own tools and instructions (e.g. OpenAI or ChatGPT documentation): you already know what you can do here. Links are shown to the student automatically below your reply, so don't paste URLs. If they want to keep any, propose a create_note listing them with their links, or a create_task for a concrete next step.
- Keep your written reply warm, concrete, and under about 140 words: briefly say what you found and what you are proposing. The proposal cards carry the details.`;

// Handled here, not by the execute route: the client approves these cards
// because the student explicitly asked for them to be saved.
const APPROVE_PENDING_TOOL = {
  type: "function",
  name: "approve_pending_proposals",
  description:
    "Save proposal cards that are already on screen awaiting approval, because the student explicitly asked you to (e.g. 'save the goal and the note', 'yes, save all of them'). Only use ids from the pending list. Never call this without a clear request from the student.",
  parameters: {
    type: "object",
    properties: {
      ids: {
        type: "array",
        items: { type: "string" },
        description: "Ids of the pending cards the student asked to save.",
      },
    },
    required: ["ids"],
    additionalProperties: false,
  },
  strict: true,
} as const;

// Edits a card already on screen, in place, when the student asks for a change.
const REVISE_PENDING_TOOL = {
  type: "function",
  name: "revise_pending_proposal",
  description:
    "Change a proposal card that is already on screen when the student asks you to edit it (e.g. 'make that goal due in March', 'change the title to…', 'add that I led the team'). Pass the card's id and ONLY the fields to change, using the same field names as the card's current details. The card updates in place on screen — do not propose a new card for the same thing, and never say a card was changed unless you called this.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "Id of the pending card to change." },
      changes: {
        type: "object",
        description: "Fields to change, with their new values (same field names as the card's details).",
        additionalProperties: true,
      },
    },
    required: ["id", "changes"],
  },
} as const;

type Source = { url: string; title: string };

const CARD_RETRY = `Check your reply before it's sent: no card was made this turn (a card exists only when you call its tool), but your reply says a card is ready, or the student asked to save something. If they described something concrete worth saving that isn't already saved or on screen, call the matching tool now, using only details they gave. Otherwise, rewrite your reply so it doesn't say a card is ready or saved: ask for the one missing detail, or, if it's already saved (see their "(I approved these…" messages or their workspace), say so. Then give your final reply to the student.`;

const CHANGE_RETRY = `Check your reply before it's sent: the student asked you to fix or change something, and no card was made or changed this turn (a card exists only when you call its tool). If it's a card on screen, call revise_pending_proposal. If it's saved in their workspace and you have a tool for it (update_activity, update_goal, update_profile, remove_college), call it now with only the fields they asked to change. Otherwise, rewrite your reply so it doesn't say anything was changed or proposed: say plainly what you can't change here and where in the app they can. Then give your final reply to the student.`;

const PROFILE_RETRY = `Check your reply before it's sent: the student just shared interests or background, and no profile card has them. If any of it isn't already on their profile, call update_profile now with only what they said (interests as a short list; background in their words), then give your reply, mentioning the card in a few words. If it's all already saved, send your reply as it is.`;

const REPEAT_RETRY = `Check your reply before it's sent: it repeats your previous message word for word. Reply to what the student just said instead, briefly and without repeating yourself.`;

/**
 * Live voice: the coach's reply arrives with any looked-up links appended as
 * "(Sources: Title — url; …)". Split them back out, to save as links.
 */
function splitSources(text: string) {
  const sources: Source[] = [];
  const clean = text.replace(/\n\(Sources: ([^\n]*)\)/g, (_, list: string) => {
    for (const part of list.split("; ")) {
      const i = part.lastIndexOf(" — ");
      const url = i > 0 ? part.slice(i + 3).trim() : "";
      if (/^https?:\/\//.test(url)) sources.push({ title: part.slice(0, i).trim() || url, url });
    }
    return "";
  });
  return { text: clean.trim(), sources };
}

/** Web sources the model cited in this response. */
function citedSources(response: OpenAI.Responses.Response): Source[] {
  const out: Source[] = [];
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content) {
      if (part.type !== "output_text") continue;
      for (const a of part.annotations ?? []) {
        if (a.type === "url_citation") out.push({ url: a.url, title: a.title || a.url });
      }
    }
  }
  return out;
}

/** The URL without utm_* tracking parameters (unchanged if it can't be parsed). */
function withoutTracking(url: string) {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) if (key.startsWith("utm_")) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url;
  }
}

/** Inline citation markdown reads badly as plain text (and when spoken);
 *  sources are shown separately, so keep just the words. */
function stripLinks(text: string) {
  return text
    .replace(/\s*\(\[[^\]]*\]\(https?:\/\/[^)\s]+\)\)/g, "")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** The model's final reply text. If it wrote more than one draft in a single
 *  response, keep only the last one instead of joining them together. */
function replyText(response: OpenAI.Responses.Response) {
  let text = "";
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    const part = item.content
      .map((c) => (c.type === "output_text" ? c.text : ""))
      .join("")
      .trim();
    if (part) text = part;
  }
  return text || (response.output_text ?? "").trim();
}

type Proposal = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  reason?: string;
};

type ToolOutput = { type: "function_call_output"; call_id: string; output: string };

/** What the model is told when a card repeats something already in the workspace. */
function alreadyInWorkspace(item: ExistingItem) {
  const where: Record<string, string> = {
    create_task: `it's already an open task: "${item.title}" [${item.id}]. Don't make a new one; refer to that task (if they finished it, use its id with complete_task)`,
    create_goal: `it's already one of their goals: "${item.title}" [${item.id}]. To change it, use update_goal with that id`,
    create_activity: `it's already on their activities: "${item.title}" [${item.id}]. To change it, use update_activity with that id and only the fields that change`,
    create_award: `it's already on their awards: "${item.title}"`,
    add_college: `it's already on their college list: "${item.title}"`,
  };
  return `Skipped (internal; don't mention it to the student): ${where[item.tool] ?? "they already have this"}. Don't say a new card is ready.`;
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function POST(request: Request) {
  if (!hasOpenAIEnv()) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured." },
      { status: 200 },
    );
  }

  const startedAt = performance.now();
  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid agent payload." }, { status: 400 });
  }

  let context = "No saved workspace context yet.";
  let adminInstructions = "";
  let editableIndex = "";
  let tasksIndex = "";
  let goalsIndex = "";
  let collegesIndex = "";
  let noActivities = false;
  // What's already in their workspace, so a card never adds it twice.
  let existingItems: ExistingItem[] = [];
  let activityNames: string[] = [];
  let collegeIds = new Set<string>();
  // Their saved profile details, so a profile card never just repeats them.
  let currentProfile: Record<string, unknown> = {};
  // Each goal's status and date, so a goal card always changes something.
  let goalStates = new Map<string, { status: string; target_date: string | null }>();
  // Activities an update card can point at, with their saved details.
  let activityIds = new Set<string>();
  let activitiesById = new Map<string, Record<string, unknown>>();
  let supabase: Awaited<ReturnType<typeof createClient>> | null = null;
  let userId: string | null = null;
  let isAdmin = false;
  // Started early so it loads alongside the student's context.
  let playbooksPromise: Promise<PlaybookMeta[]> = Promise.resolve([]);

  // The latest exchange: the student's last message and the coach line before it.
  const turns = parsed.data.messages;
  let lastStudent = -1;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].role === "user" && !turns[i].content.startsWith("(I approved these")) {
      lastStudent = i;
      break;
    }
  }
  const latestExchange =
    lastStudent >= 0
      ? {
          student: turns[lastStudent].content,
          coach: turns
            .slice(0, lastStudent)
            .reverse()
            .find((m) => m.role === "assistant")?.content,
        }
      : null;
  // Which counselor playbooks fit this exchange (runs while the context loads).
  let playbookRoute: Promise<string[]> = Promise.resolve([]);
  const startPlaybookRoute = (list: Promise<PlaybookMeta[]>) =>
    latestExchange && !parsed.data.wrapUp
      ? list.then((all) =>
          routePlaybooks(getOpenAI(), env.openaiModel, all, latestExchange, parsed.data.activePlaybooks ?? []),
        )
      : Promise.resolve<string[]>([]);

  if (hasSupabaseEnv()) {
    supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    // Independent lookups run together to keep voice replies quick.
    playbooksPromise = listPlaybooks(supabase);
    playbookRoute = startPlaybookRoute(playbooksPromise);
    const [limited, studentContext] = await Promise.all([
      rateLimit(user.id, "agent"),
      buildStudentSessionContext(supabase, user.id),
    ]);
    if (limited) return limited;
    userId = user.id;
    isAdmin = isAdminEmail(user.email);

    context = formatStudentContextForPrompt(studentContext) || context;
    adminInstructions = studentContext.adminInstructions;
    noActivities = !studentContext.activities.length;
    currentProfile = studentContext.profile ?? {};
    goalStates = new Map(studentContext.goals.map((g) => [g.id, { status: g.status, target_date: g.target_date }]));
    activityIds = new Set(studentContext.activities.map((a) => a.id));
    activityNames = studentContext.activities.map((a) => a.name);
    activitiesById = new Map(studentContext.activities.map((a) => [a.id, a as unknown as Record<string, unknown>]));
    collegeIds = new Set(studentContext.collegeList.map((c) => c.id));
    existingItems = [
      ...studentContext.tasks
        .filter((t) => t.status !== "done")
        .map((t) => ({ tool: "create_task", title: t.title, id: t.id })),
      ...studentContext.goals
        .filter((g) => g.status !== "achieved")
        .map((g) => ({ tool: "create_goal", title: g.title, id: g.id })),
      ...studentContext.activities.map((a) => ({ tool: "create_activity", title: a.name, id: a.id })),
      ...studentContext.awards.map((a) => ({ tool: "create_award", title: a.name, id: a.id })),
      ...studentContext.collegeList.map((c) => ({ tool: "add_college", title: c.name, id: c.id })),
    ];
    collegesIndex = studentContext.collegeList
      .slice(0, 40)
      .map((c) => `- [${c.id}] ${c.name}${c.status ? ` (${c.status})` : ""}`)
      .join("\n");
    tasksIndex = studentContext.tasks
      .filter((t) => t.status !== "done")
      .slice(0, 15)
      .map((t) => `- [${t.id}] ${t.title}${t.due_date ? ` (due ${t.due_date})` : ""}`)
      .join("\n");
    goalsIndex = studentContext.goals
      .slice(0, 15)
      .map((g) => `- [${g.id}] ${g.title} (${g.status}${g.target_date ? `, by ${g.target_date}` : ""})`)
      .join("\n");
    editableIndex = studentContext.activities
      .slice(0, 20)
      .map(
        (activity) =>
          `- [${activity.id}] ${activity.name}${activity.role ? ` · role: ${activity.role}` : ""}${
            activity.impact ? ` — impact: ${activity.impact}` : " — no impact statement yet"
          }`,
      )
      .join("\n");

    // Event-driven background work: keep the RAG index fresh without making
    // the student wait. Runs after the response is sent.
    const client = supabase;
    const uid = user.id;
    after(async () => {
      try {
        if (await isIndexStale(client, uid)) await indexWorkspaceForUser(client, uid);
      } catch (error) {
        console.error("Agent reindex failed:", error);
      }
    });
  }

  const conversation = parsed.data.messages
    .slice(-16)
    .map((message) => `${message.role}: ${message.content}`)
    .join("\n");

  const openai = getOpenAI();
  const pending = parsed.data.pending ?? [];
  // What the student saved during this conversation (cards never repeat these).
  const savedSoFar = savedItems(parsed.data.messages);
  // The empty-activities nudge comes up once, and not while they're adding some.
  const activitiesNudged = parsed.data.messages.some(
    (m) =>
      m.role === "assistant" &&
      /\bactivit(y|ies)\b[^?!]{0,80}\bempty\b|no activities (saved|yet)|(don['’]t|do not) have any activities/i.test(m.content),
  );
  // Everything the student typed, and whether they just tapped to save cards
  // (then "save it" means what they just saved).
  const studentTexts = parsed.data.messages
    .filter((m) => m.role === "user" && !m.content.startsWith("(I approved these"))
    .map((m) => m.content);
  // Reply in the language the student writes in (checked here, since the
  // model kept answering a Spanish-writing student in English).
  const language = parsed.data.voice ? "English" : studentLanguage(studentTexts);
  const languageNote =
    language && language !== "English"
      ? `\n\nLANGUAGE: the student is writing in ${language}. Reply in ${language} (keep it natural and simple) until they ask for another language or write to you in another one. Write task, goal and note text on cards in ${language} too; activity and award descriptions stay in English, since applications are in English, unless they ask otherwise.`
      : "";
  // Profile setup: they named their school's city, so it's where they live.
  const place = parsed.data.onboarding ? schoolPlace(latestExchange?.student ?? "") : null;
  const placeNote =
    place && !currentProfile.location
      ? `\n\nThe student just said their school is in "${place}". Use that as where they live (add the state if it's obvious, e.g. "Chicago, IL"): put it on the profile card now, and don't ask or confirm where they live.`
      : "";
  // They pasted or typed a list (one card per item is fine then).
  const listedItems =
    (latestExchange?.student ?? "").split("\n").filter((line) => line.trim()).length >= 3;
  const lastAssistant = parsed.data.messages.map((m) => m.role).lastIndexOf("assistant");
  const justSavedText = parsed.data.messages
    .slice(lastAssistant + 1)
    .filter((m) => m.role === "user" && m.content.startsWith("(I approved these"))
    .map((m) => m.content.replace(/^\(I approved these and they're saved: /, "").replace(/\)$/, ""))
    .join("; ");
  const justSaved = Boolean(justSavedText);
  // Profile setup: task cards only when they're heading off or ask for a reminder.
  const leaving = /\b(hurry|gotta go|got to go|have to go|need to go|leaving|stop|later|bye|no time|busy|remind|reminder|task)\b/i.test(
    latestExchange?.student ?? "",
  );
  // During profile setup the web is searched only when they ask about the outside world.
  const searchAllowed =
    !parsed.data.onboarding ||
    /\b(find (me |us )?(some|any|a few|real|good|programs?|options?|opportunit)|look (it |that |this |them )?up|search|google|programs?|internships?|scholarships?|competitions?|camps?|deadlines?|requirements?|opportunit(y|ies)|nonprofits?)\b/i.test(
      latestExchange?.student ?? "",
    );
  const addingActivities =
    pending.some((p) => p.tool === "create_activity") || savedSoFar.some((s) => s.tool === "create_activity");
  const pendingIds = new Set(pending.map((p) => p.id));
  // Coaching playbooks: the agent sees the catalog and loads full text only when
  // the conversation calls for it. Ones already in use stay loaded, and a guided
  // session preloads the playbooks attached to it.
  const playbooks: PlaybookMeta[] = await playbooksPromise;
  const playbookById = new Map(playbooks.map((p) => [p.id, p]));
  const preloadIds = [
    ...playbooksForSession(playbooks, parsed.data.session?.label).map((p) => p.id),
    ...(parsed.data.activePlaybooks ?? []).filter((id) => playbookById.has(id)),
    // Picked for this exchange; listed last so they're kept.
    ...(await playbookRoute).filter((id) => playbookById.has(id)),
  ]
    .filter((id, i, all) => all.indexOf(id) === i)
    .slice(-3);
  // Load preloaded playbooks and reserve today's web searches at the same time.
  const [preloaded, reservation] = await Promise.all([
    supabase ? loadPlaybookContent(supabase, preloadIds) : Promise.resolve([]),
    supabase && userId && parsed.data.mode !== "observe" && searchAllowed
      ? reserveSearches(
          supabase,
          userId,
          startOfStudentDay(parsed.data.tzOffset ?? 0),
          WEB_SEARCH_DAILY_LIMIT,
          MAX_SEARCHES_PER_MESSAGE,
        )
      : Promise.resolve<SearchReservation>({
          left: WEB_SEARCH_DAILY_LIMIT,
          // Observing only proposes cards; it never searches the web.
          budget: parsed.data.mode === "observe" || !searchAllowed ? 0 : MAX_SEARCHES_PER_MESSAGE,
          settle: async () => {},
        }),
  ]);
  const loadedIds = new Set(preloaded.map((p) => p.id));
  const usedPlaybooks = new Set<string>(loadedIds);
  const unloaded = playbooks.filter((p) => !loadedIds.has(p.id));
  const playbookBlock =
    (preloaded.length
      ? `\n\nCOACHING PLAYBOOKS IN USE (follow them for this topic; they're from the program's counselors):${preloaded
          .map((p) => `\n\n=== ${playbookById.get(p.id)?.name ?? "Playbook"} ===\n${p.content}`)
          .join("")}`
      : "") +
    (unloaded.length
      ? `\n\nOther coaching playbooks you can load with load_playbook. Load one as soon as the conversation is about its topic (before giving substantive advice on it), and follow it once loaded:\n${unloaded
          .map((p) => `- ${p.name}${p.useWhen ? `: ${p.useWhen}` : ""}`)
          .join("\n")}`
      : "");
  const loadPlaybookTool = unloaded.length
    ? ({
        type: "function",
        name: "load_playbook",
        description:
          "Load the full text of a coaching playbook written by the program's counselors, when the conversation is about its topic. Follow it once loaded. Don't mention playbooks to the student.",
        parameters: {
          type: "object",
          properties: { name: { type: "string", enum: [...new Set(unloaded.map((p) => p.name))] } },
          required: ["name"],
          additionalProperties: false,
        },
        strict: true,
      } as unknown as OpenAI.Responses.Tool)
    : null;

  const tools = [
    ...(AGENT_TOOLS as unknown as OpenAI.Responses.Tool[]),
    ...(loadPlaybookTool ? [loadPlaybookTool] : []),
    ...(pending.length
      ? [
          APPROVE_PENDING_TOOL as unknown as OpenAI.Responses.Tool,
          REVISE_PENDING_TOOL as unknown as OpenAI.Responses.Tool,
        ]
      : []),
  ];
  // Daily web-search allowance (reserved above, alongside the playbooks). This
  // message's share is reserved up front so a parallel request (another tab)
  // already sees it; unused searches are released after the reply.
  const searchesLeft = reservation.left;
  let searchBudget = reservation.budget;
  // Web search is offered only while this message's reserved searches remain.
  const searchOptions = () =>
    searchBudget > 0
      ? {
          tools: [...tools, { type: "web_search" } as OpenAI.Responses.Tool],
          max_tool_calls: searchBudget,
        }
      : { tools };
  // Release the reservation if the model call fails.
  const createResponse = async (params: OpenAI.Responses.ResponseCreateParamsNonStreaming) => {
    try {
      return await openai.responses.create(params);
    } catch (error) {
      await reservation.settle([]);
      throw error;
    }
  };
  const searchNote = !searchAllowed
    ? ""
    : reservation.budget > 0
      ? `\n\nWeb searches left today: ${searchesLeft} of ${WEB_SEARCH_DAILY_LIMIT}. Search only when the question really needs current, real-world information, and cover related lookups in one search.`
      : searchesLeft > 0
        ? `\n\nWeb search is unavailable right now. If the student asks you to look something up, say you can't search at the moment; you may mention well-known options from general knowledge, clearly saying they aren't freshly checked, and never invent details or deadlines.`
        : `\n\nWEB SEARCH LIMIT: the student has used all ${WEB_SEARCH_DAILY_LIMIT} web searches for today, so you can't search the web right now. If they ask you to look something up, say you've reached today's limit of ${WEB_SEARCH_DAILY_LIMIT} searches and can search again tomorrow. You may mention well-known options from general knowledge, clearly saying they aren't freshly checked, and never invent details or deadlines.`;
  const pendingBlock = pending.length
    ? `\n\nProposal cards on screen awaiting the student's approval (they can tap them, or ask you to save them — then call approve_pending_proposals; or ask you to change one — then call revise_pending_proposal; don't propose these again):\n${pending.map((p) => `- [${p.id}] ${p.summary}${p.args ? `\n  current details: ${JSON.stringify(p.args).slice(0, 1200)}` : ""}`).join("\n")}`
    : "";

  const contextReadyAt = performance.now();
  let response = await createResponse({
    model: env.openaiModel,
    tool_choice: "auto",
    ...searchOptions(),
    input: [
      {
        role: "system",
        content:
          (parsed.data.voice ? SYSTEM_PROMPT.replace(LANGUAGE_RULES, VOICE_LANGUAGE_RULES) : SYSTEM_PROMPT) +
          (parsed.data.session
            ? sessionModeInstructions(parsed.data.session.label, parsed.data.session.focus)
            : "") +
          (parsed.data.wrapUp ? WRAP_UP_INSTRUCTIONS : "") +
          (parsed.data.onboarding
            ? PROFILE_SETUP_INSTRUCTIONS
            : noActivities && !parsed.data.session && !activitiesNudged && !addingActivities
              ? NO_ACTIVITIES_HINT
              : noActivities && activitiesNudged && !addingActivities
                ? ALREADY_NUDGED
                : "") +
          (parsed.data.voice ? VOICE_ADDENDUM : "") +
          languageNote +
          placeNote +
          (parsed.data.mode === "observe" ? OBSERVE_INSTRUCTIONS : "") +
          (parsed.data.mode === "consult" ? CONSULT_INSTRUCTIONS : "") +
          (parsed.data.mode === "observe" ? "" : searchNote) +
          (justSaved
            ? `\n\nThe student just tapped to save: ${justSavedText.slice(0, 600)}. If they now ask you to save "it" or "that", tell them it's saved; don't offer it again.`
            : "") +
          (adminInstructions
            ? `\n\nAdministrator guidance you must follow:\n${adminInstructions}`
            : "") +
          playbookBlock,
      },
      {
        role: "user",
        content:
          `${studentToday(parsed.data.tzOffset ?? 0)}\n\n` +
          `Student workspace context:\n${context}\n\n` +
          `Activities you can improve with update_activity (use the exact id in brackets):\n${editableIndex || "none yet"}\n\n` +
          `Open tasks (use the exact id with complete_task):\n${tasksIndex || "none"}\n\n` +
          `Goals (use the exact id with update_goal):\n${goalsIndex || "none"}\n\n` +
          `College list (use the exact id with remove_college):\n${collegesIndex || "none"}\n\n` +
          `Conversation so far:\n${conversation}` +
          pendingBlock,
      },
    ],
  });

  const proposals: Proposal[] = [];
  const seen = new Set<string>();
  const trace: string[] = [];
  const approveIds: string[] = [];
  // Small, reversible actions the agent took itself this turn (with Undo).
  const autoActions: Array<{ id: string | null; tool: string; summary: string; detail: string }> = [];
  // Revised cards: the latest full args per card id.
  const revised = new Map<string, Record<string, unknown>>();
  let message = replyText(response);
  const sources = new Map<string, Source>();
  const searchQueries: string[] = [];
  const noteSearches = (r: OpenAI.Responses.Response) => {
    for (const item of r.output ?? []) {
      if (item.type !== "web_search_call") continue;
      const action = (item as { action?: { type?: string; query?: string } }).action;
      const query = action?.type === "search" && action.query ? action.query : "";
      trace.push(query ? `Searched the web: ${query}` : "Searched the web");
      searchQueries.push(query);
      searchBudget = Math.max(0, searchBudget - 1);
    }
    for (const src of citedSources(r)) {
      // Drop tracking params so the same page isn't listed twice.
      const key = withoutTracking(src.url);
      if (!sources.has(key)) sources.set(key, { ...src, url: key });
    }
  };
  noteSearches(response);

  // Safety net: the reply says a card is ready, or the student asked to save
  // something, yet no card was made (seen with simulated students). The model
  // gets one retry to make the card or fix its reply.
  let retriedCards = false;
  const sameText = (a = "", b = "") => {
    const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return Boolean(norm(a)) && norm(a) === norm(b);
  };
  const repeatsLast = () => sameText(message, latestExchange?.coach);
  // Profile setup: they shared interests or background, but no profile card has them.
  const missedProfile = () =>
    Boolean(parsed.data.onboarding) &&
    !justSaved &&
    !proposals.length &&
    !asksToSave(latestExchange?.student ?? "") &&
    !revised.size &&
    sharesAboutSelf(latestExchange?.student ?? "") &&
    !pending.some((p) => p.tool === "update_profile" && (p.args?.interests || p.args?.background));
  // They asked to fix or change something, and nothing was changed.
  const changeMissed = () =>
    parsed.data.mode !== "consult" &&
    !proposals.length &&
    !revised.size &&
    !approveIds.length &&
    !justSaved &&
    Boolean(latestExchange && asksToChange(latestExchange.student));
  const needsCardRetry = () =>
    parsed.data.mode !== "consult" &&
    !proposals.length &&
    !revised.size &&
    !approveIds.length &&
    (claimsCard(message) ||
      (!pending.length && !justSaved && Boolean(latestExchange && asksToSave(latestExchange.student))));

  // Orchestration loop: execute read tools, collect write proposals, and feed
  // every tool result back until the model answers in plain text.
  for (let step = 0; step < MAX_STEPS; step++) {
    const outputs: ToolOutput[] = [];
    // Activities named on this step's other cards (a date said about one isn't about the others).
    const stepActivityNames = (response.output ?? []).flatMap((item) =>
      item.type === "function_call" && item.name === "create_activity"
        ? [String(parseArgs(item.arguments).name ?? "")]
        : [],
    );

    for (const item of response.output ?? []) {
      if (item.type !== "function_call") continue;
      const args = parseArgs(item.arguments);
      let output: string;

      if (item.name === "search_workspace") {
        const query = typeof args.query === "string" ? args.query : "";
        trace.push(`Searched workspace: ${query}`);
        output =
          supabase && userId
            ? await searchWorkspace(supabase, userId, query)
            : "Workspace search is unavailable right now.";
      } else if (item.name === "load_playbook") {
        const name = typeof args.name === "string" ? args.name : "";
        const meta = playbooks.find((p) => p.name === name);
        if (!meta || !supabase) {
          output = "That playbook isn't available.";
        } else if (usedPlaybooks.has(meta.id)) {
          output = "Already loaded above; follow it.";
        } else {
          const [loaded] = await loadPlaybookContent(supabase, [meta.id]);
          usedPlaybooks.add(meta.id);
          output = loaded?.content
            ? `PLAYBOOK "${meta.name}" (follow it for this topic; don't mention it to the student):\n${loaded.content}`
            : "That playbook is empty.";
        }
      } else if (item.name === "revise_pending_proposal") {
        const id = typeof args.id === "string" ? args.id : "";
        const card = pending.find((p) => p.id === id);
        const changes =
          args.changes && typeof args.changes === "object" ? (args.changes as Record<string, unknown>) : null;
        if (!card || !card.tool || !isAgentToolName(card.tool) || !changes) {
          output = "That card isn't on screen. Ask the student which card they mean.";
        } else {
          const merged = dropBlankArgs({ ...(revised.get(id) ?? card.args ?? {}), ...changes });
          const check = toolArgSchemas[card.tool].safeParse(merged);
          if (check.success) {
            revised.set(id, merged);
            trace.push(`Updated card: ${summarizeAction(card.tool, merged)}`);
            output = `Card updated on screen: ${summarizeAction(card.tool, merged)}. Tell the student briefly what changed; it still needs their approval.`;
          } else {
            output = `Couldn't apply that change: ${check.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")}. Fix the fields and try again, or ask the student.`;
          }
        }
      } else if (item.name === "approve_pending_proposals") {
        const ids = Array.isArray(args.ids) ? args.ids.filter((id): id is string => typeof id === "string") : [];
        for (const id of ids) if (pendingIds.has(id) && !approveIds.includes(id)) approveIds.push(id);
        output = approveIds.length
          ? `Saving ${approveIds.length} card(s) now. Confirm briefly that they're being saved.`
          : "None of those ids are pending. Ask the student which card they mean.";
      } else if (item.name === "complete_task" && !saysDone(latestExchange?.student ?? "")) {
        // Seen with simulated students: tasks marked done that the student never mentioned.
        output =
          "Skipped (internal; don't mention it to the student): they haven't said they finished this task. Only mark a task done when they tell you it's finished.";
      } else if (isAgentToolName(item.name) && tierOf(item.name) === "auto") {
        // Low-risk and reversible: do it now, log it with an undo recipe.
        if (!supabase || !userId) {
          output = "That isn't available right now.";
        } else {
          try {
            const outcome = await runAction(supabase, userId, item.name, args);
            const { data: logged } = await supabase
              .from("agent_actions")
              .insert({
                user_id: userId,
                tool: item.name,
                args,
                reason: typeof args.reason === "string" ? args.reason : null,
                status: "executed",
                result: outcome.detail,
                source: "chat",
                undo: outcome.undo ?? null,
              })
              .select("id")
              .single();
            autoActions.push({
              id: (logged?.id as string | undefined) ?? null,
              tool: item.name,
              summary: summarizeAction(item.name, args),
              detail: outcome.detail,
            });
            if (item.name === "complete_task") {
              await emitEvent(supabase, userId, "task_completed", { title: outcome.detail });
            }
            output =
              item.name === "remember"
                ? "Saved to memory. Don't mention it unless relevant."
                : `Done: ${outcome.detail}. Mention it in a few words; the student can undo it.`;
          } catch (e) {
            output = `Couldn't do that: ${e instanceof Error ? e.message : "error"}.`;
          }
        }
      } else if (isAgentToolName(item.name)) {
        // Drop blank fields, and details the student never gave (the model
        // tends to fill these in). Dates count only for the activity they were
        // said about.
        const filled = dropBlankArgs(args);
        const activityName =
          item.name === "create_activity"
            ? String(filled.name ?? "")
            : item.name === "update_activity"
              ? String(filled.activity_name ?? "")
              : "";
        const tidied = tidyCardArgs(item.name, filled, {
          focusSaid: mentionsFocus(studentTexts),
          timeSaid: activityName
            ? timeSaidFor(activityName, studentTexts, [...activityNames, ...stepActivityNames])
            : studentTexts.some(mentionsTime),
        });
        // An activity update keeps only what the student actually changed.
        const cardArgs =
          item.name === "update_activity"
            ? trimActivityUpdate(tidied, activitiesById.get(String(tidied.activity_id ?? "")), studentTexts)
            : tidied;
        const key = `${item.name}:${JSON.stringify(cardArgs)}`;
        const duplicate =
          item.name === "update_profile" && sameAsProfile(cardArgs, currentProfile)
            ? "saved"
            : duplicateOf(item.name, cardArgs, savedSoFar, [...pending, ...proposals], existingItems);
        const goal = item.name === "update_goal" ? goalStates.get(String(cardArgs.goal_id ?? "")) : undefined;
        const changesNothing =
          goal &&
          !cardArgs.new_title &&
          (!cardArgs.status || cardArgs.status === goal.status) &&
          (!cardArgs.target_date || cardArgs.target_date === goal.target_date);
        // Profile setup: no task cards unless they're heading off, and no
        // goal cards unless they brought up something they want to achieve.
        const setupFiller =
          parsed.data.onboarding &&
          ((item.name === "create_task" && !leaving) || (item.name === "create_goal" && !talksGoals(studentTexts)));
        const unknownTarget =
          (item.name === "update_activity" && !activityIds.has(String(cardArgs.activity_id ?? ""))) ||
          (item.name === "update_goal" && !goalStates.has(String(cardArgs.goal_id ?? ""))) ||
          (item.name === "remove_college" && !collegeIds.has(String(cardArgs.college_id ?? "")));
        // Checked before it's shown, so the student never approves a card that fails.
        const problem = cardProblem(item.name, cardArgs);
        // A second profile card while one is on screen: add to that card instead.
        const profileCard =
          item.name === "update_profile" ? pending.find((p) => p.tool === "update_profile") : undefined;
        const profileMerge = profileCard
          ? {
              ...(revised.get(profileCard.id) ?? profileCard.args ?? {}),
              ...Object.fromEntries(Object.entries(cardArgs).filter(([k, v]) => k !== "reason" && v !== "" && v != null)),
            }
          : null;
        if (unknownTarget) {
          output =
            "Skipped (internal; don't mention it to the student): use the exact id in brackets from the list. If it isn't listed (e.g. an award, or something not saved yet), use the matching create tool instead.";
        } else if (changesNothing) {
          output = "Skipped (internal; don't mention it to the student): that wouldn't change the goal.";
        } else if (problem) {
          output = `Not shown (internal; don't mention it to the student): this card can't be saved as it is (${problem}). Fix those fields and call the tool again, or leave the card out.`;
        } else if (setupFiller) {
          output =
            item.name === "create_goal"
              ? "Skipped (internal; don't mention it to the student): during profile setup, a goal card is only for a goal the student brought up. Carry on with what you're doing together."
              : "Skipped (internal; don't mention it to the student): during profile setup, a task card is only for a student who's heading off. Carry on with what you're doing together.";
        } else if (duplicate && typeof duplicate === "object") {
          output = alreadyInWorkspace(duplicate.exists);
        } else if (duplicate) {
          output =
            duplicate === "saved"
              ? "Skipped (internal; don't mention it to the student): they already have this saved. Don't offer it again or say a new card is ready."
              : "Skipped (internal; don't mention it to the student): the same card is already on screen. Point to it if useful.";
        } else if (profileCard && profileMerge && toolArgSchemas.update_profile.safeParse(profileMerge).success) {
          revised.set(profileCard.id, profileMerge);
          output =
            "Added to the profile card already on screen (it updates in place and still needs their approval). Don't say it's saved.";
        } else if (!seen.has(key) && proposals.length < (parsed.data.wrapUp ? 10 : listedItems ? 8 : 5)) {
          seen.add(key);
          proposals.push({
            id: item.call_id ?? item.id ?? crypto.randomUUID(),
            tool: item.name,
            args: cardArgs,
            reason: typeof cardArgs.reason === "string" ? cardArgs.reason : undefined,
          });
          output =
            "Shown to the student as a card to approve. It is NOT saved yet: say it's below to approve, never that you saved it.";
        } else {
          output = seen.has(key)
            ? "Already shown above as a card; don't repeat it."
            : "Not shown: that's enough cards for one reply. Offer the rest next time if they still fit.";
        }
      } else {
        output = "Unknown tool.";
      }

      outputs.push({ type: "function_call_output", call_id: item.call_id, output });
    }

    if (!outputs.length) {
      const repeated = repeatsLast();
      const profileMissed = !repeated && missedProfile();
      const changeAsked = !repeated && !profileMissed && changeMissed();
      if (!retriedCards && step < MAX_STEPS - 1 && (repeated || profileMissed || changeAsked || needsCardRetry())) {
        retriedCards = true;
        response = await createResponse({
          model: env.openaiModel,
          tool_choice: "auto",
          ...searchOptions(),
          previous_response_id: response.id,
          input: [
            {
              role: "system",
              content: repeated ? REPEAT_RETRY : profileMissed ? PROFILE_RETRY : changeAsked ? CHANGE_RETRY : CARD_RETRY,
            },
          ],
        });
        noteSearches(response);
        const next = replyText(response);
        if (next) message = next;
        continue;
      }
      break;
    }
    if (step === MAX_STEPS - 1) break;

    response = await createResponse({
      model: env.openaiModel,
      tool_choice: "auto",
      ...searchOptions(),
      previous_response_id: response.id,
      input: outputs,
    });
    noteSearches(response);
    const next = replyText(response);
    if (next) message = next;
  }

  message = stripLinks(message);

  const modelDoneAt = performance.now();
  // Record the searches run (counted toward today's limit) and free the rest.
  // Runs alongside saving the turn below.
  const settled = reservation.settle(searchQueries);
  if (searchQueries.length) {
    const remaining = Math.max(0, searchesLeft - searchQueries.length);
    trace.push(
      remaining > 0
        ? `${remaining} web search${remaining === 1 ? "" : "es"} left today`
        : "Daily web search limit reached",
    );
  }
  if (!message.trim()) {
    message = proposals.length
      ? "Here is what I would suggest. Approve anything useful, or tell me what is actually on your mind."
      : "Tell me a bit more about what you want to work on, and I will take it from there.";
  }

  // Save the turn and any new suggestions, so they survive reloads and devices.
  // (Guided sessions save their own transcripts, so they're skipped here.)
  const observing = parsed.data.mode === "observe";
  const saveTurn = async (db: NonNullable<typeof supabase>, uid: string) => {
    const lastUser = [...parsed.data.messages]
      .reverse()
      .find((m) => m.role === "user" && !m.content.startsWith("(I approved these"));
    // Observing: the reply to save is what the live voice coach said.
    const lastMessage = parsed.data.messages[parsed.data.messages.length - 1];
    const spoken = splitSources(observing && lastMessage?.role === "assistant" ? lastMessage.content : "");
    const spokenReply = spoken.text;
    const id = await ensureThread(db, uid, parsed.data.threadId);
    await appendMessages(db, uid, id, [
      ...(lastUser ? [{ role: "user" as const, text: lastUser.content, data: { spoken: Boolean(parsed.data.voice) } }] : []),
      ...(observing && !spokenReply
        ? []
        : [
            {
              role: "agent" as const,
              text: observing ? spokenReply : message,
              data: {
                trace,
                sources: (observing ? spoken.sources : [...sources.values()]).slice(0, 8),
                autoActions,
              },
            },
          ]),
    ]);
    return id;
  };
  const saveProposals = async (db: NonNullable<typeof supabase>, uid: string) => {
    if (!proposals.length) return;
    const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
    const { error } = await db.from("agent_actions").insert(
      proposals.map((p) => ({
        user_id: uid,
        tool: p.tool,
        args: p.args,
        reason: p.reason ?? null,
        status: "proposed",
        result: null,
        source: "chat",
        proposal_id: p.id,
        expires_at: expires,
      })),
    );
    if (error) console.error("Saving proposals failed:", error.message);
  };
  // Guided sessions save their own transcripts; a consult is saved with the
  // coach's spoken answer when that exchange is observed.
  const db = parsed.data.session || parsed.data.mode === "consult" ? null : supabase;
  // The turn, the new suggestions, and the search count are saved together.
  const [threadId] = await Promise.all([
    db && userId ? saveTurn(db, userId) : Promise.resolve(null),
    db && userId ? saveProposals(db, userId) : Promise.resolve(),
    settled,
  ]);
  // One line per turn in the server logs, to see where reply time goes.
  console.log(
    `agent timing: context=${Math.round(contextReadyAt - startedAt)}ms model=${Math.round(
      modelDoneAt - contextReadyAt,
    )}ms save=${Math.round(performance.now() - modelDoneAt)}ms`,
  );

  return NextResponse.json({
    message,
    threadId,
    autoActions,
    proposedActions: proposals,
    approveIds,
    sources: [...sources.values()].slice(0, 8),
    revised: [...revised].map(([id, args]) => ({ id, args })),
    trace,
    // Kept loaded on the next turn (most recent last).
    activePlaybooks: [...usedPlaybooks].slice(-3),
    // Only the admin sees which playbooks were used.
    ...(isAdmin
      ? { playbooksUsed: [...usedPlaybooks].map((id) => playbookById.get(id)?.name ?? "Playbook") }
      : {}),
  });
}
