import type { AgentToolName } from "@/lib/agent/tools";

/**
 * Autonomy tiers for the central agent.
 * - auto: small, reversible actions the agent does itself (with Undo).
 * - approve: anything that adds, changes or removes profile content waits for
 *   one tap (the only removal is taking a college off the list, when asked).
 * Other deletions and anything sent outside the app aren't agent tools at all.
 */
export type Tier = "auto" | "approve";

const AUTO_TOOLS = new Set<AgentToolName>(["remember", "complete_task"]);

export function tierOf(tool: AgentToolName): Tier {
  return AUTO_TOOLS.has(tool) ? "auto" : "approve";
}
