"use client";

import { ChevronDown, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";

import { createNote, deleteNote, updateNote } from "@/app/dashboard/actions";
import { toast } from "@/components/toast";
import type { Activity, Award, Note } from "@/lib/types";

/**
 * Notes — the home for working material: research the agent looked up,
 * brainstorms, essay ideas, reflections and plans. (The Timeline is kept for
 * achievements and milestones.)
 */

const SUGGESTED_CATEGORIES = ["Research", "Brainstorm", "Essay Idea", "Planning", "Reflection"];

function noteDate(n: Note) {
  return n.updated_at ?? n.created_at;
}

function prettyDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function categoryOf(n: Note) {
  return (n.category || "Reflection").trim() || "Reflection";
}

// Markdown links, bare URLs, and checklist markers → readable, clickable text.
const LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>\]]+[^\s)<>\].,;:!?'"])/g;

function RichText({ text }: { text: string }) {
  const cleaned = text.replace(/^\s*[-*] \[[xX]\] /gm, "☑ ").replace(/^\s*[-*] \[ \] /gm, "☐ ");
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of cleaned.matchAll(LINK_RE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(cleaned.slice(last, index));
    const url = match[2] ?? match[3];
    const label = match[1] ?? url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    parts.push(
      <a
        className="break-words text-[color:var(--almanac-olive)] underline underline-offset-2 hover:opacity-80"
        href={url}
        key={`${index}-${url}`}
        rel="noopener noreferrer"
        target="_blank"
      >
        {label}
      </a>,
    );
    last = index + match[0].length;
  }
  if (last < cleaned.length) parts.push(cleaned.slice(last));
  return <>{parts}</>;
}

/** Plain-text preview: links reduced to their labels. */
function previewText(text: string) {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1")
    .replace(/^\s*[-*] \[[xX]\] /gm, "☑ ")
    .replace(/^\s*[-*] \[ \] /gm, "☐ ");
}

export function NotesView({
  notes,
  activities,
  awards,
}: {
  notes: Note[];
  activities: Activity[];
  awards: Award[];
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  const activityName = new Map(activities.map((a) => [a.id, a.name]));
  const awardName = new Map(awards.map((a) => [a.id, a.name]));
  const linksOf = (n: Note) => {
    const activityIds = n.activityIds ?? (n.activity_id ? [n.activity_id] : []);
    const awardIds = n.awardIds ?? (n.award_id ? [n.award_id] : []);
    return [
      ...activityIds.map((id) => activityName.get(id)).filter(Boolean),
      ...awardIds.map((id) => awardName.get(id)).filter(Boolean),
    ] as string[];
  };

  const visible = notes
    .filter((n) => !hidden.has(n.id))
    .sort((a, b) => noteDate(b).localeCompare(noteDate(a)));

  const counts = new Map<string, number>();
  for (const n of visible) counts.set(categoryOf(n), (counts.get(categoryOf(n)) ?? 0) + 1);
  const categories = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);

  const q = query.trim().toLowerCase();
  const shown = visible.filter(
    (n) =>
      (!category || categoryOf(n) === category) &&
      (!q || `${n.title} ${n.body} ${categoryOf(n)} ${linksOf(n).join(" ")}`.toLowerCase().includes(q)),
  );

  function remove(n: Note) {
    if (!window.confirm(`Delete the note "${n.title || "Untitled note"}"? This can't be undone.`)) return;
    setHidden((prev) => new Set(prev).add(n.id));
    const fd = new FormData();
    fd.set("id", n.id);
    startTransition(async () => {
      try {
        await deleteNote(fd);
        toast.success("Note deleted.");
      } catch {
        setHidden((prev) => {
          const next = new Set(prev);
          next.delete(n.id);
          return next;
        });
        toast.error("Couldn't delete that note. Please try again.");
      }
    });
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
      <header className="flex flex-col gap-5 border-b border-[color:var(--almanac-rule)] px-5 py-7 md:flex-row md:items-end md:justify-between md:px-9">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-[color:var(--almanac-ink-soft)]">Notes</p>
          <h1 className="mt-2 font-serif text-4xl leading-none md:text-5xl">
            Your <span className="text-[color:var(--almanac-sage)]">notes</span>
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
            Research, ideas, reflections and plans. Everything you or the agent save lands here.
          </p>
        </div>
        {!creating ? (
          <button
            className="inline-flex h-10 items-center gap-2 self-start rounded-full bg-[color:var(--almanac-ink)] px-4 text-sm font-medium text-[color:var(--almanac-paper)] transition hover:opacity-90 md:self-auto"
            onClick={() => setCreating(true)}
            type="button"
          >
            <Plus size={15} />
            New note
          </button>
        ) : null}
      </header>

      <div className="grid gap-4 px-5 py-6 md:px-9">
        {creating ? <NoteForm onDone={() => setCreating(false)} /> : null}

        {visible.length ? (
          <div className="grid gap-3">
            <label className="relative block">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--almanac-ink-soft)]"
                size={15}
              />
              <input
                aria-label="Search notes"
                className="h-10 w-full rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] pl-9 pr-3 text-sm outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your notes…"
                value={query}
              />
            </label>
            {categories.length > 1 ? (
              <div className="flex flex-wrap gap-1.5">
                {[null, ...categories].map((c) => (
                  <button
                    className={[
                      "h-8 rounded-full border px-3 text-xs font-medium transition",
                      category === c
                        ? "border-[color:var(--almanac-ink)] bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                        : "border-[color:var(--almanac-rule)] hover:bg-black/[0.04]",
                    ].join(" ")}
                    key={c ?? "all"}
                    onClick={() => setCategory(c)}
                    type="button"
                  >
                    {c ?? "All"}
                    <span className="ml-1 opacity-60">{c ? counts.get(c) : visible.length}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {!visible.length && !creating ? (
          <div className="rounded-2xl border border-dashed border-[color:var(--almanac-rule)] px-5 py-10 text-center">
            <p className="font-serif text-2xl">No notes yet</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
              Ask the agent to research something or brainstorm with you, then save it as a note. Or start one
              yourself.
            </p>
          </div>
        ) : null}

        {visible.length && !shown.length ? (
          <p className="py-6 text-center text-sm text-[color:var(--almanac-ink-soft)]">
            No notes match. Try a different word or category.
          </p>
        ) : null}

        <ul className="grid gap-3">
          {shown.map((n) => {
            const open = openId === n.id;
            const links = linksOf(n);
            if (editingId === n.id) {
              return (
                <li key={n.id}>
                  <NoteForm note={n} onDone={() => setEditingId(null)} />
                </li>
              );
            }
            return (
              <li
                className="rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] transition hover:border-[color:var(--almanac-ink-soft)]"
                key={n.id}
              >
                <button
                  aria-expanded={open}
                  className="flex w-full items-start gap-3 px-4 py-3.5 text-left"
                  onClick={() => setOpenId(open ? null : n.id)}
                  type="button"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="rounded-full bg-[color:var(--almanac-paper-deep)] px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-[0.1em] text-[color:var(--almanac-ink-soft)]">
                        {categoryOf(n)}
                      </span>
                      <span className="text-[0.7rem] text-[color:var(--almanac-ink-soft)]">{prettyDate(noteDate(n))}</span>
                    </div>
                    <p className="mt-1.5 font-medium leading-snug">{n.title || "Untitled note"}</p>
                    {!open && n.body ? (
                      <p className="mt-1 line-clamp-2 text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
                        {previewText(n.body)}
                      </p>
                    ) : null}
                  </div>
                  <ChevronDown
                    className={`mt-1 shrink-0 text-[color:var(--almanac-ink-soft)] transition-transform ${open ? "rotate-180" : ""}`}
                    size={16}
                  />
                </button>
                {open ? (
                  <div className="border-t border-[color:var(--almanac-rule)] px-4 pb-4 pt-3">
                    {n.body ? (
                      <p className="whitespace-pre-wrap break-words text-sm leading-6">
                        <RichText text={n.body} />
                      </p>
                    ) : (
                      <p className="text-sm text-[color:var(--almanac-ink-soft)]">No details yet.</p>
                    )}
                    {links.length ? (
                      <p className="mt-3 text-xs text-[color:var(--almanac-ink-soft)]">Linked to {links.join(", ")}</p>
                    ) : null}
                    <div className="mt-3 flex gap-2">
                      <button
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[color:var(--almanac-rule)] px-3 text-xs font-medium transition hover:bg-black/[0.04]"
                        onClick={() => setEditingId(n.id)}
                        type="button"
                      >
                        <Pencil size={12} />
                        Edit
                      </button>
                      <button
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[color:var(--almanac-ink-soft)] transition hover:bg-red-500/10 hover:text-red-600"
                        onClick={() => remove(n)}
                        type="button"
                      >
                        <Trash2 size={12} />
                        Delete
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

const fieldClass =
  "w-full rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] px-3 text-sm outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]";

/** New note, or edit an existing one. */
function NoteForm({ note, onDone }: { note?: Note; onDone: () => void }) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [category, setCategory] = useState(note ? categoryOf(note) : "Reflection");
  const [pending, startTransition] = useTransition();
  // updateNote ignores an empty body, so require text when editing too.
  const canSave = title.trim().length >= 2 && body.trim().length >= 2;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave || pending) return;
    const fd = new FormData();
    if (note) fd.set("id", note.id);
    fd.set("title", title.trim());
    fd.set("body", body.trim());
    fd.set("category", category.trim() || "Reflection");
    startTransition(async () => {
      try {
        await (note ? updateNote(fd) : createNote(fd));
        toast.success(note ? "Note saved." : "Note added.");
        onDone();
      } catch {
        toast.error("Couldn't save that note. Please try again.");
      }
    });
  }

  return (
    <form
      className="grid gap-3 rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
      onSubmit={submit}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--almanac-ink-soft)]">
          {note ? "Edit note" : "New note"}
        </p>
        <button
          aria-label="Cancel"
          className="rounded-full p-1 text-[color:var(--almanac-ink-soft)] transition hover:bg-black/5"
          onClick={onDone}
          type="button"
        >
          <X size={15} />
        </button>
      </div>
      <input
        aria-label="Title"
        autoFocus
        className={`${fieldClass} h-10`}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title"
        value={title}
      />
      <textarea
        aria-label="Note"
        className={`${fieldClass} min-h-40 py-2.5 leading-6`}
        maxLength={6000}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Write anything: ideas, research, links, next steps…"
        value={body}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-[color:var(--almanac-ink-soft)]">Type</span>
        {[...new Set([...SUGGESTED_CATEGORIES, category])].map((c) => (
          <button
            className={[
              "h-7 rounded-full border px-2.5 text-xs transition",
              category === c
                ? "border-[color:var(--almanac-ink)] bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                : "border-[color:var(--almanac-rule)] hover:bg-black/[0.04]",
            ].join(" ")}
            key={c}
            onClick={() => setCategory(c)}
            type="button"
          >
            {c}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <button
          className="inline-flex h-9 items-center rounded-lg bg-[color:var(--almanac-ink)] px-4 text-sm font-medium text-[color:var(--almanac-paper)] transition hover:opacity-90 disabled:opacity-50"
          disabled={!canSave || pending}
          type="submit"
        >
          {note ? "Save" : "Add note"}
        </button>
        <button
          className="h-9 rounded-lg px-3 text-sm text-[color:var(--almanac-ink-soft)] transition hover:bg-black/[0.04]"
          onClick={onDone}
          type="button"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
