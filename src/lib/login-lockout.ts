import { createAdminClient } from "@/lib/supabase/admin";

/** Set while a reset email is out, so /auth/callback opens the new-password page. */
export const RESET_PENDING_COOKIE = "cultvr-reset-pending";

/** Wrong passwords allowed before the account must set a new password. */
export const MAX_FAILED_LOGINS = 5;

/**
 * Failed password sign-ins, kept in login_lockouts (service key only, so it
 * can't be reset from the browser). If the key or table isn't available these
 * are no-ops, so nobody gets locked out by a configuration problem.
 */
function db() {
  return createAdminClient();
}

function key(email: string) {
  return email.trim().toLowerCase();
}

export async function isLocked(email: string): Promise<boolean> {
  const admin = db();
  if (!admin || !email) return false;
  const { data, error } = await admin
    .from("login_lockouts")
    .select("locked_at")
    .eq("email", key(email))
    .maybeSingle();
  if (error) {
    console.error("Lockout check failed:", error.message);
    return false;
  }
  return Boolean(data?.locked_at);
}

/** Count a wrong password. Returns whether the account is now locked and tries left. */
export async function recordFailedLogin(email: string): Promise<{ locked: boolean; remaining: number }> {
  const admin = db();
  const fallback = { locked: false, remaining: MAX_FAILED_LOGINS };
  if (!admin || !email) return fallback;
  const { data } = await admin
    .from("login_lockouts")
    .select("failed_attempts")
    .eq("email", key(email))
    .maybeSingle();
  const attempts = ((data?.failed_attempts as number | undefined) ?? 0) + 1;
  const locked = attempts >= MAX_FAILED_LOGINS;
  const now = new Date().toISOString();
  const { error } = await admin.from("login_lockouts").upsert(
    { email: key(email), failed_attempts: attempts, locked_at: locked ? now : null, updated_at: now },
    { onConflict: "email" },
  );
  if (error) {
    console.error("Lockout update failed:", error.message);
    return fallback;
  }
  return { locked, remaining: Math.max(0, MAX_FAILED_LOGINS - attempts) };
}

/** After a successful sign-in or a new password: start fresh. */
export async function clearLockout(email: string | null | undefined) {
  const admin = db();
  if (!admin || !email) return;
  const { error } = await admin.from("login_lockouts").delete().eq("email", key(email));
  if (error) console.error("Lockout clear failed:", error.message);
}
