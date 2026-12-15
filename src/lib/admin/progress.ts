import type { createAdminClient } from "@/lib/supabase/admin";

type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;

export type StudentProgress = {
  id: string;
  name: string;
  email: string;
  joinedAt: string | null;
  lastActiveAt: string | null;
  /** Basics not filled in yet (grade, school, location). Empty means done. */
  missingBasics: string[];
  hasInterests: boolean;
  activities: number;
  awards: number;
  goals: number;
  colleges: number;
  conversations: number;
};

export type AppError = {
  id: string;
  created_at: string;
  source: "server" | "browser";
  message: string;
  path: string | null;
  alerted: boolean;
};

function countBy(rows: Array<{ user_id: string }> | null) {
  const counts = new Map<string, number>();
  for (const row of rows ?? []) counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
  return counts;
}

function latestBy(rows: Array<{ user_id: string; created_at: string }> | null) {
  const latest = new Map<string, string>();
  for (const row of rows ?? []) {
    const seen = latest.get(row.user_id);
    if (!seen || row.created_at > seen) latest.set(row.user_id, row.created_at);
  }
  return latest;
}

function newest(...dates: Array<string | null | undefined>) {
  return dates.filter((d): d is string => Boolean(d)).sort().at(-1) ?? null;
}

/** Every student's progress, read with the service key (admins only). */
export async function loadStudentProgress(admin: AdminClient): Promise<StudentProgress[]> {
  const [users, profiles, studentProfiles, activities, awards, goals, colleges, threads, messages] =
    await Promise.all([
      admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      admin.from("profiles").select("id, full_name, display_name"),
      admin.from("student_admissions_profiles").select("user_id, grade_level, school_name, location, interests, background"),
      admin.from("activities").select("user_id, created_at").limit(20000),
      admin.from("awards").select("user_id").limit(20000),
      admin.from("goals").select("user_id").limit(20000),
      admin.from("college_list").select("user_id").limit(20000),
      admin.from("agent_threads").select("user_id").limit(20000),
      admin.from("agent_messages").select("user_id, created_at").order("created_at", { ascending: false }).limit(20000),
    ]);

  const names = new Map(
    (profiles.data ?? []).map((p) => [p.id as string, ((p.display_name || p.full_name) as string | null) ?? ""]),
  );
  const student = new Map((studentProfiles.data ?? []).map((p) => [p.user_id as string, p]));
  const activityCounts = countBy(activities.data as Array<{ user_id: string }>);
  const lastActivity = latestBy(activities.data as Array<{ user_id: string; created_at: string }>);
  const awardCounts = countBy(awards.data as Array<{ user_id: string }>);
  const goalCounts = countBy(goals.data as Array<{ user_id: string }>);
  const collegeCounts = countBy(colleges.data as Array<{ user_id: string }>);
  const threadCounts = countBy(threads.data as Array<{ user_id: string }>);
  const lastMessage = latestBy(messages.data as Array<{ user_id: string; created_at: string }>);

  return (users.data?.users ?? [])
    .map((u) => {
      const p = student.get(u.id);
      const missingBasics = [
        p?.grade_level ? "" : "grade",
        p?.school_name ? "" : "school",
        p?.location ? "" : "location",
      ].filter(Boolean);
      const metaName = (u.user_metadata?.full_name as string | undefined) ?? "";
      return {
        id: u.id,
        name: names.get(u.id) || metaName || "",
        email: u.email ?? "",
        joinedAt: u.created_at ?? null,
        lastActiveAt: newest(u.last_sign_in_at, lastMessage.get(u.id), lastActivity.get(u.id)),
        missingBasics,
        hasInterests: Boolean(p?.interests || p?.background),
        activities: activityCounts.get(u.id) ?? 0,
        awards: awardCounts.get(u.id) ?? 0,
        goals: goalCounts.get(u.id) ?? 0,
        colleges: collegeCounts.get(u.id) ?? 0,
        conversations: threadCounts.get(u.id) ?? 0,
      };
    })
    .sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""));
}

export async function loadRecentErrors(admin: AdminClient, limit = 50) {
  const { data, error } = await admin
    .from("app_errors")
    .select("id, created_at, source, message, path, alerted")
    .order("created_at", { ascending: false })
    .limit(limit);
  // The table arrives with migration 025; before that the list is just empty.
  return { errors: (data ?? []) as AppError[], missingTable: Boolean(error) };
}

/** "3 days ago", "just now", for the progress table. */
export function timeAgo(iso: string | null, now = Date.now()) {
  if (!iso) return "Never";
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30);
  return `${months} month${months === 1 ? "" : "s"} ago`;
}
