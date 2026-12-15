import type OpenAI from "openai";

import type { PlaybookMeta } from "@/lib/agent/playbooks";

/**
 * Picks the counselors' playbooks that fit what the student is working on
 * right now, so the agent gets them up front. In testing with simulated
 * students, the agent almost never loaded a playbook on its own (0 of ~70
 * replies), even while writing activity descriptions. A quick, separate call
 * chooses instead; it runs while the student's workspace loads.
 */
export async function routePlaybooks(
  openai: OpenAI,
  model: string,
  playbooks: PlaybookMeta[],
  exchange: { coach?: string; student: string },
  alreadyLoaded: string[],
): Promise<string[]> {
  const candidates = playbooks.filter((p) => !alreadyLoaded.includes(p.id));
  // Short replies ("9th", "yes") keep whatever is already loaded.
  if (!candidates.length || exchange.student.trim().split(/\s+/).length < 3) return [];
  const names = [...new Set(candidates.map((p) => p.name))];
  try {
    const response = await openai.responses.create(
      {
        model,
        input: [
          {
            role: "system",
            content: `You route a college-coaching conversation to the counselors' playbooks. Given the latest exchange, list the playbooks whose topic the student is working on right now (usually none or one; at most two). Choose none for greetings, small talk, profile basics (grade, school, location), reminders or scheduling, thanks or goodbyes, and anything not clearly about a playbook's topic.\n\nPlaybooks:\n${candidates
              .map((p) => `- ${p.name}${p.useWhen ? `: ${p.useWhen}` : ""}`)
              .join("\n")}`,
          },
          {
            role: "user",
            content: `${exchange.coach ? `Coach: ${exchange.coach.slice(0, 1200)}\n` : ""}Student: ${exchange.student.slice(0, 1500)}`,
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "playbook_route",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["playbooks"],
              properties: {
                playbooks: { type: "array", maxItems: 2, items: { type: "string", enum: names } },
              },
            },
          },
        },
        max_output_tokens: 80,
      },
      { timeout: 5000, maxRetries: 0 },
    );
    const chosen = (JSON.parse(response.output_text || "{}") as { playbooks?: unknown }).playbooks;
    if (!Array.isArray(chosen)) return [];
    return candidates.filter((p) => chosen.includes(p.name)).map((p) => p.id);
  } catch {
    // The agent still works without it (and can load a playbook itself).
    return [];
  }
}
