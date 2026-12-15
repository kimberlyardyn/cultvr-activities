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

/**
 * "saved" or "pending" if this card repeats something saved in this
 * conversation or already on screen; otherwise null.
 */
export function duplicateOf(
  tool: string,
  args: Record<string, unknown>,
  saved: Array<{ tool?: string; title: string }>,
  pending: Array<{ tool?: string; args?: Record<string, unknown> }>,
) {
  const title = cardTitle(args);
  if (!title) return null;
  if (saved.some((s) => (!s.tool || s.tool === tool) && similarTitles(s.title, title))) return "saved";
  if (pending.some((p) => p.tool === tool && similarTitles(cardTitle(p.args ?? {}), title))) return "pending";
  return null;
}

/** The reply says a card is on screen or ready, or that something was saved. */
export function claimsCard(reply: string) {
  return (
    /\bcards?\b[^.?!\n]*\b(below|on (your )?screen|to (preview|approve)|ready)\b/i.test(reply) ||
    /\b(put|added|made|drafted|created|set up|turned)\b[^.?!\n]*\b(cards?|proposals?)\b/i.test(reply) ||
    /\b(turn|make)\b[^.?!\n]*\binto\b[^.?!\n]*\bcard\b/i.test(reply) ||
    // Offers to make one instead of making it ("I can draft the activity card").
    /\b(can|could|'ll|will|ready to|before i)\b[^.?!\n]*\b(draft|make|create|put|set up|write|save|add|turn)\b[^.?!\n]*\b(card|entry)\b/i.test(reply)
  );
}

/** The student asked to save or add something now (not later). */
export function asksToSave(text: string) {
  return /\b(save|add)\b/i.test(text) && !/\b(later|another time|next time|for now)\b/i.test(text);
}

/** The student says a task is finished (complete_task runs without a card). */
export function saysDone(text: string) {
  return /\b(done|finished|finish|did (it|that|this)|completed?|sent|submitted|turned (it |that )?in|handed (it )?in|took care|check(ed)? (it |that )?off|mark(ed)?|cross(ed)? (it |that )?off)\b/i.test(
    text,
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
  return /\b(since|started|starting|began|joined|ago|last (year|summer|fall|spring|winter)|this (year|summer|fall|spring)|(19|20)\d\d|january|february|march|april|june|july|august|september|october|november|december)\b/i.test(
    text,
  );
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
      : tool === "create_activity" && !said.timeSaid
        ? ["start_date", "end_date"]
        : [];
  if (!drop.some((k) => k in args)) return args;
  return Object.fromEntries(Object.entries(args).filter(([k]) => !drop.includes(k)));
}

/** The student told the coach about their interests or background. */
export function sharesAboutSelf(text: string) {
  return /\b(i['’]?m (really |kinda |kind of )?into|i am into|i (really |also )?(like|love|enjoy) (?!that|this|it\b|the |how|your|you)|interested in|first (in my family|gen)|my (family|parents|mom|dad|grandma|grandpa)|(little|big|younger|older) (sister|brother))/i.test(
    text,
  );
}
