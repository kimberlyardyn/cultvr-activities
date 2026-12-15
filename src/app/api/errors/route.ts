import { NextResponse } from "next/server";
import { z } from "zod";

import { hasSupabaseEnv } from "@/lib/env";
import { logError } from "@/lib/error-log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** The browser reports an error a student hit (see lib/report-error.ts). */
const schema = z.object({
  message: z.string().min(1).max(2000),
  detail: z.string().max(8000).optional(),
  path: z.string().max(500).optional(),
});

// Browser reports allowed per minute across everyone, so a broken page (or
// someone scripting requests) can't flood the table.
const MAX_PER_MINUTE = 30;

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !hasSupabaseEnv()) return new NextResponse(null, { status: 204 });

  const admin = createAdminClient();
  if (!admin) return new NextResponse(null, { status: 204 });
  const { count } = await admin
    .from("app_errors")
    .select("id", { count: "exact", head: true })
    .eq("source", "browser")
    .gte("created_at", new Date(Date.now() - 60_000).toISOString());
  if ((count ?? 0) >= MAX_PER_MINUTE) return new NextResponse(null, { status: 204 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  await logError({ source: "browser", ...parsed.data, userId: user?.id ?? null });
  return new NextResponse(null, { status: 204 });
}
