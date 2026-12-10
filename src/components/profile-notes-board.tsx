"use client";

import { ChevronDown, Loader2, NotebookPen } from "lucide-react";
import { useState } from "react";

import {
  countProfileNotes,
  PROFILE_NOTE_SECTIONS,
  profileNoteId,
  type ProfileNotes,
} from "@/lib/agent/profile-notes";

/**
 * The live notes board shown during profile setup: the student's profile
 * taking shape in sections while they talk. `side` is a column beside the chat
 * (wide screens); `strip` is a collapsible bar above the input (phones and the
 * dock) that shows the newest note when collapsed.
 */
export function ProfileNotesBoard({
  notes,
  fresh,
  updating,
  variant,
}: {
  notes: ProfileNotes;
  /** Ids of notes that just appeared, highlighted briefly. */
  fresh: Set<string>;
  updating: boolean;
  variant: "side" | "strip";
}) {
  const [open, setOpen] = useState(false);
  const total = countProfileNotes(notes);

  if (variant === "strip") {
    const latest = latestFresh(notes, fresh);
    return (
      <div className="rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)]">
        <button
          aria-expanded={open}
          className="flex w-full items-center gap-2 px-3 py-2 text-left"
          onClick={() => setOpen((v) => !v)}
          type="button"
        >
          <NotebookPen className="shrink-0 text-[color:var(--almanac-ink-soft)]" size={14} />
          <span className="text-xs font-semibold text-[color:var(--almanac-ink)]">Your profile so far</span>
          <span className="min-w-0 flex-1 truncate text-xs text-[color:var(--almanac-ink-soft)]">
            {latest ? (
              <span className="notes-pop rounded-full bg-[color:var(--almanac-paper-deep)] px-2 py-0.5 text-[color:var(--almanac-ink)]">
                + {latest}
              </span>
            ) : total ? (
              `${total} note${total === 1 ? "" : "s"}`
            ) : (
              "Fills in as you talk"
            )}
          </span>
          {updating ? <Loader2 className="shrink-0 animate-spin text-[color:var(--almanac-ink-soft)]" size={13} /> : null}
          <ChevronDown
            className={`shrink-0 text-[color:var(--almanac-ink-soft)] transition ${open ? "rotate-180" : ""}`}
            size={14}
          />
        </button>
        {open ? (
          <div className="max-h-[40vh] overflow-y-auto border-t border-[color:var(--almanac-rule)] p-2.5">
            <Sections fresh={fresh} notes={notes} />
            <BoardFooter />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <aside className="flex min-h-0 flex-1 flex-col rounded-2xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)]">
      <div className="flex items-center gap-2 border-b border-[color:var(--almanac-rule)] px-3.5 py-2.5">
        <NotebookPen className="text-[color:var(--almanac-ink-soft)]" size={14} />
        <p className="flex-1 text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--almanac-ink-soft)]">
          Your profile so far
        </p>
        {updating ? <Loader2 className="animate-spin text-[color:var(--almanac-ink-soft)]" size={13} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        <Sections fresh={fresh} notes={notes} />
        <BoardFooter />
      </div>
    </aside>
  );
}

function BoardFooter() {
  return (
    <p className="mt-2.5 px-1 text-[0.68rem] leading-4 text-[color:var(--almanac-ink-soft)]">
      Notes fill in as you talk. Something wrong? Just say so. Save them
      with the cards in the chat.
    </p>
  );
}

function Sections({ notes, fresh }: { notes: ProfileNotes; fresh: Set<string> }) {
  return (
    <div className="grid gap-2">
      {PROFILE_NOTE_SECTIONS.map(({ key, label, hint }) => {
        const items = notes[key];
        return (
          <section
            className={`rounded-xl px-3 py-2.5 transition ${
              items.length ? "bg-[color:var(--almanac-paper-deep)]" : "border border-dashed border-[color:var(--almanac-rule)]"
            }`}
            key={key}
          >
            <h4 className="text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-[color:var(--almanac-ink-soft)]">
              {label}
            </h4>
            {items.length ? (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {items.map((text) => {
                  const isFresh = fresh.has(profileNoteId(key, text));
                  return (
                    <li
                      className={`rounded-lg border px-2 py-1 text-xs leading-4 text-[color:var(--almanac-ink)] ${
                        isFresh
                          ? "notes-pop border-[color:var(--almanac-ink)] bg-[color:var(--almanac-paper)] font-medium"
                          : "border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)]"
                      }`}
                      key={text}
                    >
                      {text}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-[color:var(--almanac-ink-soft)] opacity-70">{hint}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function latestFresh(notes: ProfileNotes, fresh: Set<string>): string | null {
  let latest: string | null = null;
  for (const { key } of PROFILE_NOTE_SECTIONS) {
    for (const text of notes[key]) if (fresh.has(profileNoteId(key, text))) latest = text;
  }
  return latest;
}
