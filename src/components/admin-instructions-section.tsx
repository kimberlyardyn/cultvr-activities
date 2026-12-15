"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import {
  addAdminDocumentInstruction,
  addAdminTextInstruction,
  deleteAdminInstruction,
  listAdminInstructions,
  updateAdminInstruction,
} from "@/app/dashboard/actions";
import { CORE_GUIDANCE_CHAR_LIMIT, GUIDED_SESSION_LABELS } from "@/lib/agent/playbook-config";
import type { AdminInstruction } from "@/lib/types";

/**
 * Admin-only Settings panel for the global AI instructions. It self-gates: on
 * mount it asks the server whether the current user is an administrator and
 * renders nothing for everyone else, so it is safe to drop into the shared
 * preferences popup without threading an `isAdmin` prop through the tree.
 */
const KIND_OPTIONS = [
  { id: "core", label: "Core guidance", hint: "Always used in every conversation. Keep it short (1–2 pages)." },
  {
    id: "playbook",
    label: "Playbook",
    hint: "Used only when the conversation is about its topic, or in the guided sessions you pick.",
  },
] as const;

function approxPages(text: string) {
  return Math.max(1, Math.round(text.length / 3000));
}

export function AdminInstructionsSection() {
  const [ready, setReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [items, setItems] = useState<AdminInstruction[]>([]);
  const [kind, setKind] = useState<"core" | "playbook">("core");
  const [source, setSource] = useState<"write" | "upload">("upload");
  // Set while editing an existing item (the form below is reused for it).
  const [editingId, setEditingId] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [useWhen, setUseWhen] = useState("");
  const [sessions, setSessions] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  async function refresh() {
    const res = await listAdminInstructions();
    setIsAdmin(res.isAdmin);
    setItems(res.items);
    setNeedsMigration(Boolean(res.needsMigration));
    setReady(true);
  }

  useEffect(() => {
    // Initial load of the admin instruction list. State updates happen after an
    // await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  if (!ready || !isAdmin) return null;

  function resetForm() {
    setEditingId(null);
    setTitle("");
    setContent("");
    setUseWhen("");
    setSessions(new Set());
    if (fileRef.current) fileRef.current.value = "";
  }

  function save() {
    setError(null);
    setNotice(null);
    if (kind === "playbook" && !title.trim()) {
      setError("Give the playbook a name (e.g. Essays).");
      return;
    }
    const playbook =
      kind === "playbook"
        ? { kind, use_when: useWhen.trim(), session_types: [...sessions] }
        : { kind };
    if (editingId) {
      const fd = new FormData();
      fd.set("id", editingId);
      fd.set("kind", kind);
      fd.set("title", title.trim());
      if (kind === "playbook") {
        fd.set("use_when", useWhen.trim());
        for (const label of sessions) fd.append("session_types", label);
      }
      if (source === "write") {
        fd.set("content", content);
      } else {
        // Upload mode: a new file replaces the text; no file keeps it.
        const file = fileRef.current?.files?.[0];
        if (file) fd.set("file", file);
      }
      startTransition(async () => {
        const res = await updateAdminInstruction(fd);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        resetForm();
        setNotice(
          res.truncated
            ? "Saved, but the text was longer than the 40,000-character limit (about 13 pages), so the end was cut off."
            : "Changes saved.",
        );
        await refresh();
      });
      return;
    }
    if (source === "write") {
      startTransition(async () => {
        const res = await addAdminTextInstruction({ title, content, ...playbook });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        resetForm();
        setNotice("Saved.");
        await refresh();
      });
      return;
    }
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a PDF, DOCX, or TXT file first.");
      return;
    }
    const fd = new FormData();
    fd.set("file", file);
    if (title) fd.set("title", title);
    fd.set("kind", kind);
    if (kind === "playbook") {
      fd.set("use_when", useWhen.trim());
      for (const label of sessions) fd.append("session_types", label);
    }
    startTransition(async () => {
      const res = await addAdminDocumentInstruction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      resetForm();
      setNotice(
        "truncated" in res && res.truncated
          ? "Uploaded, but the file was longer than the 40,000-character limit (about 13 pages), so the end was cut off. Consider splitting it into two playbooks."
          : "Uploaded.",
      );
      await refresh();
    });
  }

  function startEdit(item: AdminInstruction) {
    setError(null);
    setNotice(null);
    setEditingId(item.id);
    setKind(item.kind === "playbook" ? "playbook" : "core");
    setTitle(item.title || item.file_name || "");
    setUseWhen(item.use_when ?? "");
    setSessions(new Set(item.session_types ?? []));
    setContent(item.content);
    setSource("write");
    if (fileRef.current) fileRef.current.value = "";
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function remove(item: AdminInstruction) {
    const name = item.title || item.file_name || "this instruction";
    if (!window.confirm(`Remove "${name}"? The agent will stop using it. This can't be undone.`)) return;
    const id = item.id;
    if (editingId === id) resetForm();
    setError(null);
    startTransition(async () => {
      await deleteAdminInstruction(id);
      await refresh();
    });
  }

  const inputClass =
    "h-9 w-full rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 text-[0.82rem] text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]";
  const chip = (on: boolean) =>
    [
      "rounded-full border px-2.5 py-1 text-[0.7rem] font-medium transition",
      on
        ? "border-[color:var(--almanac-ink)] bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
        : "border-[color:var(--almanac-rule)] text-[color:var(--almanac-ink)] hover:bg-black/[0.04]",
    ].join(" ");

  const core = items.filter((i) => i.kind !== "playbook");
  const coreChars = core.reduce((sum, i) => sum + i.content.length, 0);
  const books = items.filter((i) => i.kind === "playbook");

  const renderItem = (item: AdminInstruction) => (
    <li
      className="flex items-start justify-between gap-2 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 py-2"
      key={item.id}
    >
      <div className="min-w-0">
        <p className="truncate text-[0.78rem] font-medium text-[color:var(--almanac-ink)]">
          {item.title || item.file_name || "Instruction"}
          <span className="ml-1.5 text-[0.62rem] uppercase tracking-wide text-[color:var(--almanac-ink-soft)]">
            ~{approxPages(item.content)} pg
          </span>
        </p>
        {item.kind === "playbook" ? (
          <p className="mt-0.5 text-[0.7rem] leading-4 text-[color:var(--almanac-ink-soft)]">
            {item.use_when ? `Use when: ${item.use_when}` : "No “use when” note"}
            {item.session_types?.length ? ` · Sessions: ${item.session_types.join(", ")}` : ""}
          </p>
        ) : (
          <p className="mt-0.5 line-clamp-2 text-[0.72rem] leading-4 text-[color:var(--almanac-ink-soft)]">
            {item.content}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-0.5">
        <button
          className="rounded-md px-2 py-1 text-[0.68rem] font-medium text-[color:var(--almanac-ink)] hover:underline disabled:opacity-50"
          disabled={pending}
          onClick={() => startEdit(item)}
          type="button"
        >
          {editingId === item.id ? "Editing" : "Edit"}
        </button>
        <button
          className="rounded-md px-2 py-1 text-[0.68rem] font-medium text-[color:var(--almanac-clay)] hover:underline disabled:opacity-50"
          disabled={pending}
          onClick={() => remove(item)}
          type="button"
        >
          Remove
        </button>
      </div>
    </li>
  );

  return (
    <details className="border-t border-[color:var(--almanac-rule)] py-3.5">
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
        <span>AI instructions (Admin)</span>
        <span className="rounded-full bg-[color:var(--almanac-butter)] px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-[color:var(--almanac-ink)]">
          Admin
        </span>
      </summary>

      <div className="mt-3 grid gap-3">
        <a
          className="inline-flex w-fit items-center rounded-lg border border-[color:var(--almanac-rule)] px-3 py-1.5 text-[0.75rem] font-medium text-[color:var(--almanac-ink)] transition hover:bg-[color:var(--almanac-paper-deep)]"
          href="/admin"
        >
          Student progress and errors →
        </a>
        <p className="text-[0.72rem] leading-5 text-[color:var(--almanac-ink-soft)]">
          Core guidance is sent to every student&rsquo;s AI. Playbooks are loaded only when the
          conversation is about their topic, or in the guided sessions you attach them to.
        </p>
        {needsMigration ? (
          <p className="rounded-lg bg-[color:var(--almanac-butter)]/30 px-3 py-2 text-[0.72rem] leading-5 text-[color:var(--almanac-ink)]">
            Playbooks need a one-time database update (migration 017). Until then, everything here
            is treated as core guidance.
          </p>
        ) : null}

        <div className="grid gap-1.5">
          <span className="text-[0.68rem] font-semibold uppercase tracking-wide text-[color:var(--almanac-ink-soft)]">
            Core guidance
          </span>
          {coreChars > CORE_GUIDANCE_CHAR_LIMIT ? (
            <p className="rounded-lg bg-[color:var(--almanac-clay)]/15 px-3 py-2 text-[0.72rem] leading-5 text-[color:var(--almanac-ink)]">
              Core guidance totals about {approxPages(core.map((i) => i.content).join(""))} pages, but only the
              first ~{approxPages("x".repeat(CORE_GUIDANCE_CHAR_LIMIT))} pages are used. Move topic-specific
              material into playbooks.
            </p>
          ) : null}
          {core.length ? (
            <ul className="grid gap-1.5">{core.map(renderItem)}</ul>
          ) : (
            <p className="text-[0.72rem] text-[color:var(--almanac-ink-soft)]">None yet.</p>
          )}
        </div>
        {!needsMigration ? (
          <div className="grid gap-1.5">
            <span className="text-[0.68rem] font-semibold uppercase tracking-wide text-[color:var(--almanac-ink-soft)]">
              Playbooks
            </span>
            {books.length ? (
              <ul className="grid gap-1.5">{books.map(renderItem)}</ul>
            ) : (
              <p className="text-[0.72rem] text-[color:var(--almanac-ink-soft)]">None yet.</p>
            )}
          </div>
        ) : null}

        {/* Add, or edit the selected item */}
        <div className="grid scroll-mt-4 gap-2 border-t border-[color:var(--almanac-rule)] pt-3" ref={formRef}>
          {editingId ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.72rem] font-medium text-[color:var(--almanac-ink)]">
                Editing &ldquo;{title || "untitled"}&rdquo;
              </span>
              <button
                className="text-[0.7rem] font-medium text-[color:var(--almanac-ink-soft)] hover:underline"
                onClick={resetForm}
                type="button"
              >
                Cancel
              </button>
            </div>
          ) : (
            <span className="text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)]">Add</span>
          )}
          {!needsMigration ? (
            <div className="grid gap-1">
              <div className="flex flex-wrap gap-1.5">
                {KIND_OPTIONS.map((k) => (
                  <button className={chip(kind === k.id)} key={k.id} onClick={() => setKind(k.id)} type="button">
                    {k.label}
                  </button>
                ))}
              </div>
              <p className="text-[0.68rem] leading-4 text-[color:var(--almanac-ink-soft)]">
                {KIND_OPTIONS.find((k) => k.id === kind)?.hint}
              </p>
            </div>
          ) : null}

          <input
            className={inputClass}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === "playbook" ? "Playbook name (e.g. Essays)" : "Label (optional)"}
            value={title}
          />
          {kind === "playbook" ? (
            <>
              <input
                className={inputClass}
                maxLength={300}
                onChange={(e) => setUseWhen(e.target.value)}
                placeholder="Use it when… (e.g. brainstorming or reviewing college essays)"
                value={useWhen}
              />
              <div className="grid gap-1">
                <span className="text-[0.68rem] text-[color:var(--almanac-ink-soft)]">
                  Always use in these guided sessions (optional)
                </span>
                <div className="flex flex-wrap gap-1">
                  {GUIDED_SESSION_LABELS.map((label) => (
                    <button
                      className={chip(sessions.has(label))}
                      key={label}
                      onClick={() =>
                        setSessions((prev) => {
                          const next = new Set(prev);
                          if (next.has(label)) next.delete(label);
                          else next.add(label);
                          return next;
                        })
                      }
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          <div className="flex gap-1.5">
            {(["upload", "write"] as const).map((src) => (
              <button className={chip(source === src)} key={src} onClick={() => setSource(src)} type="button">
                {src === "upload" ? (editingId ? "Replace with a file" : "Upload file") : editingId ? "Edit text" : "Write or paste"}
              </button>
            ))}
          </div>
          {source === "write" ? (
            <textarea
              className="min-h-28 resize-y rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 py-2 text-[0.82rem] leading-5 text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
              maxLength={40000}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                kind === "playbook"
                  ? "Paste the playbook text…"
                  : "e.g. Always reference our school's IB program and emphasize service hours."
              }
              value={content}
            />
          ) : (
            <input
              accept=".pdf,.docx,.txt,.md"
              className="text-[0.75rem] text-[color:var(--almanac-ink-soft)] file:mr-3 file:rounded-md file:border file:border-[color:var(--almanac-rule)] file:bg-[color:var(--almanac-paper)] file:px-2 file:py-1 file:text-[0.72rem] file:text-[color:var(--almanac-ink)]"
              ref={fileRef}
              type="file"
            />
          )}
          {editingId && source === "upload" ? (
            <p className="text-[0.66rem] leading-4 text-[color:var(--almanac-ink-soft)]">
              A new file replaces the current text. Leave it empty to keep the text and only save the
              other changes.
            </p>
          ) : null}
          <p className="text-[0.66rem] leading-4 text-[color:var(--almanac-ink-soft)]">
            Up to 40,000 characters (about 13 pages). Word or plain text converts most reliably.
          </p>
          <button
            className="h-9 rounded-lg bg-[color:var(--almanac-ink)] px-3 text-[0.75rem] font-medium text-[color:var(--almanac-paper)] transition disabled:opacity-70"
            disabled={pending || (source === "write" && content.trim().length < 2)}
            onClick={save}
            type="button"
          >
            {pending
              ? "Saving…"
              : editingId
                ? "Save changes"
                : kind === "playbook"
                  ? "Save playbook"
                  : "Save guidance"}
          </button>
        </div>

        {error ? <p className="text-[0.72rem] text-[color:var(--almanac-clay)]">{error}</p> : null}
        {notice ? <p className="text-[0.72rem] text-[color:var(--almanac-ink-soft)]">{notice}</p> : null}
      </div>
    </details>
  );
}
