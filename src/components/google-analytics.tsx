"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { Suspense, useEffect } from "react";

/**
 * Google Analytics 4 (gtag.js) integration for the App Router.
 *
 * - Loads the gtag script once via next/script with `afterInteractive` strategy
 *   (recommended for analytics — non-blocking, runs after hydration).
 * - Tracks SPA route changes manually because gtag only auto-fires page_view
 *   on the initial HTML load; client-side navigations need an explicit
 *   `gtag("config", ID, { page_path })` call.
 *
 * Configured via the NEXT_PUBLIC_GA_ID env var. If unset, this component
 * renders nothing so dev environments stay clean.
 *
 * Student privacy: analytics runs on public pages only (never inside the
 * signed-in workspace), with Google signals and ad personalization off, and
 * page paths are sent without query strings.
 */
const PRIVATE_PREFIXES = ["/dashboard", "/reset-password", "/auth", "/api"];

export function isPrivatePath(pathname: string | null) {
  return !pathname || PRIVATE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function GoogleAnalytics() {
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  const pathname = usePathname();
  if (!gaId) return null;
  // Not loaded at all when the visit starts inside the workspace.
  if (isPrivatePath(pathname)) return null;

  return (
    <>
      <Script
        async
        src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
        strategy="afterInteractive"
      />
      <Script id="ga-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${gaId}', {
            send_page_view: false,
            allow_google_signals: false,
            allow_ad_personalization_signals: false
          });
        `}
      </Script>
      <Suspense fallback={null}>
        <RouteChangeTracker gaId={gaId} />
      </Suspense>
    </>
  );
}

/**
 * Sends a `page_view` event to GA whenever the App Router pathname or query
 * string changes. Wrapped in Suspense by the parent because `useSearchParams`
 * suspends during streaming SSR.
 */
function RouteChangeTracker({ gaId }: { gaId: string }) {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as Window & {
      gtag?: (...args: unknown[]) => void;
    };
    if (typeof win.gtag !== "function") return;
    // Nothing is sent from inside the workspace, even after navigating there.
    if (isPrivatePath(pathname)) return;

    // Path only: query strings can carry messages or other details.
    win.gtag("event", "page_view", {
      page_path: pathname,
      page_location: `${window.location.origin}${pathname}`,
      send_to: gaId,
    });
  }, [gaId, pathname]);

  return null;
}
