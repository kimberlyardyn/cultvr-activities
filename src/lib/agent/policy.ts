import type { AgentToolName } from "@/lib/agent/tools";

/**
 * Autonomy tiers for the central agent.
 * - auto: small, reversible actions the agent does itself (with Undo).
 * - approve: anything that adds or changes profile content waits for one tap.
 * Deletions and anything sent outside the app aren't agent tools at all.
 */
export type Tier = "auto" | "approve";

const AUTO_TOOLS = new Set<AgentToolName>(["remember", "complete_task"]);

export function tierOf(tool: AgentToolName): Tier {
  return AUTO_TOOLS.has(tool) ? "auto" : "approve";
}
