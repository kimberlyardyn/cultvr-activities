import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Records an error a student hit (on the server or in their browser) in
 * app_errors, where the admin progress page lists them, and emails the admins
 * if alerts are on. Never throws: logging must not cause a second failure.
 */

// At most one email per hour; the admin page lists every error.
const ALERT_EVERY_MS = 60 * 60_000;

type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;

export type ErrorEntry = {
  source: "server" | "browser";
  message: string;
  detail?: string;
  path?: string;
  userId?: string | null;
};

export async function logError(entry: ErrorEntry) {
  const admin = createAdminClient();
  if (!admin) return;
  try {
    const { data, error } = await admin
      .from("app_errors")
      .insert({
        source: entry.source,
        message: entry.message.slice(0, 500) || "Unknown error",
        detail: entry.detail?.slice(0, 4000) || null,
        path: entry.path?.slice(0, 300) || null,
        user_id: entry.userId ?? null,
      })
      .select("id")
      .single();
    if (error) {
      console.error("Couldn't record the error:", error.message);
      return;
    }
    await alertIfDue(admin, data.id as string);
  } catch (e) {
    console.error("Couldn't record the error:", e);
  }
}

/** For route handlers that catch a failure and answer with an error message. */
export function logRouteError(path: string, error: unknown, userId?: string | null) {
  const e = error instanceof Error ? error : new Error(String(error));
  return logError({ source: "server", message: e.message, detail: e.stack, path, userId });
}

export function alertsEnabled() {
  return Boolean(env.resendApiKey) && alertRecipients().length > 0;
}

function alertRecipients() {
  return env.alertEmails.length ? env.alertEmails : env.adminEmails;
}

async function alertIfDue(admin: AdminClient, id: string) {
  if (!alertsEnabled()) return;
  const since = new Date(Date.now() - ALERT_EVERY_MS).toISOString();
  const { count } = await admin
    .from("app_errors")
    .select("id", { count: "exact", head: true })
    .eq("alerted", true)
    .gte("created_at", since);
  if (count) return;
  // Claim this alert first, so errors arriving together send one email.
  await admin.from("app_errors").update({ alerted: true }).eq("id", id);

  const { data: recent } = await admin
    .from("app_errors")
    .select("created_at, source, message, path")
    .order("created_at", { ascending: false })
    .limit(5);
  const lines = (recent ?? []).map(
    (r) =>
      `- ${new Date(r.created_at as string).toUTCString()} · ${r.source === "browser" ? "in the browser" : "on the server"}${
        r.path ? ` · ${r.path}` : ""
      }\n  ${r.message}`,
  );
  const adminUrl = `${env.appUrl.replace(/\/$/, "")}/admin`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.alertFrom,
      to: alertRecipients(),
      subject: "Cultivr: a student hit an error",
      text:
        `Something went wrong on Cultivr. The latest errors:\n\n${lines.join("\n\n")}\n\n` +
        `See every error and student progress: ${adminUrl}\n\n` +
        `You'll get at most one of these emails an hour.`,
    }),
  });
  if (!response.ok) console.error("Error alert email failed:", response.status, await response.text());
}
