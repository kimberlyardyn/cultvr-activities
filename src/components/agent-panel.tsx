"use client";

import {
  AlertCircle,
  BookmarkCheck,
  BookOpen,
  Check,
  ExternalLink,
  FileText,
  Keyboard,
  Lightbulb,
  ListChecks,
  Loader2,
  MessageCircle,
  Mic,
  MinusCircle,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import {
  emptyProfileNotes,
  newProfileNoteIds,
  sanitizeProfileNotes,
  type ProfileNotes,
} from "@/lib/agent/profile-notes";
import {
  isAgentToolName,
  summarizeAction,
  TOOL_META,
  type AgentToolName,
} from "@/lib/agent/tools";
import { isHintEcho } from "@/lib/voice-input";
import { toggleTask } from "@/app/dashboard/actions";
import { ResumeImportModal } from "@/components/activities-tab";
import { ActionDetails, ProposalCards } from "@/components/agent-proposals";
import { ProfileNotesBoard } from "@/components/profile-notes-board";
import { useRealtimeVoice } from "@/components/use-realtime-voice";
import { useVoiceConversation, type VoicePhase } from "@/components/use-voice-conversation";

type SavedItem = { tool: string; args: Record<string, unknown>; ok: boolean; detail: string };
// "result" messages show what was just saved, inline in the conversation.
type ChatMessage = {
  role: "user" | "agent" | "result";
  text: string;
  trace?: string[];
  spoken?: boolean;
  items?: SavedItem[];
  /** Admin only: coaching playbooks the agent used for this reply. */
  playbooks?: string[];
  /** Web pages the agent looked up for this reply. */
  sources?: Array<{ url: string; title: string }>;
  /** Small actions the agent did itself on this turn (each can be undone). */
  autoActions?: AutoAction[];
  /** Live voice: the item id, so text can stream into this message. */
  rtId?: string;
  /** Live voice: still being spoken or transcribed. */
  live?: boolean;
};

type AutoAction = { id: string | null; tool: string; summary: string; detail: string; undone?: boolean };

type PlanStep = {
  title: string;
  why: string;
  kind: "chat" | "task" | "session" | "open";
  prompt: string | null;
  tab: string | null;
  task_id: string | null;
};
type TodayPlan = { summary: string | null; next_steps: PlanStep[]; created_at?: string };
type RecentAuto = { id: string; tool: string; detail: string; undone: boolean; created_at: string };
type ComingUp = { kind: "task" | "goal"; id: string; title: string; date: string };

/** A message saved on the server, as shown in the chat. */
function fromStored(m: { role: string; text: string; data?: Record<string, unknown> }): ChatMessage {
  const d = (m.data ?? {}) as Record<string, unknown>;
  const role = m.role === "user" || m.role === "result" ? m.role : "agent";
  return {
    role,
    text: m.text,
    spoken: d.spoken === true || undefined,
    trace: Array.isArray(d.trace) ? (d.trace as string[]) : undefined,
    sources: Array.isArray(d.sources) ? (d.sources as ChatMessage["sources"]) : undefined,
    autoActions: Array.isArray(d.autoActions) ? (d.autoActions as AutoAction[]) : undefined,
    items: Array.isArray(d.items) ? (d.items as SavedItem[]) : undefined,
  };
}

/**
 * The conversation as the agent reads it: recent turns, with saved items and
 * looked-up links noted. Unfinished live text is left out, and back-to-back
 * agent messages (e.g. "Let me check" then the answer) are joined.
 */
function toAgentMessages(list: ChatMessage[]) {
  const out: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const m of list) {
    if (!m.text.trim() || m.live) continue;
    const role = m.role === "agent" ? "assistant" : "user";
    // Tell the agent what was already saved so it never re-proposes it.
    const content =
      m.role === "result"
        ? `(I approved these and they're saved: ${m.text})`
        : m.sources?.length
          ? // Keep the links so the agent can save them in a note later.
            `${m.text}\n(Sources: ${m.sources.map((src) => `${src.title} — ${src.url}`).join("; ")})`
          : m.text;
    const last = out[out.length - 1];
    if (role === "assistant" && last?.role === "assistant") last.content = `${last.content} ${content}`;
    else out.push({ role, content });
  }
  // Recent turns only (the agent uses the last 16), so long conversations
  // never exceed the request limits.
  return out.slice(-30).map((m) => ({ ...m, content: m.content.slice(0, 4000) }));
}

/** Cards on screen, so the agent can save or change them when asked. */
function pendingForAgent(proposals: Proposal[]) {
  return proposals.slice(0, 20).map((p) => ({
    id: p.id,
    summary: `${TOOL_META[p.tool].label}: ${summarizeAction(p.tool, p.args)}`.slice(0, 400),
    tool: p.tool,
    args: p.args,
  }));
}

/** Links the agent looked up (web pages only). */
function validSources(value: unknown) {
  return Array.isArray(value)
    ? (value as Array<{ url: string; title: string }>).filter(
        (src) => typeof src?.url === "string" && /^https?:\/\//.test(src.url),
      )
    : undefined;
}

/** Add or update a live voice message in place. */
function upsertLive(list: ChatMessage[], rtId: string, patch: ChatMessage) {
  const i = list.findIndex((m) => m.rtId === rtId);
  if (i < 0) return [...list, { ...patch, rtId }];
  const next = list.slice();
  next[i] = { ...next[i], ...patch, rtId };
  return next;
}

// Voice is the default way to talk to the agent; the student's choice of
// voice vs. typing is remembered per browser.
const INPUT_MODE_KEY = "cultvr-agent-input-mode";

// Profile-setup welcome for students whose profile is still blank.
const SETUP_SKIPPED_KEY = "cultvr-profile-setup-skipped";
const SETUP_OPENER =
  "Hi! I'm your Cultvr coach. To give you advice that fits you, let's start by setting up your profile. It takes a couple of minutes: a few basics, then anything you'd like to share about your activities and interests. If you're short on time, we can just do the basics today. First, what grade are you in?";

// Said out loud the moment the student taps Talk, so the agent speaks first.
const GREETINGS = [
  "Hi! I'm here to help with whatever you're working on. What's on your mind today?",
  "Hey, good to hear from you. What would you like to work on today?",
  "Hi there! What's one thing you'd like to make progress on today?",
];
const RESUME_OPENER = "I'm listening. Want to pick up where we left off, or talk about something new?";

function voiceOpener(hasConversation: boolean, pending: number) {
  if (pending > 0) {
    return `Welcome back. You have ${pending === 1 ? "a suggestion" : `${pending} suggestions`} waiting for your approval. Want to go over ${pending === 1 ? "it" : "them"}, or talk about something else?`;
  }
  if (hasConversation) return RESUME_OPENER;
  return GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
}

/** Main writing system of a text: "latin", or another script's name. */
function scriptOf(text: string) {
  for (const [name, re] of [
    ["thai", /\p{Script=Thai}/u],
    ["han", /\p{Script=Han}/u],
    ["kana", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
    ["hangul", /\p{Script=Hangul}/u],
    ["cyrillic", /\p{Script=Cyrillic}/u],
    ["arabic", /\p{Script=Arabic}/u],
    ["hebrew", /\p{Script=Hebrew}/u],
    ["devanagari", /\p{Script=Devanagari}/u],
    ["greek", /\p{Script=Greek}/u],
  ] as const) {
    if (re.test(text)) return name;
  }
  return "latin";
}

/**
 * Likely noise, not the student: speech-to-text repeating its hint back, or a
 * few words in a script the student hasn't used before.
 */
function isStrayTranscript(text: string, history: ChatMessage[]) {
  if (isHintEcho(text)) return true;
  const script = scriptOf(text);
  if (script === "latin") return false;
  const trimmed = text.trim();
  const short = trimmed.split(/\s+/).length <= 4 && trimmed.length <= 30;
  if (!short) return false;
  return !history.some((m) => m.role === "user" && scriptOf(m.text) === script);
}

function SetupOption({
  title,
  detail,
  icon: Icon,
  onClick,
  primary = false,
}: {
  title: string;
  detail: string;
  icon: typeof Mic;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      className={[
        "flex items-start gap-2.5 rounded-xl border p-3 text-left transition",
        primary
          ? "border-transparent bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)] hover:opacity-90"
          : "border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] text-[color:var(--almanac-ink)] hover:bg-black/[0.04]",
      ].join(" ")}
      onClick={onClick}
      type="button"
    >
      <Icon className="mt-0.5 shrink-0" size={16} />
      <span className="min-w-0">
        <span className="block text-sm font-medium leading-5">{title}</span>
        <span className={["block text-xs leading-5", primary ? "opacity-75" : "opacity-70"].join(" ")}>
          {detail}
        </span>
      </span>
    </button>
  );
}

type Proposal = {
  id: string;
  tool: AgentToolName;
  args: Record<string, unknown>;
  reason?: string;
  /** Changed by the agent at the student's request. */
  updated?: boolean;
};
export type AgentInsight = {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  prompt: string | null;
};
export type AgentLogItem = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  reason?: string | null;
  status: "executed" | "failed" | "dismissed" | "undone";
  result: string | null;
  created_at: string;
};

const STARTERS = [
  "Review my workspace and tell me what to prioritize.",
  "What is the most important thing to do this week?",
  "Help me get organized for my next application.",
  "Help me set some goals for myself.",
];

const WRAP_UP_TEXT = "Let's wrap up. What should we save from this conversation?";

// Where a saved item also appears elsewhere in the app (optional shortcut).
const ALSO_IN: Partial<Record<AgentToolName, { tab: string; label: string }>> = {
  create_goal: { tab: "action-plan", label: "Action Plan" },
  create_task: { tab: "action-plan", label: "Action Plan" },
  create_note: { tab: "notes", label: "Notes" },
};

/** Inline confirmation of what was just saved — full content, right in the chat. */
function SavedCard({ items }: { items: SavedItem[] }) {
  const anyOk = items.some((item) => item.ok);
  return (
    <div className="w-full rounded-2xl border border-[#6f9e6f]/40 bg-[color:var(--almanac-paper)] p-3.5">
      <p
        className={[
          "flex items-center gap-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.16em]",
          anyOk ? "text-[#4f7f4f]" : "text-[#c4697a]",
        ].join(" ")}
      >
        {anyOk ? <Check size={12} /> : <AlertCircle size={12} />}
        {anyOk ? "Added to your workspace" : "Not saved"}
      </p>
      <div className="mt-2.5 grid gap-3">
        {items.map((item, i) => {
          const known = isAgentToolName(item.tool);
          const also = known ? ALSO_IN[item.tool as AgentToolName] : undefined;
          return (
            <div key={i}>
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-[color:var(--almanac-ink-soft)]">
                {known ? TOOL_META[item.tool as AgentToolName].label : item.tool}
                {item.ok ? "" : " · not saved"}
              </p>
              {item.ok && known ? (
                <ActionDetails args={item.args} footnote={null} tool={item.tool as AgentToolName} />
              ) : (
                <p className="mt-1 text-xs text-[#c4697a]">{item.detail}</p>
              )}
              {item.ok && also ? (
                <button
                  className="mt-1.5 text-xs font-medium text-[color:var(--almanac-ink-soft)] underline-offset-2 hover:text-[color:var(--almanac-ink)] hover:underline"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("cultvr:navigate-tab", { detail: { tab: also.tab } }),
                    )
                  }
                  type="button"
                >
                  Also in your {also.label} →
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function AgentPanel({
  initialMessages = [],
  initialProposals = [],
  initialInsights = [],
  initialLog = [],
  compact = false,
  preview = false,
  active = true,
  initialProfileEmpty = false,
  wrapUpSignal = 0,
  onUnsavedChange,
  onAttentionChange,
}: {
  /** False while the panel is hidden (e.g. dock closed) — ends voice mode. */
  active?: boolean;
  /** Start with the blank-profile welcome showing (previews/tests). */
  initialProfileEmpty?: boolean;
  /** Increment to ask the agent to wrap up and propose what to save. */
  wrapUpSignal?: number;
  /** Reports whether the conversation has progress that hasn't been saved. */
  onUnsavedChange?: (unsaved: boolean) => void;
  initialMessages?: ChatMessage[];
  initialProposals?: Proposal[];
  initialInsights?: AgentInsight[];
  initialLog?: AgentLogItem[];
  /** Tighter layout for the floating dock. */
  compact?: boolean;
  /** Static preview: skip network calls. */
  preview?: boolean;
  /** Reports how many items need the student's attention (dock badge). */
  onAttentionChange?: (count: number) => void;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>(initialProposals);
  const [insights, setInsights] = useState<AgentInsight[]>(initialInsights);
  const [history, setHistory] = useState<AgentLogItem[]>(initialLog);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [profileEmpty, setProfileEmpty] = useState(initialProfileEmpty);
  const [setupSkipped, setSetupSkipped] = useState(false);
  const [onboarding, setOnboarding] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [lastWrapUpAt, setLastWrapUpAt] = useState(0);

  // Live profile notes shown beside the chat during profile setup.
  const [notes, setNotes] = useState<ProfileNotes>(emptyProfileNotes);
  const [freshNotes, setFreshNotes] = useState<Set<string>>(() => new Set());
  const [notesUpdating, setNotesUpdating] = useState(false);
  const notesRef = useRef<ProfileNotes>(notes);
  const notesRequestRef = useRef(0);
  const freshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The saved conversation this chat continues, and whether it's been loaded.
  const threadIdRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  // Today view: the daily plan, what the agent did on its own, what's due soon.
  const [plan, setPlan] = useState<TodayPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [recentAuto, setRecentAuto] = useState<RecentAuto[]>([]);
  const [comingUp, setComingUp] = useState<ComingUp[]>([]);
  const [doneSteps, setDoneSteps] = useState<Set<number>>(new Set());
  const planRequestedRef = useRef(false);
  // Student messages already reviewed for commitments (see digestNow).
  const digestedCountRef = useRef(0);

  const loadState = useCallback(async (): Promise<{ profileEmpty?: boolean } | null> => {
    if (preview) return null;
    try {
      const res = await fetch("/api/agent/state", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.plan) setPlan(data.plan as TodayPlan);
      if (Array.isArray(data.recentAuto)) setRecentAuto(data.recentAuto as RecentAuto[]);
      if (Array.isArray(data.comingUp)) setComingUp(data.comingUp as ComingUp[]);
      // No plan yet today: ask the planner once (it takes a few seconds).
      if (!data.plan && !data.profileEmpty && !planRequestedRef.current) {
        planRequestedRef.current = true;
        setPlanLoading(true);
        void fetch("/api/agent/plan", { method: "POST" })
          .then((r) => r.json())
          .then((d) => {
            if (d?.plan) setPlan(d.plan as TodayPlan);
          })
          .catch(() => {})
          .finally(() => setPlanLoading(false));
      }
      // First load: pick up the saved conversation and pending suggestions.
      if (!hydratedRef.current) {
        hydratedRef.current = true;
        const thread = data.thread as
          | { id: string; messages: Array<{ role: string; text: string; data?: Record<string, unknown> }> }
          | null
          | undefined;
        if (thread?.id) {
          threadIdRef.current = thread.id;
          if (thread.messages?.length) {
            setMessages((cur) => (cur.length ? cur : thread.messages.map(fromStored)));
            // Earlier messages were reviewed (or will be server-side); only new ones count.
            digestedCountRef.current = thread.messages.filter((m) => m.role === "user").length;
          }
        }
        if (Array.isArray(data.pendingProposals) && data.pendingProposals.length) {
          const saved = (data.pendingProposals as Array<Proposal & { tool: string }>).filter((p) =>
            isAgentToolName(p.tool),
          );
          setProposals((cur) => [...cur, ...saved.filter((p) => !cur.some((c) => c.id === p.id))]);
        }
      }
      setInsights(Array.isArray(data.insights) ? data.insights : []);
      setHistory(Array.isArray(data.log) ? data.log : []);
      setSetupNeeded(Boolean(data.setupNeeded));
      setProfileEmpty(Boolean(data.profileEmpty));
      return data;
    } catch {
      // Non-critical: the agent still works without insights/history.
      return null;
    }
  }, [preview]);

  useEffect(() => {
    let skipped = false;
    try {
      skipped = localStorage.getItem(SETUP_SKIPPED_KEY) === "1";
    } catch {
      skipped = false;
    }
    // Restore "Skip for now" on the profile-setup welcome after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (skipped) setSetupSkipped(true);
  }, []);

  useEffect(() => {
    // Initial fetch of insights + execution log from the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadState();
  }, [loadState]);

  useEffect(() => {
    // Badge: today's open next steps (or insight cards when there's no plan) + suggestions.
    const steps = plan ? plan.next_steps.length - doneSteps.size : insights.length;
    onAttentionChange?.(Math.max(0, steps) + proposals.length);
  }, [insights.length, proposals.length, plan, doneSteps.size, onAttentionChange]);

  // Keep the newest message in view, whether the chat box or the page scrolls.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!messages.length && !thinking && !proposals.length) return;
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, thinking, proposals.length]);

  // Playbooks the agent loaded earlier in this conversation stay loaded.
  const activePlaybooksRef = useRef<string[]>([]);
  // `send` runs before `execute` is defined, and needs the latest cards.
  const proposalsRef = useRef(proposals);
  const executeRef = useRef<((actions: Proposal[], busyKey: string) => Promise<void>) | null>(null);
  useEffect(() => {
    proposalsRef.current = proposals;
  });

  /** Update the live notes from the conversation (runs alongside the reply). */
  const updateNotes = useCallback(
    async (turns: ChatMessage[]) => {
      if (preview) return;
      const request = ++notesRequestRef.current;
      setNotesUpdating(true);
      try {
        const res = await fetch("/api/agent/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: turns
              .filter((m) => m.role !== "result" && m.text.trim())
              .slice(-16)
              .map((m) => ({ role: m.role === "agent" ? "assistant" : "user", content: m.text })),
            notes: notesRef.current,
          }),
        });
        const data = await res.json().catch(() => null);
        // A newer turn (or a new conversation) has taken over: drop this one.
        if (request !== notesRequestRef.current || !res.ok || !data?.notes) return;
        const next = sanitizeProfileNotes(data.notes);
        const added = newProfileNoteIds(notesRef.current, next);
        notesRef.current = next;
        setNotes(next);
        if (added.length) {
          setFreshNotes(new Set(added));
          if (freshTimerRef.current) clearTimeout(freshTimerRef.current);
          freshTimerRef.current = setTimeout(() => setFreshNotes(new Set()), 4000);
        }
      } catch {
        // The notes are a visual extra; the conversation carries on without them.
      } finally {
        if (request === notesRequestRef.current) setNotesUpdating(false);
      }
    },
    [preview],
  );

  useEffect(
    () => () => {
      if (freshTimerRef.current) clearTimeout(freshTimerRef.current);
    },
    [],
  );

  /** Apply what the agent did on a turn: new and changed cards, cards to save. */
  const applyAgentResult = useCallback((data: Record<string, unknown>) => {
    if (typeof data.threadId === "string") threadIdRef.current = data.threadId;
    if (Array.isArray(data.activePlaybooks)) {
      activePlaybooksRef.current = (data.activePlaybooks as unknown[])
        .filter((id): id is string => typeof id === "string")
        .slice(-3);
    }
    const incoming = Array.isArray(data.proposedActions)
      ? (data.proposedActions as Array<Proposal & { tool: string }>).filter((p) =>
          isAgentToolName(p.tool),
        )
      : [];
    if (incoming.length) setProposals((cur) => [...cur, ...incoming]);
    // The student asked to change a card on screen: update it in place.
    const revisedList = Array.isArray(data.revised)
      ? (data.revised as Array<{ id: string; args: Record<string, unknown> }>)
      : [];
    const revisedById = new Map(revisedList.map((r) => [r.id, r.args]));
    const current = proposalsRef.current.map((p) =>
      revisedById.has(p.id) ? { ...p, args: revisedById.get(p.id)!, updated: true } : p,
    );
    if (revisedById.size) {
      setProposals((cur) =>
        cur.map((p) => (revisedById.has(p.id) ? { ...p, args: revisedById.get(p.id)!, updated: true } : p)),
      );
    }
    // The student asked (by voice or text) to save specific cards.
    const approveIds = new Set(Array.isArray(data.approveIds) ? (data.approveIds as string[]) : []);
    const toApprove = current.filter((p) => approveIds.has(p.id));
    if (toApprove.length) void executeRef.current?.(toApprove, "all");
    return incoming;
  }, []);

  const send = useCallback(
    async (text: string, opts?: { voice?: boolean; wrapUp?: boolean }): Promise<string | null> => {
      const trimmed = text.trim();
      if (!trimmed || thinking || preview) return null;
      setError(null);
      const nextMessages: ChatMessage[] = [
        ...messages,
        { role: "user", text: trimmed, spoken: opts?.voice },
      ];
      setMessages(nextMessages);
      setInput("");
      setThinking(true);
      if (onboarding && !opts?.wrapUp) void updateNotes(nextMessages);
      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: toAgentMessages(nextMessages),
            voice: Boolean(opts?.voice),
            tzOffset: new Date().getTimezoneOffset(),
            threadId: threadIdRef.current ?? undefined,
            activePlaybooks: activePlaybooksRef.current,
            pending: pendingForAgent(proposalsRef.current),
            onboarding,
            wrapUp: Boolean(opts?.wrapUp),
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "The agent could not respond.");
        setMessages((cur) => [
          ...cur,
          {
            role: "agent",
            text: (data.message as string) || "",
            trace: Array.isArray(data.trace) ? (data.trace as string[]) : undefined,
            playbooks: Array.isArray(data.playbooksUsed) ? (data.playbooksUsed as string[]) : undefined,
            autoActions:
              Array.isArray(data.autoActions) && data.autoActions.length
                ? (data.autoActions as AutoAction[])
                : undefined,
            sources: validSources(data.sources),
          },
        ]);
        applyAgentResult(data);
        return (data.message as string) || null;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong.");
        return null;
      } finally {
        setThinking(false);
      }
    },
    [messages, thinking, preview, onboarding, updateNotes, applyAgentResult],
  );

  // Paused: the mic is off but the conversation is kept, ready to resume.
  const [paused, setPaused] = useState(false);
  // Turn-based voice (record, transcribe, reply, speak): the fallback when
  // live voice can't connect.
  const voice = useVoiceConversation({
    // A short phrase in a script the student hasn't used is almost always
    // background noise or music mis-transcribed; ignore it and keep listening.
    onUtterance: (text) =>
      isStrayTranscript(text, messages) ? Promise.resolve(null) : send(text, { voice: true }),
    onAutoPause: () => setPaused(true),
  });

  // Live voice (speech to speech): a realtime coach does the talking, and the
  // agent works in the background after each exchange, putting up save cards
  // and saving the conversation, and answering lookups the coach hands over.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  });
  const [voiceEngine, setVoiceEngine] = useState<"live" | "turns">("live");
  // Said when the student next taps the mic (live voice couldn't connect).
  const nextOpenerRef = useRef<string | null>(null);
  const seenCoachIdsRef = useRef(new Set<string>());
  // Links from a lookup, shown with the coach's next reply.
  const pendingSourcesRef = useRef<{ sources?: ChatMessage["sources"]; trace?: string[] } | null>(null);
  const consultingRef = useRef(0);
  // A lookup came back and the coach hasn't started saying the answer yet.
  const answerDueRef = useRef(false);
  const observeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const observingRef = useRef(false);
  const observeAgainRef = useRef(false);
  // The last student message the agent has reviewed.
  const observedRef = useRef<string | null>(null);
  // Tells the live coach something it can't hear (set once it exists, below).
  const liveNoteRef = useRef<(text: string) => void>(() => {});
  const observeRef = useRef<() => Promise<void>>(async () => {});


  /**
   * After each exchange (the student spoke, the coach answered), the agent
   * reviews it: it puts up cards for anything worth saving, saves cards the
   * student asked to save, and saves the exchange to the conversation.
   */
  async function observe() {
    if (preview) return;
    if (observingRef.current) {
      observeAgainRef.current = true;
      return;
    }
    const list = messagesRef.current;
    let lastStudent = -1;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].role === "user" && list[i].rtId) {
        lastStudent = i;
        break;
      }
    }
    if (lastStudent < 0) return;
    const student = list[lastStudent];
    if (student.live || student.rtId === observedRef.current) return;
    const after = list.slice(lastStudent + 1);
    // Wait until the coach has finished answering (including any lookup).
    if (after.some((m) => m.live) || consultingRef.current > 0 || answerDueRef.current) return;
    if (!after.some((m) => m.role === "agent" && m.text.trim())) return;
    observedRef.current = student.rtId ?? null;
    observingRef.current = true;
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: toAgentMessages(list),
          voice: true,
          mode: "observe",
          tzOffset: new Date().getTimezoneOffset(),
          threadId: threadIdRef.current ?? undefined,
          activePlaybooks: activePlaybooksRef.current,
          pending: pendingForAgent(proposalsRef.current),
          onboarding,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && !data.error) {
        const added = applyAgentResult(data);
        // Let the coach know, so it can mention the cards.
        if (added.length) {
          liveNoteRef.current(
            `On the student's screen now, waiting for their approval: ${added
              .map((p) => `${TOOL_META[p.tool].label}: ${summarizeAction(p.tool, p.args)}`)
              .join("; ")}. Mention it briefly when it fits; don't read out the details.`,
          );
        }
      }
    } catch {
      // The conversation carries on; the next exchange is reviewed with it.
    } finally {
      observingRef.current = false;
      if (observeAgainRef.current) {
        observeAgainRef.current = false;
        if (observeTimerRef.current) clearTimeout(observeTimerRef.current);
        observeTimerRef.current = setTimeout(() => void observeRef.current(), 700);
      }
    }
  }
  useEffect(() => {
    observeRef.current = observe;
  });
  const scheduleObserve = useCallback(() => {
    if (observeTimerRef.current) clearTimeout(observeTimerRef.current);
    observeTimerRef.current = setTimeout(() => void observeRef.current(), 700);
  }, []);
  useEffect(
    () => () => {
      if (observeTimerRef.current) clearTimeout(observeTimerRef.current);
    },
    [],
  );

  const live = useRealtimeVoice({
    onStudentText: (id, text, final) => {
      if (final) {
        const others = messagesRef.current.filter((m) => m.rtId !== id);
        // Nothing heard, or background noise mis-transcribed: drop it.
        if (!text || isStrayTranscript(text, others)) {
          setMessages((cur) => cur.filter((m) => m.rtId !== id));
          return;
        }
        if (onboarding) void updateNotes(upsertLive(messagesRef.current, id, { role: "user", text, spoken: true }));
        scheduleObserve();
      }
      setMessages((cur) => upsertLive(cur, id, { role: "user", text, spoken: true, live: !final }));
    },
    onCoachText: (id, text, final) => {
      let extra: Partial<ChatMessage> = {};
      if (!seenCoachIdsRef.current.has(id)) {
        seenCoachIdsRef.current.add(id);
        if (consultingRef.current === 0) answerDueRef.current = false;
        extra = pendingSourcesRef.current ?? {};
        pendingSourcesRef.current = null;
      }
      if (final && !text) {
        setMessages((cur) => cur.filter((m) => m.rtId !== id));
        return;
      }
      setMessages((cur) => upsertLive(cur, id, { role: "agent", text, live: !final, ...extra }));
      if (final) scheduleObserve();
    },
    onConsult: async (request) => {
      consultingRef.current += 1;
      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [
              ...toAgentMessages(messagesRef.current),
              { role: "user", content: `(Request from the live voice coach) ${request || "Help with the student's last question."}` },
            ],
            voice: true,
            mode: "consult",
            tzOffset: new Date().getTimezoneOffset(),
            threadId: threadIdRef.current ?? undefined,
            activePlaybooks: activePlaybooksRef.current,
            pending: pendingForAgent(proposalsRef.current),
            onboarding,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "lookup failed");
        applyAgentResult(data);
        const sources = validSources(data.sources);
        const trace = Array.isArray(data.trace) ? (data.trace as string[]) : undefined;
        if (sources?.length || trace?.length) pendingSourcesRef.current = { sources, trace };
        return (data.message as string) || "";
      } finally {
        // The coach's spoken answer (when it finishes) triggers the review.
        consultingRef.current = Math.max(0, consultingRef.current - 1);
        answerDueRef.current = true;
      }
    },
    onAutoPause: () => {
      finishLive();
      setPaused(true);
    },
    onDropped: () => {
      finishLive();
      setPaused(true);
    },
  });

  const { addNote: liveAddNote } = live;
  useEffect(() => {
    liveNoteRef.current = liveAddNote;
  }, [liveAddNote]);

  /** Close out half-finished live messages when voice stops. */
  const finishLive = useCallback(() => {
    answerDueRef.current = false;
    setMessages((cur) =>
      cur.some((m) => m.live)
        ? cur.filter((m) => !m.live || m.text.trim()).map((m) => (m.live ? { ...m, live: false } : m))
        : cur,
    );
    scheduleObserve();
  }, [scheduleObserve]);

  const liveVoice = voiceEngine === "live";
  const voicePhase = liveVoice ? live.phase : voice.phase;
  const voiceNotice = liveVoice ? live.notice : voice.notice;
  const { stop: turnsStop } = voice;
  const { stop: liveStop } = live;
  const voiceStop = useCallback(() => {
    turnsStop();
    liveStop();
    finishLive();
  }, [turnsStop, liveStop, finishLive]);
  const stopVoice = useCallback(() => {
    setPaused(false);
    voiceStop();
  }, [voiceStop]);
  const voiceOn = voicePhase !== "off";

  /**
   * Start talking: live voice when it connects, otherwise the turn-based voice.
   * `history` is the conversation before this opener.
   */
  async function startVoiceWith(opener: string, opts: { onboarding: boolean; history: ChatMessage[] }) {
    if (voiceEngine === "live") {
      const result = await live.start({
        opener,
        onboarding: opts.onboarding,
        history: toAgentMessages(opts.history).slice(-16),
      });
      if (result !== "unavailable") return;
      // Live voice isn't available: switch to the turn-based voice. It needs a
      // fresh tap to play audio on phones, so wait for the next one.
      setVoiceEngine("turns");
      nextOpenerRef.current = opener;
      setPaused(true);
      return;
    }
    void voice.start(opener);
  }

  function pauseVoice() {
    voiceStop();
    setPaused(true);
    digestRef.current();
  }

  function resumeVoice() {
    setPaused(false);
    const opener = nextOpenerRef.current ?? "Okay, I'm back. Go ahead whenever you're ready.";
    nextOpenerRef.current = null;
    void startVoiceWith(opener, { onboarding, history: messages });
  }
  const [inputMode, setInputMode] = useState<"voice" | "text">("voice");
  const [voiceSupported, setVoiceSupported] = useState(true);

  useEffect(() => {
    const supported =
      Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(INPUT_MODE_KEY);
    } catch {
      saved = null;
    }
    // Restore the remembered input mode after mount (SSR-safe); fall back to
    // typing where the browser can't record audio.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVoiceSupported(supported);
    if (!supported || preview || saved === "text") setInputMode("text");
  }, [preview]);

  function switchInputMode(mode: "voice" | "text") {
    setInputMode(mode);
    if (mode === "text") stopVoice();
    try {
      localStorage.setItem(INPUT_MODE_KEY, mode);
    } catch {
      // preference just won't persist
    }
  }

  useEffect(() => {
    // Hiding the agent (e.g. closing the dock) turns the mic off. A paused
    // conversation stays paused, ready to resume when it's reopened.
    if (!active) voiceStop();
  }, [active, voiceStop]);

  const execute = useCallback(
    async (actions: Proposal[], busyKey: string) => {
      if (!actions.length || preview) return;
      setError(null);
      setBusy(busyKey);
      try {
        const res = await fetch("/api/agent/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actions: actions.map((a) => ({
              id: a.id,
              tool: a.tool,
              args: a.args,
              reason: a.reason,
            })),
            threadId: threadIdRef.current ?? undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "Could not apply the action.");
        const doneIds = new Set(actions.map((a) => a.id));
        setProposals((cur) => cur.filter((p) => !doneIds.has(p.id)));
        // Show exactly what was saved, right in the conversation.
        const saved = (data.results ?? []) as Array<{ tool: string; ok: boolean; detail: string }>;
        if (saved.length) {
          // A live voice coach can't see the screen; tell it what was saved.
          liveNoteRef.current(
            `The student just approved and saved: ${saved.map((r) => r.detail).join("; ")}. Don't suggest these again.`,
          );
          setMessages((cur) => [
            ...cur,
            {
              role: "result",
              text: saved.map((r) => r.detail).join("; "),
              items: saved.map((r, i) => ({
                tool: r.tool,
                args: actions[i]?.args ?? {},
                ok: r.ok,
                detail: r.detail,
              })),
            },
          ]);
        }
        if (data.logged) {
          await loadState();
        } else {
          // No server log yet (schema not migrated) — keep a local one.
          const results = (data.results ?? []) as Array<{ tool: string; ok: boolean; detail: string }>;
          const now = new Date().toISOString();
          setHistory((cur) =>
            [
              ...results.map((r, i) => ({
                id: `local-${Date.now()}-${i}`,
                tool: r.tool,
                args: actions[i]?.args ?? {},
                reason: actions[i]?.reason,
                status: (r.ok ? "executed" : "failed") as AgentLogItem["status"],
                result: r.detail,
                created_at: now,
              })),
              ...cur,
            ].slice(0, 10),
          );
        }
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not apply the action.");
      } finally {
        setBusy(null);
      }
    },
    [router, loadState, preview],
  );

  useEffect(() => {
    executeRef.current = execute;
  });

  const dismissProposal = useCallback(
    (proposal: Proposal) => {
      setProposals((cur) => cur.filter((p) => p.id !== proposal.id));
      setHistory((cur) =>
        [
          {
            id: `local-dismiss-${proposal.id}`,
            tool: proposal.tool,
            args: proposal.args,
            reason: proposal.reason,
            status: "dismissed" as const,
            result: "Dismissed by student",
            created_at: new Date().toISOString(),
          },
          ...cur,
        ].slice(0, 10),
      );
      if (preview) return;
      void fetch("/api/agent/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "log_dismissed",
          proposalId: proposal.id,
          tool: proposal.tool,
          args: proposal.args,
          reason: proposal.reason,
        }),
      }).catch(() => {});
    },
    [preview],
  );

  /** Undo something the agent did automatically. */
  async function undoAuto(messageIndex: number, actionId: string) {
    try {
      const res = await fetch("/api/agent/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: actionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't undo that.");
      setMessages((cur) =>
        cur.map((m, idx) =>
          idx === messageIndex
            ? { ...m, autoActions: m.autoActions?.map((a) => (a.id === actionId ? { ...a, undone: true } : a)) }
            : m,
        ),
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't undo that.");
    }
  }

  /**
   * Ask the server to review the conversation for commitments ("I'll email
   * Ms. Lee by Friday") and add them to the plan. Only when there are at least
   * two new student messages; `beacon` is for when the page is being hidden.
   */
  function digestNow(beacon = false) {
    const threadId = threadIdRef.current;
    if (!threadId || preview) return;
    const userCount = messages.filter((m) => m.role === "user").length;
    if (userCount - digestedCountRef.current < 2) return;
    digestedCountRef.current = userCount;
    const body = JSON.stringify({ threadId });
    if (beacon && typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon("/api/agent/digest", new Blob([body], { type: "text/plain" }));
      return;
    }
    void fetch("/api/agent/digest", { method: "POST", headers: { "Content-Type": "application/json" }, body })
      .then((r) => r.json())
      .then((data) => {
        const added = Array.isArray(data?.added) ? (data.added as AutoAction[]) : [];
        if (added.length) {
          // Show what was added right in the conversation (with Undo), if it's still open.
          if (threadIdRef.current === threadId) {
            setMessages((cur) => [
              ...cur,
              { role: "agent", text: "From our conversation, I added this to your plan:", autoActions: added },
            ]);
          }
          setRecentAuto((cur) => [
            ...added
              .filter((a) => a.id)
              .map((a) => ({ id: a.id as string, tool: a.tool, detail: a.detail, undone: false, created_at: new Date().toISOString() })),
            ...cur,
          ]);
          router.refresh();
        }
        if (data?.suggested) void loadState();
      })
      .catch(() => {});
  }

  // Review the conversation after 10 minutes without new messages, and when
  // the student leaves the page.
  const digestRef = useRef(digestNow);
  useEffect(() => {
    digestRef.current = digestNow;
  });
  useEffect(() => {
    if (!messages.length) return;
    const timer = setTimeout(() => digestRef.current(), 10 * 60_000);
    return () => clearTimeout(timer);
  }, [messages.length]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") digestRef.current(true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  /** Undo something the agent did on its own (from the Today view). */
  async function undoRecent(actionId: string) {
    try {
      const res = await fetch("/api/agent/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: actionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't undo that.");
      setRecentAuto((cur) => cur.map((a) => (a.id === actionId ? { ...a, undone: true } : a)));
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't undo that.");
    }
  }

  /** Mark a task from today's plan as done. */
  async function completeStepTask(index: number, taskId: string) {
    try {
      const fd = new FormData();
      fd.set("id", taskId);
      fd.set("status", "todo");
      await toggleTask(fd);
      setDoneSteps((cur) => new Set(cur).add(index));
      setComingUp((cur) => cur.filter((c) => c.id !== taskId));
      router.refresh();
    } catch {
      setError("Couldn't mark that done. Please try again.");
    }
  }

  /** Start a fresh conversation (the old one stays saved). */
  function newConversation() {
    if (thinking) return;
    digestNow();
    voiceStop();
    setPaused(false);
    setMessages([]);
    nextOpenerRef.current = null;
    pendingSourcesRef.current = null;
    observedRef.current = null;
    setLastWrapUpAt(0);
    setOnboarding(false);
    notesRequestRef.current += 1;
    notesRef.current = emptyProfileNotes();
    setNotes(notesRef.current);
    setFreshNotes(new Set());
    setNotesUpdating(false);
    threadIdRef.current = null;
    activePlaybooksRef.current = [];
    digestedCountRef.current = 0;
  }

  const dismissInsight = useCallback(
    (id: string) => {
      setInsights((cur) => cur.filter((i) => i.id !== id));
      if (preview) return;
      void fetch("/api/agent/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss_insight", id }),
      }).catch(() => {});
    },
    [preview],
  );

  const fresh = messages.length === 0 && proposals.length === 0;
  const showSetup = fresh && profileEmpty && !setupSkipped && !onboarding;
  // The live notes board appears once profile setup by conversation starts.
  const showNotes = onboarding;

  // Conversation progress since the last wrap-up, for "save progress".
  const userTurnsSinceWrapUp = messages
    .slice(lastWrapUpAt)
    .filter((m) => m.role === "user").length;
  const hasProgress = userTurnsSinceWrapUp >= 1;
  const unsaved = proposals.length > 0 || userTurnsSinceWrapUp >= 2;

  function wrapUp() {
    if (thinking || preview) return;
    setLastWrapUpAt(messages.length + 1);
    void send(WRAP_UP_TEXT, { wrapUp: true });
  }

  useEffect(() => {
    onUnsavedChange?.(unsaved);
  }, [unsaved, onUnsavedChange]);

  // The dock asks for a wrap-up when the student closes it with unsaved work.
  const wrapUpRef = useRef(wrapUp);
  useEffect(() => {
    wrapUpRef.current = wrapUp;
  });
  useEffect(() => {
    if (wrapUpSignal) wrapUpRef.current();
  }, [wrapUpSignal]);

  /** Start voice mode with the agent speaking first, then listening. */
  function startVoice() {
    // Blank profile: open with the first profile-setup question instead.
    if (messages.length === 0 && profileEmpty && !setupSkipped && !onboarding) {
      setOnboarding(true);
      setMessages([{ role: "agent", text: SETUP_OPENER }]);
      void startVoiceWith(SETUP_OPENER, { onboarding: true, history: [] });
      return;
    }
    const opener = voiceOpener(messages.some((m) => m.role === "user"), proposals.length);
    setMessages((cur) => [...cur, { role: "agent", text: opener }]);
    void startVoiceWith(opener, { onboarding, history: messages });
  }

  function startTalkThrough() {
    setOnboarding(true);
    setMessages([{ role: "agent", text: SETUP_OPENER }]);
    // In voice mode the agent asks its first question out loud, then listens.
    if (inputMode === "voice" && voiceSupported) {
      void startVoiceWith(SETUP_OPENER, { onboarding: true, history: [] });
    }
  }

  function skipSetup() {
    setSetupSkipped(true);
    try {
      localStorage.setItem(SETUP_SKIPPED_KEY, "1");
    } catch {
      // just won't persist
    }
  }

  async function handleImportClose() {
    setImportOpen(false);
    const state = await loadState();
    if (state && !state.profileEmpty) {
      setMessages((cur) => [
        ...cur,
        {
          role: "agent",
          text: "Your profile is in! Want me to look it over and suggest what to strengthen first?",
        },
      ]);
      router.refresh();
    }
  }

  return (
    <section
      className={[
        "flex min-h-0 flex-1 flex-col gap-3",
        compact ? "" : "min-h-[70vh] lg:min-h-0",
      ].join(" ")}
    >
      {!compact && (
        <header className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="font-serif text-2xl leading-tight text-[color:var(--almanac-ink)]">
              Cultvr Agent
            </h2>
            <p className="mt-0.5 text-sm text-[color:var(--almanac-ink-soft)]">
              Plans your next steps with you. Small things like checking off a task happen automatically (with Undo); everything else waits for your OK.
            </p>
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4"
      >
        {messages.length && !preview ? (
          <div className="sticky top-0 z-10 -mt-1 flex justify-end">
            <button
              className="inline-flex items-center gap-1 rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-2.5 py-1 text-[0.68rem] font-medium text-[color:var(--almanac-ink-soft)] transition hover:text-[color:var(--almanac-ink)] disabled:opacity-50"
              disabled={thinking}
              onClick={newConversation}
              title="Start fresh. This conversation stays saved."
              type="button"
            >
              <RotateCcw size={11} />
              New conversation
            </button>
          </div>
        ) : null}
        {showSetup && (
          <div className="rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-4">
            <p className="flex items-center gap-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
              <Sparkles size={12} />
              Welcome to Cultvr
            </p>
            <h3 className="mt-2 font-serif text-2xl leading-tight text-[color:var(--almanac-ink)]">
              Let&apos;s set up your profile first
            </h3>
            <p className="mt-1.5 text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
              I&apos;m your Cultvr coach. Talk or type with me about your activities, goals, and
              college plans, and I&apos;ll suggest next steps. Nothing is saved until you approve it.
            </p>
            <ul className="mt-2.5 list-disc space-y-1 pl-5 text-sm leading-6 text-[color:var(--almanac-ink)] marker:text-[color:var(--almanac-ink-soft)]">
              <li>Setting up your profile takes a couple of minutes: a few basics, then your activities and interests.</li>
              <li>Short on time? Just do the basics now and add more later.</li>
              <li>Have more time? Go deeper and brainstorm activities and plans.</li>
            </ul>
            <p className="mt-3 text-sm font-medium text-[color:var(--almanac-ink)]">How would you like to start?</p>
            <div className={compact ? "mt-2.5 grid gap-2" : "mt-2.5 grid gap-2 sm:grid-cols-3"}>
              <SetupOption
                detail="PDF, Word, or text"
                icon={FileText}
                onClick={() => setImportOpen(true)}
                title="Upload a resume"
              />
              <SetupOption
                detail="Any list you already have"
                icon={ListChecks}
                onClick={() => setImportOpen(true)}
                title="Upload an activities list"
              />
              <SetupOption
                detail={
                  inputMode === "voice" ? "Answer a few questions out loud" : "Answer a few quick questions"
                }
                icon={inputMode === "voice" ? Mic : MessageCircle}
                onClick={startTalkThrough}
                primary
                title="Talk it through with me"
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[color:var(--almanac-ink-soft)]">
              <button className="underline-offset-2 hover:underline" onClick={skipSetup} type="button">
                Skip for now
              </button>
              <button
                className="underline-offset-2 hover:underline"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("cultvr:navigate-tab", { detail: { tab: "guide" } }))
                }
                type="button"
              >
                How Cultvr works
              </button>
            </div>
          </div>
        )}

        {fresh && !showSetup && (plan || planLoading || recentAuto.length > 0 || comingUp.length > 0) ? (
          <TodayView
            comingUp={comingUp}
            doneSteps={doneSteps}
            loading={planLoading && !plan}
            onChat={(text) => void send(text)}
            onCompleteTask={(i, id) => void completeStepTask(i, id)}
            onOpen={(tab) => window.dispatchEvent(new CustomEvent("cultvr:navigate-tab", { detail: { tab } }))}
            onUndo={(id) => void undoRecent(id)}
            plan={plan}
            recentAuto={recentAuto}
          />
        ) : null}

        {fresh && !showSetup && !plan && !planLoading && insights.length > 0 && (
          <div className="rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-3.5">
            <p className="flex items-center gap-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
              <Lightbulb size={12} />
              Since you were last here
            </p>
            <div className="mt-2.5 grid gap-2">
              {insights.map((insight) => (
                <div
                  className="flex items-start justify-between gap-3 rounded-xl bg-[color:var(--almanac-paper-deep)] px-3 py-2.5"
                  key={insight.id}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[color:var(--almanac-ink)]">{insight.title}</p>
                    {insight.detail && (
                      <p className="mt-0.5 text-xs leading-5 text-[color:var(--almanac-ink-soft)]">
                        {insight.detail}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {insight.prompt && (
                      <button
                        className="rounded-lg border border-[color:var(--almanac-rule)] px-2.5 py-1 text-xs font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
                        onClick={() => send(insight.prompt ?? "")}
                        type="button"
                      >
                        Work on this
                      </button>
                    )}
                    <button
                      aria-label="Dismiss insight"
                      className="rounded-lg p-1 text-[color:var(--almanac-ink-soft)] transition hover:bg-black/5"
                      onClick={() => dismissInsight(insight.id)}
                      type="button"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {showSetup ? null : fresh && (plan || planLoading) ? (
          // Today already suggests what to do; just invite them to talk.
          <p className="py-2 text-center text-xs text-[color:var(--almanac-ink-soft)]">
            {inputMode === "voice"
              ? "Or tap the mic and tell me what's on your mind."
              : "Or tell me what's on your mind."}
          </p>
        ) : fresh ? (
          <div className="flex flex-col items-center justify-center gap-4 py-8 text-center">
            <p className="max-w-sm text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
              {inputMode === "voice"
                ? "What is on your mind today? Tap the mic below and just talk. Or start with one of these:"
                : "What is on your mind today? Ask the agent to review your workspace, plan your next application, or find what needs attention. It will suggest concrete actions for you to approve."}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {STARTERS.map((starter) => (
                <button
                  className="rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3 py-1.5 text-xs font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
                  key={starter}
                  onClick={() => send(starter)}
                  type="button"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) => m.role === "result" ? (
            <SavedCard items={m.items ?? []} key={i} />
          ) : (
            <div className={m.role === "user" ? "flex justify-end" : "flex flex-col items-start gap-1"} key={i}>
              {m.role === "agent" && m.playbooks?.length ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-[color:var(--almanac-rule)] px-2 py-0.5 text-[0.68rem] text-[color:var(--almanac-ink-soft)]"
                  title="Only you (admin) can see this"
                >
                  <BookOpen size={10} />
                  Using: {m.playbooks.join(", ")} · admin only
                </span>
              ) : null}
              {m.role === "agent" && m.trace?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {m.trace.map((step, j) => (
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 text-[0.68rem] text-[color:var(--almanac-ink-soft)]"
                      key={j}
                    >
                      <Search size={10} />
                      {step}
                    </span>
                  ))}
                </div>
              ) : null}
              <p
                className={[
                  "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-6",
                  m.role === "user"
                    ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                    : "bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)]",
                ].join(" ")}
              >
                {m.spoken && <Mic aria-label="Spoken" className="-mt-0.5 mr-1.5 inline opacity-70" size={12} />}
                {m.text || (m.live ? "…" : "")}
              </p>
              {m.role === "agent" && m.autoActions?.length ? (
                <div className="flex max-w-[85%] flex-wrap gap-1.5">
                  {m.autoActions
                    .filter((a) => a.tool !== "remember")
                    .map((a, j) => (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-2.5 py-1 text-[0.7rem] text-[color:var(--almanac-ink)]"
                        key={`${a.id ?? j}`}
                      >
                        <Check size={11} />
                        <span className={a.undone ? "line-through opacity-60" : ""}>{a.detail}</span>
                        {a.id && !a.undone ? (
                          <button
                            className="font-medium underline-offset-2 hover:underline"
                            onClick={() => void undoAuto(i, a.id as string)}
                            type="button"
                          >
                            Undo
                          </button>
                        ) : a.undone ? (
                          <span className="text-[color:var(--almanac-ink-soft)]">undone</span>
                        ) : null}
                      </span>
                    ))}
                </div>
              ) : null}
              {m.role === "agent" && m.sources?.length ? (
                <div className="flex max-w-[85%] flex-wrap gap-1.5">
                  {m.sources.map((src) => {
                    let host = src.url;
                    try {
                      host = new URL(src.url).hostname.replace(/^www\./, "");
                    } catch {
                      // keep the raw url
                    }
                    return (
                      <a
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-2.5 py-1 text-[0.7rem] text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
                        href={src.url}
                        key={src.url}
                        rel="noopener noreferrer"
                        target="_blank"
                        title={src.url}
                      >
                        <ExternalLink className="shrink-0" size={11} />
                        <span className="truncate">{src.title === src.url ? host : src.title}</span>
                        <span className="shrink-0 text-[color:var(--almanac-ink-soft)]">· {host}</span>
                      </a>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ))
        )}

        {thinking && (
          <div className="flex items-center gap-2 text-sm text-[color:var(--almanac-ink-soft)]">
            <Loader2 className="animate-spin" size={14} />
            Reviewing your workspace…
          </div>
        )}

        <ProposalCards
          busy={busy}
          compact={compact}
          onApprove={(p) => execute([p], p.id)}
          onApproveAll={() => execute(proposals, "all")}
          onDismiss={dismissProposal}
          proposals={proposals}
        />

        {history.length > 0 && (
          <div className="pt-1">
            <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
              Recent agent activity
            </p>
            <div className="mt-1.5 grid gap-1">
              {history.slice(0, compact ? 4 : 8).map((item) => {
                const known = isAgentToolName(item.tool);
                const label = known ? TOOL_META[item.tool as AgentToolName].label : item.tool;
                const text =
                  item.status === "dismissed" && known
                    ? `Dismissed: ${summarizeAction(item.tool as AgentToolName, item.args)}`
                    : item.status === "undone"
                      ? `Undone: ${item.result || label}`
                      : item.result || label;
                return (
                  <div className="flex items-center gap-1.5 text-xs text-[color:var(--almanac-ink-soft)]" key={item.id}>
                    {item.status === "executed" ? (
                      <Check className="shrink-0 text-[#6f9e6f]" size={12} />
                    ) : item.status === "failed" ? (
                      <AlertCircle className="shrink-0 text-[#c4697a]" size={12} />
                    ) : (
                      <MinusCircle className="shrink-0 opacity-60" size={12} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{text}</span>
                    <span className="shrink-0 opacity-70">{timeAgo(item.created_at)}</span>
                    {item.status === "failed" && known && (
                      <button
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/5 disabled:opacity-60"
                        disabled={busy !== null}
                        onClick={() =>
                          execute(
                            [
                              {
                                id: `retry-${item.id}`,
                                tool: item.tool as AgentToolName,
                                args: item.args,
                                reason: item.reason ?? undefined,
                              },
                            ],
                            `retry-${item.id}`,
                          )
                        }
                        type="button"
                      >
                        <RotateCcw size={11} />
                        Retry
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <div aria-hidden className="scroll-mb-32 lg:scroll-mb-2" ref={endRef} />
      </div>
      {showNotes && !compact ? (
        <div className="hidden w-72 shrink-0 lg:flex lg:flex-col">
          <ProfileNotesBoard fresh={freshNotes} notes={notes} updating={notesUpdating} variant="side" />
        </div>
      ) : null}
      </div>

      {setupNeeded && (
        <p className="text-[0.7rem] text-[color:var(--almanac-ink-soft)]">
          Agent history and insights turn on once the latest database schema is applied.
        </p>
      )}
      {/* Input area: pinned to the bottom of the screen on phones (where the
          page scrolls); in place on desktop (where the chat box scrolls). */}
      <div className="sticky bottom-0 z-10 -mx-2 grid gap-2 bg-[color:var(--almanac-paper)] px-2 pb-2 pt-1 lg:static lg:mx-0 lg:bg-transparent lg:p-0">
      {showNotes ? (
        <div className={compact ? "" : "lg:hidden"}>
          <ProfileNotesBoard fresh={freshNotes} notes={notes} updating={notesUpdating} variant="strip" />
        </div>
      ) : null}
      {error && <p className="text-xs text-[#c4697a]">{error}</p>}

      {inputMode === "voice" ? (
        <VoiceControls
          compact={compact}
          fresh={fresh}
          notice={voiceOn ? null : voiceNotice}
          // One button: tap to start a conversation, tap again to pause it.
          onOrb={voiceOn ? pauseVoice : paused ? resumeVoice : startVoice}
          onSave={!voiceOn && hasProgress && !thinking && !preview ? wrapUp : undefined}
          onType={() => switchInputMode("text")}
          phase={voicePhase}
          stopped={paused}
        />
      ) : (
        <>
          {hasProgress && !thinking && !preview ? (
            <div className="flex justify-end">
              <button
                className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3 py-1 text-xs font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
                onClick={wrapUp}
                title="Review everything from this conversation that can be saved to your profile"
                type="button"
              >
                <BookmarkCheck size={13} />
                Wrap up &amp; save progress
              </button>
            </div>
          ) : null}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        {!preview && voiceSupported && (
          <button
            aria-label="Switch to voice"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
            onClick={() => {
              switchInputMode("voice");
              startVoice();
            }}
            title="Switch to voice"
            type="button"
          >
            <Mic size={17} />
          </button>
        )}
        <textarea
          className="max-h-32 min-h-[2.75rem] flex-1 resize-none rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3.5 py-2.5 text-sm text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder="What is on your mind today?"
          rows={1}
          value={input}
        />
        <button
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[color:var(--almanac-ink)] px-4 text-sm font-medium text-[color:var(--almanac-paper)] transition hover:opacity-90 disabled:opacity-60"
          disabled={thinking || !input.trim()}
          type="submit"
        >
          {thinking ? <Loader2 className="animate-spin" size={15} /> : <Sparkles size={15} />}
          Send
        </button>
      </form>
        </>
      )}
      </div>

      {importOpen && (
        <ResumeImportModal existingActivities={[]} existingAwards={[]} onClose={handleImportClose} />
      )}
    </section>
  );
}

/**
 * Voice-first controls: one orb that does the right thing for the moment,
 * a single caption, and two small buttons (Type, Stop). Stopping keeps the
 * conversation; tapping the orb again continues it.
 */
function VoiceControls({
  phase,
  stopped,
  fresh,
  compact,
  notice,
  onOrb,
  onType,
  onSave,
}: {
  phase: VoicePhase;
  /** Mic is off but a conversation is in progress (continue, don't restart). */
  stopped: boolean;
  fresh: boolean;
  compact: boolean;
  notice: string | null;
  onOrb?: () => void;
  onType: () => void;
  onSave?: () => void;
}) {
  const listening = phase === "listening" || phase === "hearing";
  const inConversation = phase !== "off";
  const caption =
    notice ??
    (phase === "connecting"
      ? "Connecting · tap to cancel"
      : phase === "speaking"
      ? "Talk anytime to interrupt · tap to pause"
      : phase === "hearing"
        ? "Hearing you · tap to pause"
        : phase === "listening"
          ? "Listening · tap to pause"
          : phase === "thinking"
            ? "Thinking · tap to pause"
            : stopped
              ? "Paused · tap to keep talking"
              : "Tap to start talking");
  const orbLabel = inConversation
    ? "Pause the conversation"
    : stopped
      ? "Continue the conversation"
      : "Start talking";
  const iconSize = compact ? 22 : 26;

  return (
    <div className="grid gap-2">
      {onSave ? (
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[color:var(--almanac-ink-soft)]">
          <span>Save what we covered?</span>
          <button
            className="inline-flex items-center gap-1 rounded-full border border-[color:var(--almanac-rule)] px-2.5 py-1 font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
            onClick={onSave}
            type="button"
          >
            <BookmarkCheck size={12} />
            Review &amp; save
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <button
          className="inline-flex items-center gap-1.5 justify-self-start rounded-full border border-[color:var(--almanac-rule)] px-3 py-1.5 text-xs font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
          onClick={onType}
          type="button"
        >
          <Keyboard size={13} />
          Type
        </button>

        <div className="flex flex-col items-center gap-1.5">
          <button
            aria-label={orbLabel}
            className={[
              "relative inline-flex items-center justify-center rounded-full transition duration-200 disabled:cursor-default",
              compact ? "size-14" : "size-16",
              phase === "speaking"
                ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                : listening
                  ? "bg-[#c4697a] text-white"
                  : phase === "thinking" || phase === "connecting"
                    ? "bg-[color:var(--almanac-ink)]/80 text-[color:var(--almanac-paper)]"
                    : stopped
                      ? "border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] text-[color:var(--almanac-ink)]"
                      : "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)] shadow-[0_8px_24px_rgba(31,36,51,0.25)]",
              phase === "hearing" ? "scale-110" : "",
              onOrb ? "hover:opacity-90" : "",
            ].join(" ")}
            disabled={!onOrb}
            onClick={onOrb}
            title={orbLabel}
            type="button"
          >
            {/* Halo: invites the first tap, shows listening, and the agent speaking. */}
            {(phase === "off" && !stopped && fresh) || listening || phase === "speaking" ? (
              <span
                aria-hidden
                className={[
                  "pointer-events-none absolute inset-0 rounded-full",
                  listening
                    ? "animate-ping bg-[#c4697a]/35"
                    : phase === "speaking"
                      ? "animate-pulse ring-8 ring-[color:var(--almanac-ink)]/15"
                      : "animate-ping bg-[color:var(--almanac-ink)]/15",
                ].join(" ")}
              />
            ) : null}
            {phase === "speaking" ? (
              <Volume2 size={iconSize} />
            ) : phase === "thinking" || phase === "connecting" ? (
              <Loader2 className="animate-spin" size={iconSize} />
            ) : stopped && !listening ? (
              <Play className="translate-x-0.5" size={iconSize} />
            ) : (
              <Mic size={iconSize} />
            )}
          </button>
          <p aria-live="polite" className="max-w-[16rem] text-center text-xs text-[color:var(--almanac-ink-soft)]">
            {caption}
          </p>
        </div>

        <span aria-hidden />
      </div>
    </div>
  );
}


/** Short, friendly date: "Today", "Tomorrow", "Fri", or "Dec 20". */
function dueLabel(date: string) {
  const d = new Date(`${date.slice(0, 10)}T00:00`);
  if (Number.isNaN(d.getTime())) return date;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return "Overdue";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return d.toLocaleDateString("en", { weekday: "short" });
  return d.toLocaleDateString("en", { month: "short", day: "numeric" });
}

/**
 * The Agent's home when no conversation is open: the daily plan's summary,
 * up to 3 next steps, what the agent did on its own (with Undo), and what's
 * coming up.
 */
function TodayView({
  plan,
  loading,
  doneSteps,
  recentAuto,
  comingUp,
  onChat,
  onOpen,
  onCompleteTask,
  onUndo,
}: {
  plan: TodayPlan | null;
  loading: boolean;
  doneSteps: Set<number>;
  recentAuto: RecentAuto[];
  comingUp: ComingUp[];
  onChat: (text: string) => void;
  onOpen: (tab: string) => void;
  onCompleteTask: (index: number, taskId: string) => void;
  onUndo: (id: string) => void;
}) {
  const steps = plan?.next_steps ?? [];
  const sectionTitle =
    "text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]";
  const pill =
    "shrink-0 rounded-lg border border-[color:var(--almanac-rule)] px-2.5 py-1 text-xs font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]";

  return (
    <div className="grid gap-3 rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-4">
      <div>
        <p className={`flex items-center gap-1.5 ${sectionTitle}`}>
          <Sparkles size={12} />
          Today
        </p>
        {loading ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-[color:var(--almanac-ink-soft)]">
            <Loader2 className="animate-spin" size={14} />
            Preparing your day…
          </p>
        ) : plan?.summary ? (
          <p className="mt-1.5 text-sm leading-6 text-[color:var(--almanac-ink)]">{plan.summary}</p>
        ) : null}
      </div>

      {steps.length ? (
        <ol className="grid gap-2">
          {steps.map((step, i) => {
            const done = doneSteps.has(i);
            return (
              <li
                className={[
                  "flex items-start justify-between gap-3 rounded-xl bg-[color:var(--almanac-paper-deep)] px-3 py-2.5",
                  done ? "opacity-55" : "",
                ].join(" ")}
                key={`${i}-${step.title}`}
              >
                <div className="min-w-0">
                  <p className={["text-sm font-medium text-[color:var(--almanac-ink)]", done ? "line-through" : ""].join(" ")}>
                    {step.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-5 text-[color:var(--almanac-ink-soft)]">{step.why}</p>
                </div>
                {done ? (
                  <span className="shrink-0 text-xs text-[color:var(--almanac-ink-soft)]">Done</span>
                ) : step.kind === "task" && step.task_id ? (
                  <button className={pill} onClick={() => onCompleteTask(i, step.task_id as string)} type="button">
                    Mark done
                  </button>
                ) : step.kind === "session" ? (
                  <button className={pill} onClick={() => onOpen("sessions")} type="button">
                    Start session
                  </button>
                ) : step.kind === "open" && step.tab ? (
                  <button className={pill} onClick={() => onOpen(step.tab as string)} type="button">
                    Open
                  </button>
                ) : (
                  <button className={pill} onClick={() => onChat(step.prompt || step.title)} type="button">
                    Talk it through
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}

      {recentAuto.length ? (
        <div>
          <p className={sectionTitle}>Done for you</p>
          <ul className="mt-1.5 grid gap-1">
            {recentAuto.slice(0, 5).map((a) => (
              <li className="flex items-center gap-2 text-xs text-[color:var(--almanac-ink)]" key={a.id}>
                <Check className="shrink-0 text-[#6f9e6f]" size={12} />
                <span className={["min-w-0 flex-1 truncate", a.undone ? "line-through opacity-60" : ""].join(" ")}>
                  {a.detail}
                </span>
                {a.undone ? (
                  <span className="text-[color:var(--almanac-ink-soft)]">undone</span>
                ) : (
                  <button className="font-medium underline-offset-2 hover:underline" onClick={() => onUndo(a.id)} type="button">
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {comingUp.length ? (
        <div>
          <p className={sectionTitle}>Coming up</p>
          <ul className="mt-1.5 grid gap-1">
            {comingUp.slice(0, 5).map((c) => (
              <li className="flex items-center justify-between gap-2 text-xs" key={`${c.kind}-${c.id}`}>
                <span className="min-w-0 truncate text-[color:var(--almanac-ink)]">
                  {c.kind === "goal" ? "Target: " : ""}
                  {c.title}
                </span>
                <span
                  className={[
                    "shrink-0",
                    dueLabel(c.date) === "Overdue" ? "text-[#c4697a]" : "text-[color:var(--almanac-ink-soft)]",
                  ].join(" ")}
                >
                  {dueLabel(c.date)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
