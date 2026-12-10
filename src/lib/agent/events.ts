import type { SupabaseClient } from "@supabase/supabase-js";

/** Things that happen in a student's workspace, for the planner to react to. */
export type AgentEventKind =
  | "action_executed"
  | "task_completed"
  | "goal_achieved"
  | "activity_added"
  | "award_added"
  | "session_saved"
  | "profile_updated"
  | "conversation_digested"
  | "plan_created";

/** Record an event (best-effort: never blocks or fails the user's action). */
export async function emitEvent(
  supabase: SupabaseClient,
  userId: string,
  kind: AgentEventKind,
  payload: Record<string, unknown> = {},
) {
  try {
    const { error } = await supabase.from("agent_events").insert({ user_id: userId, kind, payload });
    if (error) console.error("emitEvent failed:", error.message);
  } catch (error) {
    console.error("emitEvent failed:", error);
  }
}
