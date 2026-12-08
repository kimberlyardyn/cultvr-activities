import type { SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";

type Db = SupabaseClient;

export type SearchReservation = {
  /** Searches left today, before this message. */
  left: number;
  /** Searches this message may run (reserved up front). */
  budget: number;
  /** Record the searches actually run and release the unused reservations. */
  settle: (queries: string[]) => Promise<void>;
};

/**
 * Reserve this message's web-search allowance before calling the model, so a
 * parallel request (another tab) already sees it counted. Usage lives in
 * agent_search_usage, which only the server can touch; if that table or the
 * service key isn't available, it falls back to the student's own
 * agent_actions log. If usage can't be read, search is off (fails closed).
 */
export async function reserveSearches(
  userClient: Db,
  userId: string,
  since: string,
  dailyLimit: number,
  perMessage: number,
): Promise<SearchReservation> {
  const none = (left: number): SearchReservation => ({ left, budget: 0, settle: async () => {} });

  const admin = createAdminClient() as Db | null;
  let store: { db: Db; table: string; row: (query: string) => Record<string, unknown> } | null = null;
  let used = 0;

  if (admin) {
    const { count, error } = await admin
      .from("agent_search_usage")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if (!error) {
      store = { db: admin, table: "agent_search_usage", row: (query) => ({ user_id: userId, query }) };
      used = count ?? 0;
    }
  }
  if (!store) {
    const { count, error } = await userClient
      .from("agent_actions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("tool", "web_search")
      .gte("created_at", since);
    if (error) {
      console.error("Web search count failed:", error.message);
      return none(0);
    }
    store = {
      db: userClient,
      table: "agent_actions",
      row: (query) => ({
        user_id: userId,
        tool: "web_search",
        args: { query },
        status: "executed",
        result: query ? "Searched the web" : "Reserved web search",
      }),
    };
    used = count ?? 0;
  }

  const left = Math.max(0, dailyLimit - used);
  const want = Math.min(left, perMessage);
  if (!want) return none(left);

  const { data, error } = await store.db
    .from(store.table)
    .insert(Array.from({ length: want }, () => store.row("")))
    .select("id");
  if (error || !data?.length) {
    console.error("Web search reservation failed:", error?.message);
    return none(left);
  }
  const ids = data.map((r) => r.id as string);
  const { db, table, row } = store;

  let settled = false;
  return {
    left,
    budget: ids.length,
    settle: async (queries) => {
      if (settled) return;
      settled = true;
      const usedIds = ids.slice(0, queries.length);
      const unused = ids.slice(queries.length);
      const results = await Promise.all([
        ...usedIds.map((id, i) => {
          const r = row(queries[i]);
          const patch = table === "agent_search_usage" ? { query: r.query } : { args: r.args, result: r.result };
          return db.from(table).update(patch).eq("id", id);
        }),
        ...(unused.length ? [db.from(table).delete().in("id", unused)] : []),
      ]);
      for (const r of results) if (r.error) console.error("Web search settle failed:", r.error.message);
    },
  };
}
