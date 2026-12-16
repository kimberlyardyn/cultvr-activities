/**
 * Safety checks on the agent's save cards. Testing with simulated students
 * showed the model sometimes (a) re-offers something the student just saved
 * or already has on screen, and (b) says a card is ready without making one.
 * These checks catch both on the server.
 */

// Saved items come back in the conversation as "(I approved these and they're
// saved: Goal created: X; Note saved: Y)". The prefix says what kind it was.
const SAVED_PREFIX_TOOL: Record<string, string> = {
  "goal created": "create_goal",
  "task created": "create_task",
  "note saved": "create_note",
  "activity added": "create_activity",
  "award added": "create_award",
  "college added": "add_college",
  "college removed": "remove_college",
};

const STOPWORDS = new Set(["a", "an", "the", "my", "your", "for", "to", "of", "and", "in", "on", "with", "at"]);

function words(text: string) {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w && !STOPWORDS.has(w)),
  );
}

/** Same thing, allowing small wording changes ("Compare 3 programs" / "Compare the 3 programs"). */
export function similarTitles(a: string, b: string) {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  return shared / Math.max(wa.size, wb.size) >= 0.75;
}

/** The card's title, for the kinds of cards that have one. */
export function cardTitle(args: Record<string, unknown>) {
  for (const key of ["title", "name"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** Items the student saved during this conversation, from the messages. */
export function savedItems(messages: Array<{ role: string; content: string }>) {
  const items: Array<{ tool?: string; title: string }> = [];
  for (const m of messages) {
    const match = m.role === "user" && m.content.match(/^\(I approved these and they're saved: ([\s\S]*)\)$/);
    if (!match) continue;
    for (const part of match[1].split("; ")) {
      const i = part.indexOf(": ");
      const prefix = i > 0 ? part.slice(0, i).toLowerCase() : "";
      items.push({ tool: SAVED_PREFIX_TOOL[prefix], title: (i > 0 ? part.slice(i + 2) : part).trim() });
    }
  }
  return items;
}

// Words that don't tell two names apart ("Duke" / "Duke University").
const GENERIC_NAME_WORDS = new Set(["university", "college", "the", "of", "at", "school", "club", "team"]);

function nameWords(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * The same named thing, allowing generic extra words: "Duke" and "Duke
 * University" match; "Penn" and "Penn State" don't, and neither do
 * "Washington University" and "University of Washington".
 */
export function sameName(a: string, b: string) {
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length);
  if (!short.length) return false;
  for (let i = 0; i + short.length <= long.length; i += 1) {
    if (short.every((w, j) => long[i + j] === w)) {
      const extra = [...long.slice(0, i), ...long.slice(i + short.length)];
      if (extra.every((w) => GENERIC_NAME_WORDS.has(w))) return true;
    }
  }
  return false;
}

/** Things already in the student's workspace, by the card that would create them. */
export type ExistingItem = { tool: string; title: string; id?: string };

// Cards named after a thing (a college, an activity, an award), not a sentence.
const NAMED_TOOLS = new Set(["add_college", "create_activity", "create_award"]);

/**
 * "saved" or "pending" if this card repeats something saved in this
 * conversation or already on screen, "exists" if it's already in their
 * workspace (with the matching item); otherwise null.
 */
export function duplicateOf(
  tool: string,
  args: Record<string, unknown>,
  saved: Array<{ tool?: string; title: string }>,
  pending: Array<{ tool?: string; args?: Record<string, unknown> }>,
  existing: ExistingItem[] = [],
): "saved" | "pending" | { exists: ExistingItem } | null {
  const title = cardTitle(args);
  if (!title) return null;
  const same = (other: string) => similarTitles(other, title) || (NAMED_TOOLS.has(tool) && sameName(other, title));
  if (saved.some((s) => (!s.tool || s.tool === tool) && same(s.title))) return "saved";
  if (pending.some((p) => p.tool === tool && same(cardTitle(p.args ?? {})))) return "pending";
  const match = existing.find((e) => e.tool === tool && same(e.title));
  return match ? { exists: match } : null;
}

/** The reply says a card is on screen or ready, or that something was saved. */
export function claimsCard(reply: string) {
  return (
    /\bcards?\b[^.?!\n]*\b(below|on (your )?screen|to (preview|approve)|ready)\b/i.test(reply) ||
    /\b(put|added|made|drafted|created|set up|turned)\b[^.?!\n]*\b(cards?|proposals?)\b/i.test(reply) ||
    /\b(turn|make)\b[^.?!\n]*\binto\b[^.?!\n]*\bcard\b/i.test(reply) ||
    // Offers to make one instead of making it ("I can draft the activity card").
    /\b(can|could|'ll|will|ready to|before i)\b[^.?!\n]*\b(draft|make|create|put|set up|write|save|add|turn)\b[^.?!\n]*\b(card|entry)\b/i.test(reply) ||
    // "I'm proposing an update to your Chick-fil-A activity" (with no card made).
    /\b(i['’]?m|i am|i['’]?ve|i have)\s+(proposing|proposed|suggesting|putting|put|drafted|drafting|making|made|setting up|set up)\b[^.?!\n]*\b(update|change|correction|fix|edit|version)\b/i.test(
      reply,
    )
  );
}

/** The student asked to save or add something now (not later). */
export function asksToSave(text: string) {
  const asks =
    /\b(save|add)\b/i.test(text) ||
    // "make those into tasks", "turn it into a goal", "create a note"
    /\b(make|turn|create|put)\b[^.?!]{0,30}\b(tasks?|goals?|cards?|notes?|activit(y|ies)|awards?|reminders?)\b/i.test(text);
  return asks && !/\b(later|another time|next time|for now)\b/i.test(text);
}

/** The student asked to fix or change something ("can you fix my chick-fil-a activity?"). */
export function asksToChange(text: string) {
  return /\b(fix|change|update|correct|edit)\b/i.test(text) && !/\b(later|another time|next time)\b/i.test(text);
}

/** The student says a task is finished (complete_task runs without a card). */
export function saysDone(text: string) {
  return (
    /\b(done|finished|finish|did (it|that|this)|completed?|sent|submitted|turned (it |that )?in|handed (it )?in|took care|check(ed)? (it |that )?off|mark(ed)?|cross(ed)? (it |that )?off)\b/i.test(
      text,
    ) ||
    // Mentioned in passing: "i already talked to mr lee about it"
    /\balready\s+(\w+ed|talked|spoke|met|did|got|took|wrote|made|went|signed up|reached out)\b/i.test(text) ||
    /\b(talked|spoke|met) (to|with)\b/i.test(text)
  );
}

/** The student said what they're focusing on (the profile's current priority). */
export function mentionsFocus(texts: string[]) {
  return texts.some((t) => /\b(focus(ed|ing)?|priorit(y|ize|izing)|main goal)\b/i.test(t));
}

const PROFILE_FIELDS = ["grade_level", "graduation_year", "school_name", "location", "interests", "background", "current_priority"];

function normalize(value: unknown) {
  return typeof value === "string" ? value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
}

/** Every detail in this profile card is already on their profile (or it has none). */
export function sameAsProfile(args: Record<string, unknown>, profile: Record<string, unknown>) {
  const given = PROFILE_FIELDS.filter((k) => normalize(args[k]));
  // A card with nothing in it has nothing new either.
  return given.every((k) => normalize(args[k]) === normalize(profile[k]));
}

/** The student said when something started or ended ("since 9th grade", "last summer", "2024"). */
export function mentionsTime(text: string) {
  // Spanish too ("desde 7mo", "hace dos años").
  return /\b(since|started|starting|began|joined|ago|last (year|summer|fall|spring|winter)|this (year|summer|fall|spring)|(19|20)\d\d|january|february|march|april|june|july|august|september|october|november|december|desde|hace)\b/i.test(
    text,
  );
}

/** Pieces of a message: lines, sentences, and list items ("A since 2025, and B"). */
function clauses(text: string) {
  return text
    .split(/\n|;|\.\s|,|\band\b|\s[—–-]\s/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** The clause names this activity (by a distinctive word of its name). */
function namesActivity(clause: string, name: string) {
  const said = new Set(nameWords(clause));
  return nameWords(name).some((w) => w.length > 2 && !GENERIC_NAME_WORDS.has(w) && said.has(w));
}

/**
 * The student said when this activity started or ended. A message about
 * several activities only counts for the one each date was said about
 * ("Chick-fil-A since summer 2025, and JV tennis": tennis has no date). A
 * message that names no activity (an answer to "when did you start?") counts.
 */
export function timeSaidFor(name: string, texts: string[], knownNames: string[]) {
  const others = knownNames.filter((n) => n && !sameName(n, name) && !similarTitles(n, name));
  for (const text of texts) {
    if (!mentionsTime(text)) continue;
    const parts = clauses(text);
    let current: "this" | "other" | null = null;
    let named = false;
    for (const part of parts) {
      if (namesActivity(part, name)) current = "this";
      else if (others.some((o) => namesActivity(part, o))) current = "other";
      if (current) named = true;
      if (mentionsTime(part) && current === "this") return true;
    }
    if (!named) return true;
    // A date said before any activity was named belongs to the first one named.
    const first = parts.find((p) => namesActivity(p, name) || others.some((o) => namesActivity(p, o)));
    const lead = parts.slice(0, first ? parts.indexOf(first) : 0);
    if (first && namesActivity(first, name) && lead.some(mentionsTime)) return true;
  }
  return false;
}

/**
 * Card details the student never gave are left out: the profile's focus unless
 * they said what they're focused on, and an activity's dates unless they said
 * when it started or ended.
 */
export function tidyCardArgs(
  tool: string,
  args: Record<string, unknown>,
  said: { focusSaid: boolean; timeSaid: boolean },
) {
  const drop =
    tool === "update_profile" && !said.focusSaid
      ? ["current_priority"]
      : (tool === "create_activity" || tool === "update_activity") && !said.timeSaid
        ? ["start_date", "end_date"]
        : [];
  // "0 hours a week" is the model's way of saying it doesn't know.
  if (tool === "create_activity") {
    for (const key of ["hours_per_week", "weeks_per_year"]) if (args[key] === 0) drop.push(key);
  }
  if (!drop.some((k) => k in args)) return args;
  return Object.fromEntries(Object.entries(args).filter(([k]) => !drop.includes(k)));
}

/** The student brought up something they want to achieve (a goal card fits). */
export function talksGoals(texts: string[]) {
  return texts.some((t) =>
    /\b(goals?|want to|wanna|hope|hoping|plan(ning)? to|aim|dream|major|get into|apply|score|improve|get better|launch|become|someday|future)\b/i.test(
      t,
    ),
  );
}

type SavedActivity = {
  name?: string | null;
  position?: string | null;
  category?: string | null;
  grades?: string[] | null;
  start_date?: string | null;
  end_date?: string | null;
  in_progress?: boolean | null;
  hours_per_week?: number | null;
  weeks_per_year?: number | null;
  impact?: string | null;
  description?: string | null;
};

// Card field -> the saved activity's column.
const ACTIVITY_FIELDS: Array<[string, keyof SavedActivity]> = [
  ["new_name", "name"],
  ["position", "position"],
  ["category", "category"],
  ["grades", "grades"],
  ["start_date", "start_date"],
  ["end_date", "end_date"],
  ["in_progress", "in_progress"],
  ["hours_per_week", "hours_per_week"],
  ["weeks_per_year", "weeks_per_year"],
  ["impact", "impact"],
  ["description", "description"],
];

function sameValue(a: unknown, b: unknown) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (Array.isArray(a) ? a.join(",") : "") === (Array.isArray(b) ? b.join(",") : "");
  }
  if (typeof a === "string" || typeof b === "string") return normalize(a) === normalize(b);
  return a === b;
}

/**
 * An update card keeps only real changes the student asked for. In testing,
 * a card to polish an activity's description also carried 0 hours, 0 weeks
 * and "ended", which would have wiped the saved details. Left out: values
 * that match what's saved, hours or weeks they never mentioned (or 0), whether
 * it's still going unless they said so, and grades unless they mentioned them.
 */
export function trimActivityUpdate(
  args: Record<string, unknown>,
  saved: SavedActivity | undefined,
  texts: string[],
) {
  const out = { ...args };
  if (saved) {
    for (const [field, column] of ACTIVITY_FIELDS) {
      if (field in out && sameValue(out[field], saved[column])) delete out[field];
    }
  }
  const saidHours = texts.some((t) => /\b(hrs?|hours?|wks?|weeks?)\b|\/\s*wk\b|a week\b/i.test(t));
  for (const field of ["hours_per_week", "weeks_per_year"]) {
    if (field in out && (out[field] === 0 || !saidHours)) delete out[field];
  }
  const saidOngoing = texts.some((t) =>
    /\b(still|anymore|any more|quit|stopped|ended|no longer|left|graduated|currently|ongoing|not doing)\b/i.test(t),
  );
  if ("in_progress" in out && !saidOngoing) delete out.in_progress;
  // Grades only when they said them about this activity.
  const name = typeof args.activity_name === "string" ? args.activity_name : "";
  const saidGrades = texts.some(
    (t) => /\b(9th|10th|11th|12th|freshman|sophomore|junior|senior|grades?)\b/i.test(t) && (!name || namesActivity(t, name)),
  );
  if ("grades" in out && !saidGrades) delete out.grades;
  // A date changes only when they talked about starting or ending ("I was
  // concertmaster this year" isn't a new start date).
  const saidStartOrEnd = texts.some(
    (t) => mentionsTime(t) && /\b(since|start(ed|ing)?|began|begin|joined|end(ed|s)?|quit|stopped|left|until|finish(ed)?)\b/i.test(t),
  );
  if (!saidStartOrEnd) {
    delete out.start_date;
    delete out.end_date;
  }
  // No renaming unless they asked.
  if ("new_name" in out && !texts.some((t) => /\b(re-?name|name|called|title|spell(ed|ing)?)\b/i.test(t))) {
    delete out.new_name;
  }
  return out;
}

/**
 * Where the student said their school is ("Northside College Prep in
 * Chicago", "Hollywood High School en Los Angeles"), so the coach doesn't ask
 * where they live right after. Null if they didn't say.
 */
export function schoolPlace(text: string) {
  const match = text.match(
    /\b(school|academy|prep|high|hs|charter|institute|magnet)\b[^.!?\n]{0,30}?\s(?:in|en)\s+([\p{L}][\p{L}.,'’ -]{1,40}?)\s*(?:[.!?\n]|$|\s(?:and|y|but|pero|also|también)\b)/iu,
  );
  return match ? match[2].trim().replace(/[,\s]+$/, "") : null;
}

/** The student told the coach about their interests or background. */
export function sharesAboutSelf(text: string) {
  return /\b(i['’]?m (really |kinda |kind of )?into|i am into|i (really |also )?(like|love|enjoy) (?!that|this|it\b|the |how|your|you)|interested in|first (in my family|gen)|my (family|parents|mom|dad|grandma|grandpa)|(little|big|younger|older) (sister|brother))/i.test(
    text,
  );
}
