import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { StatusScreen } from "@/components/status-screen";
import { loadRecentErrors, loadStudentProgress, timeAgo } from "@/lib/admin/progress";
import { env, hasSupabaseEnv, isAdminEmail } from "@/lib/env";
import { alertsEnabled } from "@/lib/error-log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Student progress · Cultvr" };

const WEEK_MS = 7 * 86_400_000;

/**
 * Admins only: how each student is doing (profile basics, activities, last
 * active) and the errors students hit recently.
 */
export default async function AdminPage() {
  if (!hasSupabaseEnv()) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!isAdminEmail(user.email)) notFound();

  const admin = createAdminClient();
  if (!admin) {
    return (
      <StatusScreen eyebrow="Admin" title="Almost there">
        <p>This page needs the SUPABASE_SERVICE_ROLE_KEY setting on the server.</p>
      </StatusScreen>
    );
  }

  const [everyone, { errors, missingTable }] = await Promise.all([
    loadStudentProgress(admin),
    loadRecentErrors(admin),
  ]);
  // Admin accounts aren't students; leave them out of the counts.
  const students = everyone.filter((s) => !isAdminEmail(s.email));
  // Rendered fresh for every visit (it reads the signed-in admin's cookies).
  const now = requestTime();
  const basicsDone = students.filter((s) => !s.missingBasics.length).length;
  const withActivities = students.filter((s) => s.activities > 0).length;
  const activeThisWeek = students.filter(
    (s) => s.lastActiveAt && now - new Date(s.lastActiveAt).getTime() < WEEK_MS,
  ).length;
  const errorsThisWeek = errors.filter((e) => now - new Date(e.created_at).getTime() < WEEK_MS).length;

  return (
    <main className="min-h-[100dvh] bg-[#ECE6E0] px-4 py-6 text-[#1F2433] md:px-10 md:py-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[0.68rem] uppercase tracking-[0.18em] text-[#1F2433]/55">Admin</p>
            <h1 className="mt-1 font-serif text-4xl leading-tight">Student progress</h1>
          </div>
          <Link
            className="rounded-full border border-[#1F2433]/15 px-4 py-2 text-sm transition hover:bg-white/50"
            href="/dashboard"
          >
            Back to workspace
          </Link>
        </header>

        <section aria-label="Summary" className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Students" value={students.length} />
          <Stat label="Finished basics" total={students.length} value={basicsDone} />
          <Stat label="Added an activity" total={students.length} value={withActivities} />
          <Stat label="Active this week" total={students.length} value={activeThisWeek} />
          <Stat label="Errors this week" tone={errorsThisWeek ? "warn" : undefined} value={errorsThisWeek} />
        </section>

        <section className="rounded-3xl border border-[#1F2433]/10 bg-[#F6F0E8] p-4 md:p-5">
          <h2 className="font-serif text-2xl">Students</h2>
          <p className="mt-1 text-sm text-[#1F2433]/60">
            Most recently active first. &ldquo;Basics&rdquo; means grade, school and location are saved.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="text-[0.7rem] uppercase tracking-wide text-[#1F2433]/55">
                <tr className="border-b border-[#1F2433]/10">
                  <th className="py-2 pr-3 font-medium">Student</th>
                  <th className="py-2 pr-3 font-medium">Basics</th>
                  <th className="py-2 pr-3 text-right font-medium">Activities</th>
                  <th className="py-2 pr-3 text-right font-medium">Awards</th>
                  <th className="py-2 pr-3 text-right font-medium">Goals</th>
                  <th className="py-2 pr-3 text-right font-medium">Colleges</th>
                  <th className="py-2 pr-3 text-right font-medium">Chats</th>
                  <th className="py-2 pr-3 font-medium">Last active</th>
                  <th className="py-2 font-medium">Joined</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr className="border-b border-[#1F2433]/5 align-top last:border-0" key={s.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{s.name || "No name yet"}</div>
                      <div className="text-xs text-[#1F2433]/55">{s.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {s.missingBasics.length ? (
                        <span className="text-[#9A4A2E]">Missing {s.missingBasics.join(", ")}</span>
                      ) : (
                        <span className="text-[#2F6B4A]">Done{s.hasInterests ? " + interests" : ""}</span>
                      )}
                    </td>
                    <Num value={s.activities} />
                    <Num value={s.awards} />
                    <Num value={s.goals} />
                    <Num value={s.colleges} />
                    <Num value={s.conversations} />
                    <td className="py-2.5 pr-3 whitespace-nowrap">{timeAgo(s.lastActiveAt, now)}</td>
                    <td className="py-2.5 whitespace-nowrap text-[#1F2433]/60">{formatDate(s.joinedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!students.length ? <p className="py-6 text-sm text-[#1F2433]/60">No students yet.</p> : null}
          </div>
        </section>

        <section className="rounded-3xl border border-[#1F2433]/10 bg-[#F6F0E8] p-4 md:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-serif text-2xl">Recent problems</h2>
            <p className="text-xs text-[#1F2433]/60">
              {alertsEnabled()
                ? `Email alerts are on (at most one an hour, to ${(env.alertEmails.length ? env.alertEmails : env.adminEmails).join(", ")}).`
                : "Email alerts are off: add a RESEND_API_KEY setting on Vercel to turn them on."}
            </p>
          </div>
          {missingTable ? (
            <p className="mt-3 text-sm text-[#9A4A2E]">The errors table isn&apos;t set up yet (migration 025).</p>
          ) : errors.length ? (
            <ul className="mt-3 divide-y divide-[#1F2433]/5">
              {errors.map((e) => (
                <li className="py-2.5 text-sm" key={e.id}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#1F2433]/55">
                    <span>{timeAgo(e.created_at, now)}</span>
                    <span>{e.source === "browser" ? "In a student's browser" : "On the server"}</span>
                    {e.path ? <span className="font-mono">{e.path}</span> : null}
                    {e.alerted ? <span className="rounded-full bg-[#1F2433]/10 px-2 py-0.5">Emailed</span> : null}
                  </div>
                  <p className="mt-1 break-words">{e.message}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-[#1F2433]/60">No errors recorded. Nice.</p>
          )}
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value, total, tone }: { label: string; value: number; total?: number; tone?: "warn" }) {
  return (
    <div className="rounded-2xl border border-[#1F2433]/10 bg-[#F6F0E8] p-4">
      <p className="text-xs text-[#1F2433]/60">{label}</p>
      <p className={`mt-1 font-serif text-3xl ${tone === "warn" ? "text-[#9A4A2E]" : ""}`}>
        {value}
        {total !== undefined ? <span className="text-base text-[#1F2433]/45"> / {total}</span> : null}
      </p>
    </div>
  );
}

function Num({ value }: { value: number }) {
  return <td className={`py-2.5 pr-3 text-right tabular-nums ${value ? "" : "text-[#1F2433]/35"}`}>{value}</td>;
}

function requestTime() {
  return Date.now();
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
