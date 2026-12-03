import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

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

export type PlaybookMeta = {
  id: string;
  name: string;
  useWhen: string;
  sessionTypes: string[];
};

/** The playbook catalog (no content). Empty if none, or the migration isn't applied. */
export async function listPlaybooks(supabase: Supabase): Promise<PlaybookMeta[]> {
  const { data, error } = await supabase
    .from("admin_ai_instructions")
    .select("id,title,file_name,use_when,session_types")
    .eq("kind", "playbook")
    .order("created_at", { ascending: true })
    .limit(30);
  if (error || !data) return [];
  return data.map((row) => ({
    id: row.id as string,
    name: ((row.title as string | null) || (row.file_name as string | null) || "Playbook").trim(),
    useWhen: ((row.use_when as string | null) ?? "").trim(),
    sessionTypes: Array.isArray(row.session_types) ? (row.session_types as string[]) : [],
  }));
}

/** Full text of the given playbooks. */
export async function loadPlaybookContent(
  supabase: Supabase,
  ids: string[],
): Promise<Array<{ id: string; content: string }>> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("admin_ai_instructions")
    .select("id,content")
    .eq("kind", "playbook")
    .in("id", ids);
  if (error || !data) return [];
  return data.map((row) => ({ id: row.id as string, content: (row.content as string) ?? "" }));
}

/** Playbooks attached to a guided session (by its name). */
export function playbooksForSession(playbooks: PlaybookMeta[], sessionLabel: string | undefined) {
  if (!sessionLabel) return [];
  return playbooks.filter((p) => p.sessionTypes.includes(sessionLabel));
}
