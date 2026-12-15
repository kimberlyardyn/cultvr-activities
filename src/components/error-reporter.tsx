"use client";

import { useEffect } from "react";

import { reportError } from "@/lib/report-error";

// Browser noise that isn't a problem with the app.
const IGNORED = /ResizeObserver loop|Script error\.?$|Non-Error promise rejection|AbortError|The user aborted|Load failed$|Failed to fetch$|NetworkError/i;

/** Reports uncaught errors in the browser, so failures don't go unnoticed. */
export function ErrorReporter() {
  useEffect(() => {
    function onError(event: ErrorEvent) {
      // Only our own scripts (not browser extensions or other sites).
      if (event.filename && !event.filename.startsWith(window.location.origin)) return;
      const message = event.error?.message ?? event.message;
      if (!message || IGNORED.test(message)) return;
      reportError({ message, stack: event.error?.stack });
    }
    function onRejection(event: PromiseRejectionEvent) {
      const reason = event.reason as { message?: string; stack?: string } | string | undefined;
      const message = typeof reason === "string" ? reason : reason?.message;
      if (!message || IGNORED.test(message)) return;
      reportError(typeof reason === "string" ? reason : { message, stack: reason?.stack });
    }
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
