import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { isLocked, RESET_PENDING_COOKIE } from "@/lib/login-lockout";
import { createClient } from "@/lib/supabase/server";

function loginWithMessage(request: Request, message: string) {
  const url = new URL("/login", request.url);
  url.searchParams.set("message", message);
  return NextResponse.redirect(url);
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const error = requestUrl.searchParams.get("error_description") ?? requestUrl.searchParams.get("error");

  // Supabase can hand back an error (cancelled, expired, etc.) instead of a code.
  if (error) {
    return loginWithMessage(request, error);
  }

  if (!code) {
    return loginWithMessage(
      request,
      "That confirmation link is invalid. Please request a new one.",
    );
  }

  const supabase = await createClient();
  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);

  if (exchangeError) {
    return loginWithMessage(
      request,
      "That confirmation link has expired or was already used. Please request a new one.",
    );
  }

  // A password-reset link, or a locked account signing in by email link, goes to
  // the new-password page first.
  const cookieStore = await cookies();
  const resetPending = cookieStore.get(RESET_PENDING_COOKIE)?.value === "1";
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (resetPending || (user?.email && (await isLocked(user.email)))) {
    return NextResponse.redirect(new URL("/reset-password", request.url));
  }

  return NextResponse.redirect(new URL("/dashboard", request.url));
}
