import type { Instrumentation } from "next";

/**
 * Next.js calls this for any error while handling a request on the server
 * (pages, API routes, server actions). Each one is recorded for the admin
 * page and can trigger an email alert.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logError } = await import("@/lib/error-log");
  const e = error as Error & { digest?: string };
  await logError({
    source: "server",
    message: e.message || "Server error",
    detail: [`${context.routeType} ${context.routePath}`, e.digest ? `digest ${e.digest}` : "", e.stack ?? ""]
      .filter(Boolean)
      .join("\n"),
    path: request.path,
  });
};
