// Client-safe playbook settings (no server imports), shared by the admin UI
// and the server.

/** Max characters kept per uploaded instruction or playbook (~10+ pages). */
export const INSTRUCTION_CHAR_LIMIT = 40_000;

/** Guided session names an admin can attach a playbook to. */
export const GUIDED_SESSION_LABELS = [
  "General Brainstorm",
  "Academic Exploration",
  "Career Exploration",
  "Goal Setting",
  "New Activity",
  "Deepen Activity or Award",
  "Achievement Reflection",
  "Challenge Reflection",
  "Narrative Mining",
  "Interview Prep",
] as const;

/** Total core guidance sent with every message (about 5 pages); the rest is cut. */
export const CORE_GUIDANCE_CHAR_LIMIT = 16_000;
