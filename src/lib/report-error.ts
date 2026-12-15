/**
 * Browser-side: tell the server about an error the student hit, so it shows
 * on the admin page (and can trigger an email alert). Safe to call anywhere;
 * it never throws, and the same error is only sent once per page load.
 */
const sent = new Set<string>();

export function reportError(error: { message?: string; stack?: string; digest?: string } | string) {
  if (typeof window === "undefined") return;
  const message = (typeof error === "string" ? error : error.message || "Unknown error").slice(0, 500);
  const detail = typeof error === "string" ? "" : (error.digest ? `digest ${error.digest}\n` : "") + (error.stack ?? "");
  const key = `${message}|${window.location.pathname}`;
  if (sent.has(key) || sent.size > 20) return;
  sent.add(key);
  try {
    void fetch("/api/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, detail: detail.slice(0, 4000), path: window.location.pathname }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never cause a second error.
  }
}
