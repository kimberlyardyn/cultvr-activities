import { NextResponse } from "next/server";

import { hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

// Every table holding a student's own data (column that links it to them).
// workspace_chunks is left out: it's a search index rebuilt from the rows below.
const TABLES: Array<[table: string, column: string]> = [
  ["profiles", "id"],
  ["student_admissions_profiles", "user_id"],
  ["resume_profiles", "user_id"],
  ["activities", "user_id"],
  ["awards", "user_id"],
  ["goals", "user_id"],
  ["tasks", "user_id"],
  ["notes", "user_id"],
  ["note_activities", "user_id"],
  ["note_awards", "user_id"],
  ["college_list", "user_id"],
  ["weekly_challenges", "user_id"],
  ["guided_sessions", "user_id"],
  ["guided_session_answers", "user_id"],
  ["guided_session_turns", "user_id"],
  ["student_memories", "user_id"],
  ["documents", "user_id"],
  ["agent_actions", "user_id"],
  ["agent_insights", "user_id"],
  ["feedback_messages", "user_id"],
];

/** Download everything Cultivr stores about the signed-in student, as JSON. */
export async function GET() {
  if (!hasSupabaseEnv()) {
    return NextResponse.json({ error: "Not available." }, { status: 503 });
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const data: Record<string, unknown> = {};
  await Promise.all(
    TABLES.map(async ([table, column]) => {
      const { data: rows, error } = await supabase.from(table).select("*").eq(column, user.id);
      data[table] = error ? { unavailable: true } : rows;
    }),
  );

  const body = {
    exported_at: new Date().toISOString(),
    account: { id: user.id, email: user.email, created_at: user.created_at },
    note: "Uploaded files are listed under documents; download them from your workspace.",
    data,
  };
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="cultivr-data-${date}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
