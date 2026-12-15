import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";

import { routePlaybooks } from "@/lib/agent/playbook-router";
import type { PlaybookMeta } from "@/lib/agent/playbooks";

const playbooks = [
  { id: "p1", name: "Activities List", useWhen: "writing activity descriptions", sessionTypes: [] },
  { id: "p2", name: "College Tiers", useWhen: "building a college list", sessionTypes: [] },
] as unknown as PlaybookMeta[];

function fakeOpenAI(answer: string | Error) {
  const create = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return { output_text: answer };
  });
  return { client: { responses: { create } } as unknown as OpenAI, create };
}

describe("routePlaybooks", () => {
  it("returns the ids of the playbooks the model picked", async () => {
    const { client } = fakeOpenAI(JSON.stringify({ playbooks: ["College Tiers"] }));
    const ids = await routePlaybooks(client, "m", playbooks, { student: "which colleges are reaches for me?" }, []);
    expect(ids).toEqual(["p2"]);
  });

  it("skips short replies without calling the model", async () => {
    const { client, create } = fakeOpenAI("{}");
    expect(await routePlaybooks(client, "m", playbooks, { student: "9th" }, [])).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it("doesn't pick playbooks that are already loaded", async () => {
    const { client } = fakeOpenAI(JSON.stringify({ playbooks: ["Activities List"] }));
    const ids = await routePlaybooks(client, "m", playbooks, { student: "help me word my soccer entry" }, ["p1"]);
    expect(ids).toEqual([]);
  });

  it("returns nothing if the model call fails", async () => {
    const { client } = fakeOpenAI(new Error("timeout"));
    expect(await routePlaybooks(client, "m", playbooks, { student: "help me word my soccer entry" }, [])).toEqual([]);
  });
});
