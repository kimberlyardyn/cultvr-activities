import type { ReactNode } from "react";

import { PublicNav } from "@/components/public-nav";

/** Shared layout for the Privacy Policy and Terms pages. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-[100dvh] overflow-x-hidden bg-[#ECE6E0] px-5 py-6 text-[#1F2433] md:px-10 md:py-7">
      <PublicNav />
      <article className="mx-auto w-full max-w-2xl py-10">
        <p className="rounded-xl border border-[#E0B26B]/50 bg-[#E0B26B]/15 px-4 py-3 text-sm leading-6">
          <strong>Draft, pending legal review.</strong> This page describes how Cultivr works today
          and will be finalized after review.
        </p>
        <h1 className="mt-8 font-serif text-4xl leading-tight md:text-5xl">{title}</h1>
        <p className="mt-2 text-sm text-[#1F2433]/60">Last updated {updated}</p>
        <div className="legal mt-8 grid gap-6 text-[0.95rem] leading-7 text-[#1F2433]/85 [&_h2]:mt-4 [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:text-[#1F2433] [&_li]:ml-5 [&_li]:list-disc [&_ul]:grid [&_ul]:gap-1.5">
          {children}
        </div>
      </article>
    </main>
  );
}

export const CONTACT_EMAIL_PLACEHOLDER = "[contact email]";
