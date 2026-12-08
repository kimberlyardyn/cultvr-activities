"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  clearLockout,
  isLocked,
  MAX_FAILED_LOGINS,
  recordFailedLogin,
  RESET_PENDING_COOKIE,
} from "@/lib/login-lockout";
import { createClient } from "@/lib/supabase/server";

const LOCKED_MESSAGE = `For your security, sign-in is locked after ${MAX_FAILED_LOGINS} wrong passwords. Enter your email below and we'll send a link to set a new password.`;

function formValue(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function redirectWithMessage(message: string, extra = "") {
  redirect(`/login?message=${encodeURIComponent(message)}${extra}`);
}

export async function signInWithPassword(formData: FormData) {
  const email = formValue(formData, "email").toLowerCase();
  const password = formValue(formData, "password");

  // Locked accounts can't sign in with a password until they set a new one,
  // even with the right password.
  if (await isLocked(email)) redirectWithMessage(LOCKED_MESSAGE, "&reset=1");

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    const wrongPassword =
      error.code === "invalid_credentials" || /invalid login credentials/i.test(error.message);
    if (!wrongPassword) redirectWithMessage(error.message);
    const { locked, remaining } = await recordFailedLogin(email);
    if (locked) redirectWithMessage(LOCKED_MESSAGE, "&reset=1");
    redirectWithMessage(
      `Wrong email or password. ${remaining} ${remaining === 1 ? "try" : "tries"} left before you'll need to set a new password.`,
    );
  }
  await clearLockout(email);
  redirect("/dashboard");
}

/** Email a link to set a new password (forgot it, want to change it, or locked out). */
export async function requestPasswordReset(formData: FormData) {
  const email = formValue(formData, "email").toLowerCase();
  if (!email) redirectWithMessage("Enter your email to get a reset link.", "&reset=1");
  const origin = (await headers()).get("origin") ?? "http://localhost:3000";
  const supabase = await createClient();

  // Same callback URL as sign-up (already allowed in Supabase); the cookie tells
  // it to open the new-password page.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback`,
  });
  if (error && !/rate limit|too many/i.test(error.message)) {
    console.error("Password reset email failed:", error.message);
  }
  if (error && /rate limit|too many/i.test(error.message)) {
    redirectWithMessage("Too many reset emails. Please wait a few minutes and try again.", "&reset=1");
  }
  (await cookies()).set(RESET_PENDING_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60,
    path: "/",
  });
  // Same message whether or not the account exists.
  redirectWithMessage(
    "If an account exists for that email, we sent a link to set a new password. Open it in this browser.",
  );
}

/** Save a new password for the signed-in user (from the reset link). */
export async function updatePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const back = (message: string) => redirect(`/reset-password?message=${encodeURIComponent(message)}`);

  if (password.length < 8) back("Use at least 8 characters.");
  if (password !== confirm) back("The two passwords don't match.");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirectWithMessage("That reset link has expired. Request a new one.", "&reset=1");

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    // Supabase refuses to reuse the current password.
    if (error.code === "same_password" || /different from the old password/i.test(error.message)) {
      back("Choose a new password, not the one you already use.");
    }
    if (error.code === "weak_password") back(error.message);
    back("Couldn't save that password. Please try again.");
  }
  await clearLockout(user?.email);
  (await cookies()).delete(RESET_PENDING_COOKIE);
  redirect("/dashboard");
}

export async function signUpWithPassword(formData: FormData) {
  const email = formValue(formData, "email");
  const password = formValue(formData, "password");
  const fullName = formValue(formData, "fullName");
  // Students must confirm they're 13+ and accept the Terms and Privacy Policy.
  if (formData.get("age_ok") !== "on") {
    redirectWithMessage(
      "Please confirm you're 13 or older and agree to the Terms of Use and Privacy Policy.",
      "&mode=signup",
    );
  }
  const origin = (await headers()).get("origin") ?? "http://localhost:3000";
  const supabase = await createClient();

  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
      data: {
        full_name: fullName,
        age_13_plus_confirmed: true,
        terms_accepted_at: new Date().toISOString(),
      },
    },
  });

  if (error) redirectWithMessage(error.message);
  redirectWithMessage("Check your email to confirm your account.");
}

export async function signInWithMagicLink(formData: FormData) {
  const email = formValue(formData, "email");
  const origin = (await headers()).get("origin") ?? "http://localhost:3000";
  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
      // New accounts go through "Create" (age check + terms), not magic link.
      shouldCreateUser: false,
    },
  });

  if (error) {
    if (/signups not allowed|user not found/i.test(error.message)) {
      redirectWithMessage("We couldn't find an account for that email. Use Create to make one.");
    }
    redirectWithMessage(error.message);
  }
  redirectWithMessage("Magic link sent. Check your email.");
}
