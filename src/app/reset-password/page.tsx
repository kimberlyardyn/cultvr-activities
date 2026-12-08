import { KeyRound } from "lucide-react";
import { redirect } from "next/navigation";

import { updatePassword } from "@/app/login/actions";
import { PublicNav } from "@/components/public-nav";
import { hasSupabaseEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

type ResetPasswordPageProps = {
  searchParams: Promise<{ message?: string }>;
};

/** Set a new password, reached from the emailed reset link (signed in by it). */
export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  const { message } = await searchParams;

  if (hasSupabaseEnv()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      redirect(
        `/login?reset=1&message=${encodeURIComponent("That reset link has expired. Request a new one below.")}`,
      );
    }
  }

  const inputClass =
    "min-w-0 flex-1 bg-transparent text-sm text-[#1F2433] outline-none placeholder:text-[#1F2433]/38";
  const fieldClass =
    "flex h-12 items-center gap-3 rounded-xl border border-[#1F2433]/12 bg-white/70 px-3 text-[#1F2433]/55 transition focus-within:border-[#3F4A66] focus-within:bg-white";

  return (
    <main className="min-h-[100dvh] overflow-x-hidden bg-[#ECE6E0] px-5 py-6 text-[#1F2433] md:px-10 md:py-7">
      <PublicNav />
      <section className="mx-auto flex min-h-[calc(100dvh-7rem)] w-full max-w-lg items-center justify-center py-8">
        <div className="w-full rounded-[1.75rem] border border-[#1F2433]/10 bg-[#F6F0E8]/90 p-3 shadow-[0_24px_80px_rgba(31,36,51,0.12)]">
          <div className="rounded-[1.35rem] border border-white/70 bg-white/35 p-4 sm:p-6">
            <p className="font-mono text-[0.68rem] uppercase tracking-[0.18em] text-[#1F2433]/55">
              Account security
            </p>
            <h1 className="mt-2 font-serif text-3xl leading-tight sm:text-4xl">Set a new password</h1>
            <p className="mt-3 text-sm leading-6 text-[#1F2433]/55">
              Choose a password you haven&apos;t used for this account, at least 8 characters.
            </p>

            {message ? (
              <div className="mt-5 rounded-xl border border-[#c4697a]/30 bg-[#c4697a]/10 px-4 py-3 text-sm leading-6 text-[#8a3a4a]">
                {message}
              </div>
            ) : null}

            <form action={updatePassword} className="mt-5 grid gap-4">
              <label className="grid gap-2">
                <span className="text-sm font-medium text-[#1F2433]/72">New password</span>
                <span className={fieldClass}>
                  <KeyRound size={17} />
                  <input
                    autoComplete="new-password"
                    className={inputClass}
                    minLength={8}
                    name="password"
                    placeholder="At least 8 characters"
                    required
                    type="password"
                  />
                </span>
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-medium text-[#1F2433]/72">Confirm new password</span>
                <span className={fieldClass}>
                  <KeyRound size={17} />
                  <input
                    autoComplete="new-password"
                    className={inputClass}
                    minLength={8}
                    name="confirm"
                    placeholder="Type it again"
                    required
                    type="password"
                  />
                </span>
              </label>
              <button className="mt-1 inline-flex h-12 items-center justify-center rounded-full bg-[#1F2433] px-5 text-sm font-medium text-[#F6F0E8] transition hover:bg-[#0F1322]">
                Save new password
              </button>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}
