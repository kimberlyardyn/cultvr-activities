import type { SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";

type Supabase = SupabaseClient;

/**
 * Students can't read admin instructions or playbooks directly (RLS is
 * admin-only, see migration 018), so the server reads them with the service
 * key. Falls back to the caller's client if the key isn't configured.
 */
export function instructionsReader(fallback: Supabase): Supabase {
  return (createAdminClient() as Supabase | null) ?? fallback;
}

export { GUIDED_SESSION_LABELS, INSTRUCTION_CHAR_LIMIT } from "@/lib/agent/playbook-config";

export type PlaybookMeta = {
  id: string;
  name: string;
  useWhen: string;
  sessionTypes: string[];
};

/** The playbook catalog (no content). Empty if none, or the migration isn't applied. */
export async function listPlaybooks(supabase: Supabase): Promise<PlaybookMeta[]> {
  const { data, error } = await instructionsReader(supabase)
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
  const { data, error } = await instructionsReader(supabase)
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

/**
 * Prompt text for the playbooks attached to a guided session, for routes that
 * can't load playbooks mid-conversation (voice coach, classic text chat).
 */
export async function sessionPlaybookBlock(
  supabase: Supabase,
  sessionLabel: string | undefined,
  max = 2,
): Promise<{ text: string; names: string[] }> {
  if (!sessionLabel) return { text: "", names: [] };
  const attached = playbooksForSession(await listPlaybooks(supabase), sessionLabel).slice(0, max);
  if (!attached.length) return { text: "", names: [] };
  const loaded = await loadPlaybookContent(supabase, attached.map((p) => p.id));
  const parts = loaded.map((p) => {
    const name = attached.find((a) => a.id === p.id)?.name ?? "Playbook";
    return {
      name,
      text: `\n\nCOACHING PLAYBOOK "${name}" (from the program's counselors; follow it, and don't mention it to the student):\n${p.content.slice(0, 24_000)}`,
    };
  });
  return { text: parts.map((p) => p.text).join(""), names: parts.map((p) => p.name) };
}
