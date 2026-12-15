import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { env, hasSupabaseEnv } from "@/lib/env";

/**
 * Keeps students signed in. A sign-in's access token lasts an hour; when it
 * runs out, this renews it with the refresh token and saves the new one in
 * the browser's cookies, before the page renders. Pages can't save cookies
 * themselves, and Supabase accepts each refresh token only once, so without
 * this a student would be signed out soon after the hour.
 *
 * Next.js only runs this from src/ (next to app/), not the project root.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request,
  });

  if (!hasSupabaseEnv()) {
    return response;
  }

  const supabase = createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Renews the session only if it has run out, so most requests make no call
  // to Supabase. This doesn't check who the student is: every page and API
  // route does that itself with getUser().
  await supabase.auth.getSession();

  return response;
}

export const config = {
  matcher: [
    // Pages (and their server actions), not static files. API routes are left
    // out: they already check the sign-in and can save renewed cookies
    // themselves, and this keeps agent replies from waiting on an extra step.
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
