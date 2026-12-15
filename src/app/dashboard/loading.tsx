/** Shown while the workspace loads, instead of a blank screen. */
export default function DashboardLoading() {
  return (
    <main
      aria-busy="true"
      aria-live="polite"
      className="flex min-h-[100dvh] flex-col gap-5 bg-[#ECE6E0] px-5 py-6 text-[#1F2433] md:px-10"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-[#1F2433] font-serif text-xl text-[#ECE6E0]">
          c
        </span>
        <span className="text-sm text-[#1F2433]/60">Loading your workspace…</span>
      </div>
      <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
        <div className="hidden h-[60vh] animate-pulse rounded-3xl bg-[#1F2433]/[0.06] md:block" />
        <div className="flex flex-col gap-4">
          <div className="h-24 animate-pulse rounded-3xl bg-[#1F2433]/[0.06]" />
          <div className="h-48 animate-pulse rounded-3xl bg-[#1F2433]/[0.05]" />
          <div className="h-32 animate-pulse rounded-3xl bg-[#1F2433]/[0.04]" />
        </div>
      </div>
    </main>
  );
}
