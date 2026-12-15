/**
 * Live profile notes: short notes the agent organizes into sections while the
 * student talks during profile setup, shown on a board beside the chat. They
 * are drafts for the student to see; saving still happens through the
 * proposal cards. Pure helpers only, safe to import into client components.
 */

export const PROFILE_NOTE_SECTIONS = [
  { key: "basics", label: "Basics", hint: "Grade, school, where you live" },
  { key: "academics", label: "Academic direction", hint: "Favorite classes, possible majors" },
  { key: "interests", label: "Interests right now", hint: "Hobbies, talents, what you're into" },
  { key: "activities", label: "Activities", hint: "Clubs, sports, jobs, family responsibilities, awards" },
  { key: "background", label: "Background", hint: "Anything you choose to share" },
  { key: "ideas", label: "Ideas & next steps", hint: "Things to try or build" },
] as const;

export type ProfileNoteSection = (typeof PROFILE_NOTE_SECTIONS)[number]["key"];

export type ProfileNotes = Record<ProfileNoteSection, string[]>;

export const MAX_NOTES_PER_SECTION = 6;

export function emptyProfileNotes(): ProfileNotes {
  return { basics: [], academics: [], interests: [], activities: [], background: [], ideas: [] };
}

/** Coerce untrusted input (a request body or model output) into clean notes. */
export function sanitizeProfileNotes(value: unknown): ProfileNotes {
  const out = emptyProfileNotes();
  if (!value || typeof value !== "object") return out;
  const record = value as Record<string, unknown>;
  for (const { key } of PROFILE_NOTE_SECTIONS) {
    const items = record[key];
    if (!Array.isArray(items)) continue;
    const seen = new Set<string>();
    for (const item of items) {
      if (typeof item !== "string") continue;
      const text = item.replace(/\s+/g, " ").trim().slice(0, 120);
      if (!text || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      out[key].push(text);
      if (out[key].length >= MAX_NOTES_PER_SECTION) break;
    }
  }
  return out;
}

export function countProfileNotes(notes: ProfileNotes): number {
  return PROFILE_NOTE_SECTIONS.reduce((n, { key }) => n + notes[key].length, 0);
}

/** Note ids ("section:text") in `next` that weren't in `prev`, for highlighting. */
export function newProfileNoteIds(prev: ProfileNotes, next: ProfileNotes): string[] {
  const ids: string[] = [];
  for (const { key } of PROFILE_NOTE_SECTIONS) {
    const before = new Set(prev[key].map((t) => t.toLowerCase()));
    for (const text of next[key]) {
      if (!before.has(text.toLowerCase())) ids.push(profileNoteId(key, text));
    }
  }
  return ids;
}

export function profileNoteId(section: ProfileNoteSection, text: string) {
  return `${section}:${text.toLowerCase()}`;
}
