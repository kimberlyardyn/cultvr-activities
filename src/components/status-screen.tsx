import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Full-page message in the public pages' style: used for errors, missing
 * pages and anything else that replaces a whole screen.
 */
export function StatusScreen({
  eyebrow,
  title,
  children,
  actions,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <main
      className="flex min-h-[100dvh] flex-col bg-[#ECE6E0] px-5 py-6 text-[#1F2433] md:px-10 md:py-7"
      style={{
        backgroundImage:
          "radial-gradient(rgba(31,36,51,0.18) 0.6px, transparent 0.6px), radial-gradient(rgba(31,36,51,0.18) 0.5px, transparent 0.5px)",
        backgroundPosition: "0 0, 7px 11px",
        backgroundSize: "14px 14px, 22px 22px",
      }}
    >
      <Link aria-label="Cultivr home" className="flex items-center gap-3 self-start" href="/">
        <span className="flex size-9 items-center justify-center rounded-full bg-[#1F2433] font-serif text-xl text-[#ECE6E0]">
          c
        </span>
        <span className="font-serif text-2xl">cultivr</span>
      </Link>
      <section className="mx-auto flex w-full max-w-md flex-1 items-center py-10">
        <div className="w-full rounded-[1.75rem] border border-[#1F2433]/10 bg-[#F6F0E8]/90 p-3 shadow-[0_24px_80px_rgba(31,36,51,0.12)]">
          <div className="rounded-[1.35rem] border border-white/70 bg-white/35 p-6">
            <p className="font-mono text-[0.68rem] uppercase tracking-[0.18em] text-[#1F2433]/55">{eyebrow}</p>
            <h1 className="mt-2 font-serif text-3xl leading-tight sm:text-4xl">{title}</h1>
            <div className="mt-3 text-sm leading-6 text-[#1F2433]/70">{children}</div>
            {actions ? <div className="mt-6 flex flex-wrap gap-3">{actions}</div> : null}
          </div>
        </div>
      </section>
    </main>
  );
}

export const primaryButton =
  "inline-flex h-11 items-center justify-center rounded-full bg-[#1F2433] px-5 text-sm font-medium text-[#ECE6E0] transition hover:bg-[#1F2433]/90";
export const secondaryButton =
  "inline-flex h-11 items-center justify-center rounded-full border border-[#1F2433]/15 px-5 text-sm font-medium text-[#1F2433] transition hover:bg-white/50";
