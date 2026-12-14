import type { SupabaseClient } from "@supabase/supabase-js";

export type StoredMessage = {
  role: "user" | "agent" | "result";
  text: string;
  data?: Record<string, unknown>;
};

/** The thread to append to: the given one if it's the student's, else a new one. */
export async function ensureThread(
  supabase: SupabaseClient,
  userId: string,
  threadId?: string | null,
): Promise<string | null> {
  if (threadId) {
    const { data } = await supabase
      .from("agent_threads")
      .select("id")
      .eq("id", threadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (data?.id) return data.id as string;
  }
  const { data, error } = await supabase
    .from("agent_threads")
    .insert({ user_id: userId })
    .select("id")
    .single();
  if (error) {
    console.error("ensureThread failed:", error.message);
    return null;
  }
  return data.id as string;
}

/** Save messages to a thread (best-effort). */
export async function appendMessages(
  supabase: SupabaseClient,
  userId: string,
  threadId: string | null,
  messages: StoredMessage[],
) {
  if (!threadId || !messages.length) return;
  const rows = messages
    .filter((m) => m.text.trim())
    .map((m) => ({ thread_id: threadId, user_id: userId, role: m.role, text: m.text.slice(0, 8000), data: m.data ?? {} }));
  if (!rows.length) return;
  const [{ error }] = await Promise.all([
    supabase.from("agent_messages").insert(rows),
    supabase.from("agent_threads").update({ updated_at: new Date().toISOString() }).eq("id", threadId),
  ]);
  if (error) console.error("appendMessages failed:", error.message);
}

/** The student's most recent conversation (last 60 messages), if any. */
export async function loadLatestThread(supabase: SupabaseClient, userId: string) {
  const { data: thread, error } = await supabase
    .from("agent_threads")
    .select("id")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !thread) return null;
  const { data: messages } = await supabase
    .from("agent_messages")
    .select("role,text,data,created_at")
    .eq("thread_id", thread.id)
    .order("created_at", { ascending: false })
    .limit(60);
  return { id: thread.id as string, messages: (messages ?? []).reverse() as Array<StoredMessage & { created_at: string }> };
}
