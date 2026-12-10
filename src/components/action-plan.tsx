"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CalendarPlus, Download, GripVertical, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";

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
  /** Where it came from, e.g. "From your conversation · Dec 10". */
  origin?: string;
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
// The student's drag-and-drop order per section (saved in this browser).
const ORDER_KEY = "cultvr-action-plan-order-v1";
type LegacyItem ={ id: string; text: string; done: boolean };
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
  const [order, setOrder] = useState<Partial<Record<Horizon, string[]>>>({});
  const [, startTransition] = useTransition();

  useEffect(() => {
    let stored: LegacyStore = {};
    let savedOrder: Partial<Record<Horizon, string[]>> = {};
    try {
      stored = parseLegacy(localStorage.getItem(LEGACY_KEY));
      const raw = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "{}");
      if (raw && typeof raw === "object") savedOrder = raw;
    } catch {
      // ignore unreadable storage
    }
    // Hydrate items saved in browser storage after mount (SSR-safe).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLegacy(stored);
    setOrder(savedOrder);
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
    ...tasks.map((t) => ({
      ...make("task", t.id, t.title, t.due_date, t.status === "done"),
      origin:
        t.source === "conversation"
          ? `From your conversation · ${new Date(t.created_at).toLocaleDateString("en", { month: "short", day: "numeric" })}`
          : undefined,
    })),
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

  // Student's drag-and-drop order first; anything new follows in default order.
  const byHorizon = (h: Horizon) => {
    const saved = order[h] ?? [];
    const rank = (i: PlanItem) => {
      const idx = saved.indexOf(i.key);
      return idx === -1 ? Number.POSITIVE_INFINITY : idx;
    };
    return items
      .filter((i) => i.horizon === h)
      .sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return sortItems(a, b);
      });
  };

  function reorder(h: Horizon, keys: string[]) {
    setOrder((prev) => {
      const next = { ...prev, [h]: keys };
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(next));
      } catch {
        // just won't persist
      }
      return next;
    });
  }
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
          <div className="mt-4">
            {now.length ? (
              <SortableList horizon="now" items={now} onReorder={reorder} rowProps={rowProps} />
            ) : (
              <p className="rounded-xl border border-dashed border-[color:var(--almanac-rule)] px-3 py-4 text-center text-sm text-[color:var(--almanac-ink-soft)]">
                Nothing due right now. Add a task, or ask the agent to help you plan your week.
              </p>
            )}
          </div>
          <AddTask />
        </section>

        {/* 2. Targets, all visible at once */}
        <section>
          <div className="grid gap-4 md:grid-cols-3">
            {COLUMNS.map((col) => {
              const list = byHorizon(col.id);
              return (
                <div
                  className="flex flex-col rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4"
                  key={col.id}
                >
                  <h2 className="font-serif text-2xl leading-tight">{col.title}</h2>
                  <p className="mt-0.5 text-xs text-[color:var(--almanac-ink-soft)]">{col.hint}</p>
                  <div className="mt-3">
                    {list.length ? (
                      <SortableList compact horizon={col.id} items={list} onReorder={reorder} rowProps={rowProps} />
                    ) : (
                      <p className="py-2 text-xs text-[color:var(--almanac-ink-soft)]">No targets yet.</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <AddTarget />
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
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.key });
  return (
    <li
      className={[
        "relative flex items-start gap-2 rounded-xl border border-[color:var(--almanac-rule)] py-2.5 pl-1 pr-3",
        compact ? "bg-[color:var(--almanac-paper)]" : "bg-[color:var(--almanac-paper-deep)]",
        isDragging ? "z-10 shadow-[0_10px_24px_rgba(31,36,51,0.18)]" : "",
        item.done && !isDragging ? "opacity-55" : "",
      ].join(" ")}
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        aria-label={`Drag to reorder: ${item.title}`}
        className="-my-1 shrink-0 cursor-grab touch-none self-stretch rounded-md px-0.5 text-[color:var(--almanac-ink-soft)] opacity-60 transition hover:bg-black/[0.04] hover:opacity-100 active:cursor-grabbing"
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} />
      </button>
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
        {item.origin ? (
          <p className="mt-0.5 flex items-center gap-1 text-[0.66rem] text-[color:var(--almanac-ink-soft)]">
            <Sparkles size={10} />
            {item.origin}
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

type RowProps = Omit<Parameters<typeof PlanRow>[0], "item" | "compact">;

/** A drag-to-reorder list; scrolls once it holds more than five items. */
function SortableList({
  horizon,
  items,
  compact = false,
  onReorder,
  rowProps,
}: {
  horizon: Horizon;
  items: PlanItem[];
  compact?: boolean;
  onReorder: (h: Horizon, keys: string[]) => void;
  rowProps: RowProps;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = items.map((i) => i.key);

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = keys.indexOf(String(active.id));
    const to = keys.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    onReorder(horizon, arrayMove(keys, from, to));
  }

  return (
    <DndContext
      collisionDetection={closestCenter}
      id={`plan-${horizon}`}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={onDragEnd}
      sensors={sensors}
    >
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        <ul
          className={[
            "grid gap-2",
            items.length > 5 ? "max-h-[21rem] overflow-y-auto overscroll-contain pr-1" : "",
          ].join(" ")}
        >
          {items.map((item) => (
            <PlanRow compact={compact} item={item} key={item.key} {...rowProps} />
          ))}
        </ul>
      </SortableContext>
      {items.length > 5 ? (
        <p className="mt-1.5 text-[0.68rem] text-[color:var(--almanac-ink-soft)]">
          {items.length} items · scroll to see all
        </p>
      ) : null}
    </DndContext>
  );
}

const inputClass =
  "h-10 w-full rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3 text-sm outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]";

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-[color:var(--almanac-rule)] px-4 text-sm font-medium transition hover:bg-black/[0.04]"
      onClick={onClick}
      type="button"
    >
      <Plus size={14} />
      {label}
    </button>
  );
}

function AddPanel({
  children,
  onCancel,
  onSubmit,
  pending,
  canSave,
  saveLabel,
}: {
  children: ReactNode;
  onCancel: () => void;
  onSubmit: () => void;
  pending: boolean;
  canSave: boolean;
  saveLabel: string;
}) {
  return (
    <form
      className="mt-3 grid gap-3 rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-3.5"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (canSave && !pending) onSubmit();
      }}
    >
      {children}
      <div className="flex gap-2">
        <button
          className="inline-flex h-9 items-center gap-1 rounded-lg bg-[color:var(--almanac-ink)] px-4 text-sm font-medium text-[color:var(--almanac-paper)] transition hover:opacity-90 disabled:opacity-50"
          disabled={pending || !canSave}
          type="submit"
        >
          {saveLabel}
        </button>
        <button
          className="h-9 rounded-lg px-3 text-sm text-[color:var(--almanac-ink-soft)] transition hover:bg-black/[0.04]"
          onClick={onCancel}
          type="button"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function OptionalDate({
  label,
  type,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  label: string;
  type: "date" | "month";
  value: string | null;
  onChange: (v: string | null) => void;
  min?: string;
  max?: string;
  hint?: string;
}) {
  if (value === null) {
    return (
      <button
        className="inline-flex items-center gap-1.5 justify-self-start text-sm font-medium text-[color:var(--almanac-ink)] underline-offset-2 hover:underline"
        onClick={() => onChange("")}
        type="button"
      >
        <CalendarPlus size={14} />
        {label}
        {hint ? <span className="font-normal text-[color:var(--almanac-ink-soft)]">· {hint}</span> : null}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <input
        aria-label={label}
        autoFocus
        className={`${inputClass} max-w-[12rem]`}
        max={max}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        value={value}
      />
      <button
        aria-label="Remove date"
        className="rounded-full p-1.5 text-[color:var(--almanac-ink-soft)] transition hover:bg-black/[0.05]"
        onClick={() => onChange(null)}
        type="button"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function useAdder(kind: "task" | "target") {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [pending, startTransition] = useTransition();
  function close() {
    setOpen(false);
    setTitle("");
  }
  function save(fd: FormData, after: () => void) {
    fd.set("title", title.trim());
    startTransition(async () => {
      try {
        await (kind === "task" ? createTask(fd) : createGoal(fd));
        toast.success(kind === "task" ? "Task added." : "Target added.");
        close();
        after();
      } catch {
        toast.error("Couldn't add that. Please try again.");
      }
    });
  }
  return { open, setOpen, title, setTitle, pending, close, save, canSave: title.trim().length >= 2 };
}

function AddTask() {
  const a = useAdder("task");
  const [date, setDate] = useState<string | null>(null);
  if (!a.open) return <AddButton label="Add task" onClick={() => a.setOpen(true)} />;
  return (
    <AddPanel
      canSave={a.canSave}
      onCancel={() => {
        a.close();
        setDate(null);
      }}
      onSubmit={() => {
        const fd = new FormData();
        if (date) fd.set("due_date", date);
        a.save(fd, () => setDate(null));
      }}
      pending={a.pending}
      saveLabel="Add task"
    >
      <input
        aria-label="Task"
        autoFocus
        className={inputClass}
        maxLength={160}
        onChange={(e) => a.setTitle(e.target.value)}
        placeholder="What do you need to do?"
        value={a.title}
      />
      <OptionalDate label="Add due date" onChange={setDate} type="date" value={date} />
    </AddPanel>
  );
}

const HORIZON_CHOICES: Array<{ id: Exclude<Horizon, "now">; label: string }> = [
  { id: "monthly", label: "Monthly" },
  { id: "year", label: "1-year" },
  { id: "longterm", label: "Long-term" },
];

/** Month range that keeps a target in the section the student picked. */
function monthRange(h: Exclude<Horizon, "now">) {
  // Classify each upcoming month exactly as the target will be filed (by its
  // end-of-month date), so the picker never offers a month that lands in
  // another column.
  const t = startOfToday();
  const months: string[] = [];
  for (let n = 0; n <= 30; n++) {
    const key = monthKey(new Date(t.getFullYear(), t.getMonth() + n, 1));
    const lands = horizonFor(endOfMonth(key), "goal");
    if (lands === h) months.push(key);
  }
  return { min: months[0] ?? monthKey(t), max: h === "longterm" ? undefined : months[months.length - 1] };
}

function AddTarget() {
  const a = useAdder("target");
  const [horizon, setHorizon] = useState<Exclude<Horizon, "now">>("monthly");
  const [month, setMonth] = useState<string | null>(null);
  if (!a.open) return <AddButton label="Add target" onClick={() => a.setOpen(true)} />;

  const range = monthRange(horizon);
  const inRange = (v: string) => v >= range.min && (!range.max || v <= range.max);
  const preferred = horizon === "longterm" ? null : defaultMonth(horizon === "monthly" ? 1 : 6);
  const fallback = preferred === null ? null : inRange(preferred) ? preferred : range.min;

  return (
    <AddPanel
      canSave={a.canSave}
      onCancel={() => {
        a.close();
        setMonth(null);
      }}
      onSubmit={() => {
        const fd = new FormData();
        // Monthly and 1-year targets need a month to land in the right section.
        const chosen = month && inRange(month) ? month : fallback;
        if (chosen) fd.set("target_date", endOfMonth(chosen));
        a.save(fd, () => setMonth(null));
      }}
      pending={a.pending}
      saveLabel="Add target"
    >
      <input
        aria-label="Target"
        autoFocus
        className={inputClass}
        maxLength={160}
        onChange={(e) => a.setTitle(e.target.value)}
        placeholder="What do you want to achieve?"
        value={a.title}
      />
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Timeframe">
        {HORIZON_CHOICES.map((c) => (
          <button
            aria-checked={horizon === c.id}
            className={[
              "h-8 rounded-full border px-3.5 text-sm transition",
              horizon === c.id
                ? "border-[color:var(--almanac-ink)] bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                : "border-[color:var(--almanac-rule)] hover:bg-black/[0.04]",
            ].join(" ")}
            key={c.id}
            onClick={() => {
              setHorizon(c.id);
              setMonth((m) => (m === null ? null : ""));
            }}
            role="radio"
            type="button"
          >
            {c.label}
          </button>
        ))}
      </div>
      <OptionalDate
        hint={fallback ? `otherwise ${monthLabel(fallback)}` : "optional"}
        label="Add target month"
        max={range.max}
        min={range.min}
        onChange={setMonth}
        type="month"
        value={month}
      />
    </AddPanel>
  );
}
