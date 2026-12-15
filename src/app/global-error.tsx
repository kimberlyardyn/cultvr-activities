"use client";

import { useEffect } from "react";

import { reportError } from "@/lib/report-error";
import "./globals.css";

/** Last resort when the whole app shell fails: plain, self-contained page. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!error.digest) reportError(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-[100dvh] items-center justify-center bg-[#ECE6E0] px-5 text-[#1F2433]">
        <div className="max-w-md rounded-3xl border border-[#1F2433]/10 bg-[#F6F0E8] p-7 shadow-[0_24px_80px_rgba(31,36,51,0.12)]">
          <p className="font-mono text-[0.68rem] uppercase tracking-[0.18em] text-[#1F2433]/55">
            Something went wrong
          </p>
          <h1 className="mt-2 text-3xl font-semibold leading-tight">Cultivr didn&apos;t load</h1>
          <p className="mt-3 text-sm leading-6 text-[#1F2433]/70">
            Something went wrong on our end, and we&apos;ve been told about it. Your saved work is safe.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              className="h-11 rounded-full bg-[#1F2433] px-5 text-sm font-medium text-[#ECE6E0]"
              onClick={reset}
              type="button"
            >
              Try again
            </button>
            {/* A full reload, since the app shell itself failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="inline-flex h-11 items-center rounded-full border border-[#1F2433]/15 px-5 text-sm" href="/">
              Go to the home page
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
