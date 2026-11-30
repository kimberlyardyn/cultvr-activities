"use client";

import { Download, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, useTransition, type FormEvent } from "react";

import {
  createGoal,
  createTask,
  deleteTask,
  toggleGoalStatus,
  toggleTask,
} from "@/app/dashboard/actions";
import { GoalDeleteButton, nextHidden } from "@/components/goal-delete-button";
import { toast } from "@/components/toast";
import { PdfDoc, docTitle } from "@/lib/pdf-doc";
import type { Goal, StudentTask, WeeklyChallenge } from "@/lib/types";

/**
 * Action Plan — everything a student is working toward on one page:
 *   1. Now: current tasks + anything due this week
 *   2. Monthly / 1-year / Long-term targets, side by side
 *   3. Timeline: the next 12 months, then anything dated further out
 * Goals and tasks come from the database (including ones the agent adds);
 * items saved by older versions of this page (browser storage) still show.
 */

type Horizon = "now" | "monthly" | "year" | "longterm";
type Kind = "task" | "goal" | "challenge" | "legacy";

type PlanItem = {
  key: string;
  kind: Kind;
  id: string;
  title: string;
  date: string | null;
  done: boolean;
  serverDone: boolean;
  horizon: Horizon;
  legacy?: { window: string; section: string };
};

const KIND_META: Record<Kind, { label: string; color: string }> = {
  task: { label: "Task", color: "#7A86A8" },
  goal: { label: "Target", color: "#C97A5D" },
  challenge: { label: "Challenge", color: "#E0B26B" },
  legacy: { label: "Note", color: "#9AA0AE" },
};

const COLUMNS: Array<{ id: Exclude<Horizon, "now">; title: string; hint: string; monthsAhead: number }> = [
  { id: "monthly", title: "Monthly targets", hint: "Due in the next two months", monthsAhead: 1 },
  { id: "year", title: "1-year targets", hint: "Due within a year", monthsAhead: 6 },
  { id: "longterm", title: "Long-term targets", hint: "Further out, or no date yet", monthsAhead: 24 },
];

// Items saved by the previous Action Plan (and by the dashboard / Guided
// Sessions "add to action plan" shortcuts) live in browser storage.
const LEGACY_KEY = "cultvr-action-plan-v3";
const LEGACY_HORIZON: Record<string, Horizon> = {
  weekly: "now",
  monthly: "monthly",
  "1year": "year",
  longterm: "longterm",
};
type LegacyItem = { id: string; text: string; done: boolean };
type LegacyStore = Record<string, Record<string, LegacyItem[]>>;

// ── dates ────────────────────────────────────────────────────────────────────

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(value);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1);
}

function daysUntil(value: string): number | null {
  const d = parseDay(value);
  return d ? Math.round((d.getTime() - startOfToday().getTime()) / 86_400_000) : null;
}

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en", { month: "short", year: "numeric" });
}

function endOfMonth(key: string) {
  const [y, m] = key.split("-").map(Number);
  return `${key}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}

function defaultMonth(monthsAhead: number) {
  const today = startOfToday();
  const daysLeft = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
  // "Monthly" defaults to this month unless it's nearly over.
  const ahead = monthsAhead === 1 && daysLeft >= 8 ? 0 : monthsAhead;
  return monthKey(new Date(today.getFullYear(), today.getMonth() + ahead, 1));
}

function horizonFor(date: string | null, kind: Kind): Horizon {
  const d = date ? daysUntil(date) : null;
  if (d === null) return kind === "task" ? "now" : "longterm";
  if (d <= 7) return "now";
  if (d <= 62) return "monthly";
  if (d <= 366) return "year";
  return "longterm";
}

function dateLabel(item: PlanItem) {
  if (!item.date) return item.kind === "task" ? "No due date" : item.kind === "goal" ? "No date yet" : "";
  const d = daysUntil(item.date);
  const parsed = parseDay(item.date);
  if (d === null || !parsed) return "";
  if (item.kind === "goal") {
    const label = `By ${monthLabel(monthKey(parsed))}`;
    return d < 0 && !item.done ? `${label} · overdue` : label;
  }
  if (item.kind === "challenge") return "This week";
  const day = parsed.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    ...(parsed.getFullYear() !== startOfToday().getFullYear() ? { year: "numeric" } : {}),
  });
  if (d < 0 && !item.done) return `Overdue · ${day}`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due ${day}`;
}

function sortItems(a: PlanItem, b: PlanItem) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.date && b.date) return a.date.localeCompare(b.date);
  if (a.date || b.date) return a.date ? -1 : 1;
  return a.title.localeCompare(b.title);
}

function parseLegacy(raw: string | null): LegacyStore {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as LegacyStore;
    const out: LegacyStore = {};
    for (const [w, sections] of Object.entries(parsed ?? {})) {
      if (!sections || typeof sections !== "object") continue;
      out[w] = {};
      for (const [s, arr] of Object.entries(sections)) {
        if (Array.isArray(arr)) {
          out[w][s] = arr.filter((i) => i && typeof i.text === "string" && typeof i.id === "string");
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

// ── view ─────────────────────────────────────────────────────────────────────

export function ActionPlan({
  goals,
  tasks,
  weeklyChallenges,
  ownerName,
}: {
  goals: Goal[];
  tasks: StudentTask[];
  weeklyChallenges: WeeklyChallenge[];
  ownerName: string;
}) {
  const [legacy, setLegacy] = useState<LegacyStore>({});
  // Optimistic done/undone toggles, keyed by item, until the server catches up.
  const [overrides, setOverrides] = useState<Record<string, { from: boolean; to: boolean }>>({});
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  useEffect(() => {
    let stored: LegacyStore = {};
    try {
      stored = parseLegacy(localStorage.getItem(LEGACY_KEY));
    } catch {
      stored = {};
    }
    // Hydrate items saved in browser storage after mount (SSR-safe).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLegacy(stored);
  }, []);

  function make(kind: Kind, id: string, title: string, date: string | null, serverDone: boolean): PlanItem {
    const key = `${kind}:${id}`;
    const o = overrides[key];
    return {
      key,
      kind,
      id,
      title,
      date,
      serverDone,
      done: o && o.from === serverDone ? o.to : serverDone,
      horizon: horizonFor(date, kind),
    };
  }

  const items: PlanItem[] = [
    ...tasks.map((t) => make("task", t.id, t.title, t.due_date, t.status === "done")),
    ...goals.map((g) =>
      make("goal", g.id, g.title, g.target_date, g.status === "achieved" || g.status === "completed"),
    ),
    ...weeklyChallenges
      .filter((c) => c.status === "active")
      .map((c) => ({ ...make("challenge", c.id, c.title, null, false), horizon: "now" as Horizon })),
    ...Object.entries(legacy).flatMap(([w, sections]) =>
      Object.entries(sections).flatMap(([s, arr]) =>
        arr.map((it) => ({
          ...make("legacy", it.id, it.text, null, it.done),
          horizon: LEGACY_HORIZON[w] ?? "longterm",
          legacy: { window: w, section: s },
        })),
      ),
    ),
  ].filter((item) => !hidden.has(item.key));

  const byHorizon = (h: Horizon) => items.filter((i) => i.horizon === h).sort(sortItems);
  const now = byHorizon("now");

  // ── timeline ──
  const today = startOfToday();
  const months = Array.from({ length: 12 }, (_, i) =>
    monthKey(new Date(today.getFullYear(), today.getMonth() + i, 1)),
  );
  const dated = items.filter((i) => i.date && (i.kind === "task" || i.kind === "goal"));
  const byMonth = new Map<string, PlanItem[]>();
  for (const i of dated) {
    const d = parseDay(i.date as string);
    if (!d) continue;
    const key = monthKey(d);
    byMonth.set(key, [...(byMonth.get(key) ?? []), i].sort(sortItems));
  }
  const overdue = dated
    .filter((i) => !i.done && (i.date as string) < `${months[0]}-01`)
    .sort(sortItems);
  const furtherOut = [...byMonth.keys()].filter((k) => k > months[11]).sort();
  const undatedTargets = items.filter((i) => i.kind === "goal" && !i.date).length;

  // ── actions ──
  function updateLegacy(fn: (s: LegacyStore) => LegacyStore) {
    setLegacy((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem(LEGACY_KEY, JSON.stringify(next));
      } catch {
        // just won't persist
      }
      return next;
    });
  }

  function toggle(item: PlanItem) {
    if (item.kind === "challenge") return;
    if (item.kind === "legacy" && item.legacy) {
      const { window: w, section: s } = item.legacy;
      updateLegacy((prev) => ({
        ...prev,
        [w]: { ...prev[w], [s]: prev[w][s].map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)) },
      }));
      return;
    }
    const next = !item.done;
    const setOverride = (to: boolean) =>
      setOverrides((o) => ({ ...o, [item.key]: { from: item.serverDone, to } }));
    setOverride(next);
    const fd = new FormData();
    fd.set("id", item.id);
    if (item.kind === "task") fd.set("status", item.done ? "done" : "todo");
    else fd.set("status", item.done ? "achieved" : "active");
    startTransition(async () => {
      try {
        await (item.kind === "task" ? toggleTask(fd) : toggleGoalStatus(fd));
      } catch {
        setOverride(item.done);
        toast.error("Couldn't update that. Please try again.");
      }
    });
  }

  function removeTask(item: PlanItem) {
    if (!window.confirm(`Delete the task "${item.title}"? This can't be undone.`)) return;
    setHidden((prev) => nextHidden(prev, item.key, true));
    const fd = new FormData();
    fd.set("id", item.id);
    startTransition(async () => {
      try {
        await deleteTask(fd);
        toast.success("Task deleted.");
      } catch {
        setHidden((prev) => nextHidden(prev, item.key, false));
        toast.error("Couldn't delete that task. Please try again.");
      }
    });
  }

  function removeLegacy(item: PlanItem) {
    if (!item.legacy) return;
    if (!window.confirm(`Remove "${item.title}" from your plan?`)) return;
    const { window: w, section: s } = item.legacy;
    updateLegacy((prev) => ({
      ...prev,
      [w]: { ...prev[w], [s]: prev[w][s].filter((i) => i.id !== item.id) },
    }));
  }

  function exportPdf() {
    const pdf = new PdfDoc();
    pdf.add({ type: "title", text: docTitle(ownerName, "Action Plan") });
    pdf.add({ type: "rule" });
    const section = (title: string, list: PlanItem[]) => {
      if (!list.length) return;
      pdf.add({ type: "heading", text: title });
      for (const i of list) {
        const when = dateLabel(i);
        pdf.add({
          type: "bullet",
          text: `${i.done ? "[x] " : "[ ] "}${i.title}${when ? ` — ${when}` : ""} (${KIND_META[i.kind].label})`,
        });
      }
      pdf.add({ type: "space" });
    };
    section("Now", now);
    for (const c of COLUMNS) section(c.title, byHorizon(c.id));
    const timelineMonths = [...months, ...furtherOut].filter((k) => byMonth.get(k)?.length);
    if (timelineMonths.length) {
      pdf.add({ type: "heading", text: "Timeline" });
      for (const k of timelineMonths) {
        pdf.add({ type: "subheading", text: monthLabel(k) });
        for (const i of byMonth.get(k) ?? []) pdf.add({ type: "bullet", text: `${i.title} (${KIND_META[i.kind].label})` });
      }
    }
    pdf.save(docTitle(ownerName, "Action Plan").replace(/[^a-z0-9]+/gi, "-").toLowerCase());
    toast.success("Action Plan downloaded as PDF.");
  }

  const rowProps = {
    onToggle: toggle,
    onDeleteTask: removeTask,
    onDeleteLegacy: removeLegacy,
    onHideGoal: (key: string, hide: boolean) => setHidden((prev) => nextHidden(prev, key, hide)),
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
      <header className="flex flex-col gap-5 border-b border-[color:var(--almanac-rule)] px-5 py-7 md:flex-row md:items-end md:justify-between md:px-9">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-[color:var(--almanac-ink-soft)]">Plan</p>
          <h1 className="mt-2 font-serif text-4xl leading-none md:text-5xl">
            Your <span className="text-[color:var(--almanac-sage)]">action plan</span>
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
            Everything you&apos;re working toward, on one page. Tasks and targets you or the agent add
            show up here automatically.
          </p>
        </div>
        {items.length ? (
          <button
            className="inline-flex h-10 items-center gap-2 self-start rounded-full border border-[color:var(--almanac-rule)] px-4 text-sm font-medium transition hover:bg-black/[0.04] md:self-auto"
            onClick={exportPdf}
            type="button"
          >
            <Download size={15} />
            Export
          </button>
        ) : null}
      </header>

      <div className="grid gap-6 px-5 py-6 md:px-9">
        {/* 1. Now */}
        <section className="rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-5 md:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-serif text-3xl leading-tight">Now</h2>
            <p className="text-xs text-[color:var(--almanac-ink-soft)]">
              Current tasks, plus anything due this week
            </p>
          </div>
          <ul className="mt-4 grid gap-2">
            {now.map((item) => (
              <PlanRow item={item} key={item.key} {...rowProps} />
            ))}
            {!now.length ? (
              <li className="rounded-xl border border-dashed border-[color:var(--almanac-rule)] px-3 py-4 text-center text-sm text-[color:var(--almanac-ink-soft)]">
                Nothing due right now. Add a task below, or ask the agent to help you plan your week.
              </li>
            ) : null}
          </ul>
          <AddForm kind="task" placeholder="Add a task…" />
        </section>

        {/* 2. Targets, all visible at once */}
        <section className="grid gap-4 md:grid-cols-3">
          {COLUMNS.map((col) => {
            const list = byHorizon(col.id);
            return (
              <div
                className="flex flex-col rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4"
                key={col.id}
              >
                <h2 className="font-serif text-2xl leading-tight">{col.title}</h2>
                <p className="mt-0.5 text-xs text-[color:var(--almanac-ink-soft)]">{col.hint}</p>
                <ul className="mt-3 grid gap-2">
                  {list.map((item) => (
                    <PlanRow compact item={item} key={item.key} {...rowProps} />
                  ))}
                  {!list.length ? (
                    <li className="py-2 text-xs text-[color:var(--almanac-ink-soft)]">No targets yet.</li>
                  ) : null}
                </ul>
                <div className="mt-auto">
                  <AddForm defaultMonth={defaultMonth(col.monthsAhead)} kind="target" placeholder="Add a target…" />
                </div>
              </div>
            );
          })}
        </section>

        {/* 3. Timeline */}
        <section className="rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-5 md:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-serif text-3xl leading-tight">Timeline</h2>
            <p className="text-xs text-[color:var(--almanac-ink-soft)]">The next 12 months, then anything further out</p>
          </div>

          <ol className="mt-5 ml-1.5 border-l border-[color:var(--almanac-rule)]">
            {overdue.length ? (
              <TimelineRow items={overdue} label="Overdue" tone="overdue" />
            ) : null}
            {months.map((k, i) => (
              <TimelineRow current={i === 0} items={byMonth.get(k) ?? []} key={k} label={monthLabel(k)} />
            ))}
            {furtherOut.length ? (
              <li className="relative pb-3 pl-6 pt-1">
                <span className="text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
                  Further out
                </span>
              </li>
            ) : null}
            {furtherOut.map((k) => (
              <TimelineRow emphasize items={byMonth.get(k) ?? []} key={k} label={monthLabel(k)} />
            ))}
          </ol>
          {undatedTargets ? (
            <p className="mt-2 text-xs text-[color:var(--almanac-ink-soft)]">
              {undatedTargets} target{undatedTargets === 1 ? " has" : "s have"} no date yet. Give{" "}
              {undatedTargets === 1 ? "it" : "them"} a target month to place {undatedTargets === 1 ? "it" : "them"} on the
              timeline.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

// ── pieces ───────────────────────────────────────────────────────────────────

function PlanRow({
  item,
  compact = false,
  onToggle,
  onDeleteTask,
  onDeleteLegacy,
  onHideGoal,
}: {
  item: PlanItem;
  compact?: boolean;
  onToggle: (item: PlanItem) => void;
  onDeleteTask: (item: PlanItem) => void;
  onDeleteLegacy: (item: PlanItem) => void;
  onHideGoal: (key: string, hide: boolean) => void;
}) {
  const meta = KIND_META[item.kind];
  const when = dateLabel(item);
  const overdue = !item.done && when.toLowerCase().includes("overdue");
  return (
    <li
      className={[
        "flex items-start gap-2.5 rounded-xl border border-[color:var(--almanac-rule)] px-3 py-2.5",
        compact ? "bg-[color:var(--almanac-paper)]" : "bg-[color:var(--almanac-paper-deep)]",
        item.done ? "opacity-55" : "",
      ].join(" ")}
    >
      {item.kind === "challenge" ? (
        <span className="mt-1 size-3.5 shrink-0 rounded-full" style={{ backgroundColor: meta.color }} />
      ) : (
        <button
          aria-label={item.done ? `Mark "${item.title}" not done` : `Mark "${item.title}" done`}
          aria-pressed={item.done}
          className="mt-0.5 size-4 shrink-0 rounded-full border-2 transition"
          onClick={() => onToggle(item)}
          style={{ borderColor: meta.color, backgroundColor: item.done ? meta.color : "transparent" }}
          type="button"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className={["text-[0.85rem] leading-snug", item.done ? "line-through" : ""].join(" ")}>{item.title}</p>
        {when ? (
          <p className={["mt-0.5 text-[0.7rem]", overdue ? "text-[#c4697a]" : "text-[color:var(--almanac-ink-soft)]"].join(" ")}>
            {when}
          </p>
        ) : null}
      </div>
      <span
        className="shrink-0 self-start rounded-full px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-[0.1em]"
        style={{ backgroundColor: `${meta.color}22`, color: meta.color }}
      >
        {meta.label}
      </span>
      {item.kind === "goal" ? (
        <span className="-my-1 -mr-1.5 self-start">
          <GoalDeleteButton
            goalId={item.id}
            goalTitle={item.title}
            onDeleted={() => onHideGoal(item.key, true)}
            onRestore={() => onHideGoal(item.key, false)}
            size={12}
          />
        </span>
      ) : item.kind === "task" || item.kind === "legacy" ? (
        <button
          aria-label={`Delete: ${item.title}`}
          className="-my-1 -mr-1.5 shrink-0 self-start rounded-full p-1.5 text-[color:var(--almanac-ink-soft)] transition hover:bg-red-500/10 hover:text-red-600"
          onClick={() => (item.kind === "task" ? onDeleteTask(item) : onDeleteLegacy(item))}
          title="Delete"
          type="button"
        >
          <Trash2 size={12} />
        </button>
      ) : null}
    </li>
  );
}

function TimelineRow({
  label,
  items,
  current = false,
  emphasize = false,
  tone,
}: {
  label: string;
  items: PlanItem[];
  current?: boolean;
  emphasize?: boolean;
  tone?: "overdue";
}) {
  return (
    <li className="relative pb-5 pl-6">
      <span
        className={[
          "absolute -left-[6px] top-1 size-3 rounded-full border-2",
          current
            ? "border-[color:var(--almanac-butter)] bg-[color:var(--almanac-butter)]"
            : tone === "overdue"
              ? "border-[#c4697a] bg-[#c4697a]"
              : items.length
                ? "border-[color:var(--almanac-ink)] bg-[color:var(--almanac-paper)]"
                : "border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)]",
        ].join(" ")}
      />
      <p
        className={[
          "flex items-center gap-2 leading-none",
          emphasize ? "font-serif text-xl" : "text-sm font-medium",
          tone === "overdue" ? "text-[#c4697a]" : "",
          items.length || current ? "" : "text-[color:var(--almanac-ink-soft)]",
        ].join(" ")}
      >
        {label}
        {current ? (
          <span className="rounded-full bg-[color:var(--almanac-butter)]/30 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-[0.1em] text-[color:var(--almanac-ink)]">
            This month
          </span>
        ) : null}
      </p>
      {items.length ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {items.map((i) => {
            const d = i.date ? parseDay(i.date) : null;
            return (
              <li
                className={[
                  "inline-flex items-center gap-1.5 rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-2.5 py-1 text-xs",
                  i.done ? "line-through opacity-55" : "",
                ].join(" ")}
                key={i.key}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: KIND_META[i.kind].color }} />
                {i.title}
                {d && i.kind === "task" ? (
                  <span className="whitespace-nowrap text-[color:var(--almanac-ink-soft)]">
                    · {d.toLocaleDateString("en", { month: "short", day: "numeric" })}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

function AddForm({
  kind,
  placeholder,
  defaultMonth: initialMonth = "",
}: {
  kind: "task" | "target";
  placeholder: string;
  defaultMonth?: string;
}) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(kind === "target" ? initialMonth : "");
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = title.trim();
    if (text.length < 2 || pending) return;
    const fd = new FormData();
    fd.set("title", text);
    if (kind === "task" && date) fd.set("due_date", date);
    if (kind === "target" && date) fd.set("target_date", endOfMonth(date));
    startTransition(async () => {
      try {
        await (kind === "task" ? createTask(fd) : createGoal(fd));
        setTitle("");
        toast.success(kind === "task" ? "Task added." : "Target added.");
      } catch {
        toast.error("Couldn't add that. Please try again.");
      }
    });
  }

  return (
    <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={submit}>
      <input
        aria-label={placeholder.replace("…", "")}
        className="h-9 min-w-[8rem] flex-1 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3 text-sm outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
        maxLength={160}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={placeholder}
        value={title}
      />
      <input
        aria-label={kind === "task" ? "Due date (optional)" : "Target month"}
        className="h-9 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-2 text-xs text-[color:var(--almanac-ink)] outline-none focus:border-[color:var(--almanac-olive)]"
        onChange={(e) => setDate(e.target.value)}
        title={kind === "task" ? "Due date (optional)" : "Target month"}
        type={kind === "task" ? "date" : "month"}
        value={date}
      />
      <button
        className="inline-flex h-9 items-center gap-1 rounded-lg bg-[color:var(--almanac-ink)] px-3 text-xs font-medium text-[color:var(--almanac-paper)] transition hover:opacity-90 disabled:opacity-50"
        disabled={pending || title.trim().length < 2}
        type="submit"
      >
        <Plus size={13} />
        Add
      </button>
    </form>
  );
}
