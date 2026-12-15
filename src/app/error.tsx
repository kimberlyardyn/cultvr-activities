"use client";

import Link from "next/link";
import { useEffect } from "react";

import { primaryButton, secondaryButton, StatusScreen } from "@/components/status-screen";
import { reportError } from "@/lib/report-error";

/** Shown instead of a blank page when part of the app fails to load. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Server failures (they carry a digest) are already logged on the server.
    if (!error.digest) reportError(error);
  }, [error]);

  return (
    <StatusScreen
      actions={
        <>
          <button className={primaryButton} onClick={reset} type="button">
            Try again
          </button>
          <Link className={secondaryButton} href="/dashboard">
            Go to my workspace
          </Link>
        </>
      }
      eyebrow="Something went wrong"
      title="That didn't load"
    >
      <p>
        Something went wrong on our end, and we&apos;ve been told about it. Your saved work is safe. Try again,
        or head back to your workspace.
      </p>
    </StatusScreen>
  );
}
