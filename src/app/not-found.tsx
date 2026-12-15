import Link from "next/link";

import { primaryButton, secondaryButton, StatusScreen } from "@/components/status-screen";

export default function NotFound() {
  return (
    <StatusScreen
      actions={
        <>
          <Link className={primaryButton} href="/dashboard">
            Go to my workspace
          </Link>
          <Link className={secondaryButton} href="/">
            Home page
          </Link>
        </>
      }
      eyebrow="Page not found"
      title="We couldn't find that page"
    >
      <p>The link may be old or mistyped. Everything you&apos;ve saved is still in your workspace.</p>
    </StatusScreen>
  );
}
