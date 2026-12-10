"use client";

import {
  BookOpen,
  CalendarClock,
  Compass,
  Leaf,
  LogOut,
  Moon,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTopClose,
  PanelTopOpen,
  Plus,
  ListTodo,
  Settings,
  Sparkles,
  StickyNote,
  Sun,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { signOut } from "@/app/actions";
import {
  createActivity,
  updateProfilePreferences,
  updateStudentAdmissionsProfile,
} from "@/app/dashboard/actions";
import { AdminInstructionsSection } from "@/components/admin-instructions-section";
import { ContactAdminSection } from "@/components/contact-admin-section";
import { ResumeProfileSection } from "@/components/resume-profile-section";
import { ActionPlan } from "@/components/action-plan";
import { toast } from "@/components/toast";
import { AgentSurface } from "@/components/agent-surface";
import { GoalDeleteButton, nextHidden } from "@/components/goal-delete-button";
import { DashboardView } from "@/components/dashboard-view";
import { DiscoverView } from "@/components/discover-view";
import { GuidedSessionsView } from "@/components/guided-sessions-view";
import { NotesView } from "@/components/notes-view";
import { TimelineBoard } from "@/components/timeline-board";
import type {
  Activity,
  Award,
  CollegeListEntry,
  Goal,
  GuidedSession,
  Note,
  ProfilePreferences,
  StudentAdmissionsProfile,
  StudentMemory,
  StudentTask,
  WeeklyChallenge,
} from "@/lib/types";
import {
  CURRENT_PRIORITY_OPTIONS,
  USER_IDENTITY_OPTIONS,
  type CurrentPriority,
  type UserIdentity,
} from "@/lib/student-profile";
import { formatDate } from "@/lib/utils";

type Tab =
  | "agent"
  | "overview"
  | "activities"
  | "discover"
  | "goals"
  | "sessions"
  | "action-plan"
  | "notes"
  | "timeline";

type AlmanacWorkspaceProps = {
  userEmail: string | null;
  notes: Note[];
  goals: Goal[];
  guidedSessions: GuidedSession[];
  tasks: StudentTask[];
  activities: Activity[];
  awards: Award[];
  collegeList: CollegeListEntry[];
  profile: ProfilePreferences | null;
  studentMemories: StudentMemory[];
  studentProfile: StudentAdmissionsProfile | null;
  weeklyChallenges: WeeklyChallenge[];
  initialTab?: string;
};

const palettes = {
  paper: {
    paper: "#ECE6E0",
    paperDeep: "#DFD7CF",
    ink: "#1F2433",
    inkSoft: "rgba(31,36,51,0.64)",
    inkFaint: "rgba(31,36,51,0.16)",
    rule: "rgba(31,36,51,0.11)",
    olive: "#3F4A66",
    sage: "#7A86A8",
    clay: "#C97A5D",
    butter: "#E0B26B",
  },
  dark: {
    paper: "#1A1D28",
    paperDeep: "#10131C",
    ink: "#ECE6E0",
    inkSoft: "rgba(236,230,224,0.66)",
    inkFaint: "rgba(236,230,224,0.18)",
    rule: "rgba(236,230,224,0.12)",
    olive: "#9FB1D9",
    sage: "#A8B5D6",
    clay: "#E89978",
    butter: "#F0C988",
  },
} as const;

const nav = [
  { id: "agent", label: "Agent", icon: Sparkles },
  { id: "overview", label: "Dashboard", icon: BookOpen },
  { id: "sessions", label: "Guided Session", icon: NotebookPen },
  { id: "action-plan", label: "Action Plan", icon: ListTodo },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "timeline", label: "Timeline", icon: CalendarClock },
  { id: "discover", label: "Discover", icon: Compass },
] satisfies Array<{ id: Tab; label: string; icon: typeof BookOpen }>;

export function AlmanacWorkspace({
  userEmail,
  notes,
  goals,
  guidedSessions,
  tasks,
  activities,
  awards,
  collegeList,
  profile,
  studentMemories,
  studentProfile,
  weeklyChallenges,
  initialTab,
}: AlmanacWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tab, setTabState] = useState<Tab>(
    initialTab === "agent" ||
      initialTab === "overview" ||
      initialTab === "sessions" ||
      initialTab === "activities" ||
      initialTab === "goals" ||
      initialTab === "action-plan" ||
      initialTab === "notes" ||
      initialTab === "timeline" ||
      initialTab === "discover"
      ? initialTab
      : "agent",
  );
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [navLayout, setNavLayoutState] = useState<"left" | "top">(
    profile?.nav_layout === "top" ? "top" : "left",
  );
  const [navCollapsed, setNavCollapsedState] = useState(Boolean(profile?.nav_collapsed));
  const [topNavCollapsed, setTopNavCollapsedState] = useState(Boolean(profile?.top_nav_collapsed));
  const [customName, setCustomNameState] = useState(
    profile?.display_name?.trim() || profile?.full_name?.trim() || "",
  );
  const [appearance, setAppearanceState] = useState<"paper" | "dark">(
    profile?.appearance === "dark" ? "dark" : "paper",
  );
  const [fontFamily, setFontFamilyState] = useState<"serif" | "sans">(
    profile?.font_family === "sans" ? "sans" : "serif",
  );
  const [admissionsProfile, setAdmissionsProfileState] = useState(studentProfile);

  const activePalette = palettes[appearance];

  useEffect(() => {
    if (profile) return;
    const saved = localStorage.getItem("cultvr-nav-layout");
    const savedCollapsed = localStorage.getItem("cultvr-nav-collapsed");
    const savedTopCollapsed = localStorage.getItem("cultvr-top-nav-collapsed");
    const savedAppearance = localStorage.getItem("cultvr-appearance");
    const savedFont = localStorage.getItem("cultvr-font-family");
    if (saved === "left" || saved === "top") setNavLayoutState(saved); // eslint-disable-line react-hooks/set-state-in-effect
    if (savedCollapsed === "true") setNavCollapsedState(true);
    if (savedTopCollapsed === "true") setTopNavCollapsedState(true);
    if (savedAppearance === "paper" || savedAppearance === "dark") setAppearanceState(savedAppearance);
    if (savedFont === "serif" || savedFont === "sans") setFontFamilyState(savedFont);
  }, [profile]);

  // Await the server action so it actually completes before any subsequent
  // navigation (e.g. clicking Sign out) can cancel the in-flight request.
  // Errors are surfaced to the console for diagnosis rather than swallowed.
  async function persistProfilePreferences(
    input: Parameters<typeof updateProfilePreferences>[0],
  ) {
    try {
      const result = await updateProfilePreferences(input);
      if (result && "ok" in result && !result.ok) {
        console.error("Profile preference save failed:", result.error);
      }
    } catch (err) {
      console.error("Profile preference save threw:", err);
    }
  }

  const setNavLayout = async (v: "left" | "top") => {
    setNavLayoutState(v);
    localStorage.setItem("cultvr-nav-layout", v);
    await persistProfilePreferences({ navLayout: v });
    setPrefsOpen(false);
  };

  const setNavCollapsed = async (value: boolean) => {
    setNavCollapsedState(value);
    localStorage.setItem("cultvr-nav-collapsed", String(value));
    await persistProfilePreferences({ navCollapsed: value });
    setPrefsOpen(false);
  };

  const setTopNavCollapsed = async (value: boolean) => {
    setTopNavCollapsedState(value);
    localStorage.setItem("cultvr-top-nav-collapsed", String(value));
    await persistProfilePreferences({ topNavCollapsed: value });
    setPrefsOpen(false);
  };

  const setCustomName = async (value: string) => {
    setCustomNameState(value);
    await persistProfilePreferences({ displayName: value });
  };

  const setAppearance = async (value: "paper" | "dark") => {
    setAppearanceState(value);
    localStorage.setItem("cultvr-appearance", value);
    await persistProfilePreferences({ appearance: value });
  };

  const setFontFamily = async (value: "serif" | "sans") => {
    setFontFamilyState(value);
    localStorage.setItem("cultvr-font-family", value);
    await persistProfilePreferences({ fontFamily: value });
  };

  const setStudentProfile = async (
    value: Parameters<typeof updateStudentAdmissionsProfile>[0],
  ) => {
    const now = new Date().toISOString();
    setAdmissionsProfileState((current) => ({
      user_id: current?.user_id ?? "",
      date_of_birth: value.dateOfBirth?.trim() || null,
      user_identity: value.userIdentity || null,
      location: value.location?.trim() || null,
      grade_level: value.gradeLevel?.trim() || null,
      current_priority: value.currentPriority || null,
      coaching_style: value.coachingStyle ?? "encouraging",
      personality_notes: value.personalityNotes?.trim() || null,
      graduation_year: value.graduationYear?.trim() || null,
      school_name: value.schoolName?.trim() || null,
      interests: value.interests?.trim() || null,
      background: value.background?.trim() || null,
      created_at: current?.created_at ?? now,
      updated_at: now,
    }));

    const result = await updateStudentAdmissionsProfile(value);
    if (result && "ok" in result && !result.ok) {
      console.error("Student profile save failed:", result.error);
    }
  };

  const setTab = (next: Tab) => {
    setTabState(next);

    const params = new URLSearchParams(searchParams.toString());
    // The Agent is the default landing surface, so it owns the bare URL.
    if (next === "agent") {
      params.delete("tab");
    } else {
      params.set("tab", next);
    }

    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  };

  // Cross-tab navigation requests (e.g. "Deepen this activity" from the
  // Activities list) dispatch a window event rather than threading a callback
  // through every layer. Honor it here with the router-aware setTab.
  useEffect(() => {
    function handleNavigate(event: Event) {
      const next = (event as CustomEvent<{ tab?: string }>).detail?.tab;
      if (
        next === "agent" ||
        next === "overview" ||
        next === "sessions" ||
        next === "activities" ||
        next === "goals" ||
        next === "action-plan" ||
        next === "notes" ||
        next === "timeline" ||
        next === "discover"
      ) {
        setTab(next);
      }
    }
    window.addEventListener("cultvr:navigate-tab", handleNavigate);
    return () => window.removeEventListener("cultvr:navigate-tab", handleNavigate);
  });

  const firstName = customName || getDisplayName(userEmail);

  return (
    <main
      className="min-h-[100dvh] overflow-x-hidden text-[color:var(--almanac-ink)] lg:h-[100dvh] lg:overflow-hidden"
      data-cultvr-font={fontFamily}
      data-cultvr-appearance={appearance}
      id="cultvr-workspace"
      style={
        {
          "--almanac-paper": activePalette.paper,
          "--almanac-paper-deep": activePalette.paperDeep,
          "--almanac-ink": activePalette.ink,
          "--almanac-ink-soft": activePalette.inkSoft,
          "--almanac-rule": activePalette.rule,
          "--almanac-olive": activePalette.olive,
          "--almanac-sage": activePalette.sage,
          "--almanac-clay": activePalette.clay,
          "--almanac-butter": activePalette.butter,
          backgroundColor: activePalette.paper,
          backgroundImage: `radial-gradient(${activePalette.inkFaint} 0.6px, transparent 0.6px), radial-gradient(${activePalette.inkFaint} 0.5px, transparent 0.5px)`,
          backgroundPosition: "0 0, 7px 11px",
          backgroundSize: "14px 14px, 22px 22px",
        } as React.CSSProperties
      }
    >
      <div
        className={["flex min-h-[100dvh] lg:h-full", navLayout === "top" ? "flex-col" : ""].join(" ")}
      >
        {navLayout === "left" ? (
          <aside
            className={[
              "hidden max-h-[100dvh] shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-[color:var(--almanac-rule)] bg-black/[0.018] py-7 transition-[width,padding] duration-200 lg:flex",
              navCollapsed ? "w-20 px-3" : "w-64 px-6",
            ].join(" ")}
          >
            <div
              className={[
                "flex items-center",
                navCollapsed ? "flex-col justify-center gap-3" : "justify-between gap-3",
              ].join(" ")}
            >
              <Brand compact={navCollapsed} />
              <button
                aria-label={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="hidden size-9 shrink-0 items-center justify-center rounded-full border border-[color:var(--almanac-rule)] text-[color:var(--almanac-ink-soft)] transition hover:bg-black/[0.035] hover:text-[color:var(--almanac-ink)] lg:flex"
                onClick={() => setNavCollapsed(!navCollapsed)}
                title={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                type="button"
              >
                {navCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              </button>
            </div>
            <nav className="mt-10 grid gap-1">
              {nav.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    className={[
                      "flex items-center rounded-lg py-2.5 text-sm font-medium transition",
                      navCollapsed ? "justify-center px-2" : "gap-3 px-3 text-left",
                      active
                        ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                        : "text-[color:var(--almanac-ink)] hover:bg-black/[0.035]",
                    ].join(" ")}
                    key={item.id}
                    onClick={() => setTab(item.id)}
                    title={item.label}
                    type="button"
                  >
                    <item.icon
                      className={[
                        "shrink-0",
                        active ? "text-[color:var(--almanac-paper)]" : "text-[color:var(--almanac-ink-soft)]",
                      ].join(" ")}
                      size={16}
                    />
                    {navCollapsed ? null : item.label}
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto grid gap-2">
              <div className="relative">
                <button
                  className={[
                    "flex w-full items-center rounded-lg border border-[color:var(--almanac-rule)] py-2.5 text-sm font-medium text-[color:var(--almanac-ink)] hover:bg-black/[0.035]",
                    navCollapsed ? "justify-center px-2" : "gap-3 px-4 text-left",
                  ].join(" ")}
                  onClick={() => setPrefsOpen((v) => !v)}
                  title="Settings"
                  type="button"
                >
                  <Settings size={16} className="text-[color:var(--almanac-ink-soft)]" />
                  {navCollapsed ? null : "Settings"}
                </button>
                <PrefsPopup
                  appearance={appearance}
                  customName={customName}
                  direction="up"
                  fontFamily={fontFamily}
                  navLayout={navLayout}
                  open={prefsOpen}
                  setAppearance={setAppearance}
                  setCustomName={setCustomName}
                  setFontFamily={setFontFamily}
                  setNavLayout={setNavLayout}
                  setStudentProfile={setStudentProfile}
                  studentProfile={admissionsProfile}
                />
              </div>
              <form action={signOut}>
                <button
                  className={[
                    "flex w-full items-center rounded-lg border border-[color:var(--almanac-rule)] py-2.5 text-sm font-medium text-[color:var(--almanac-ink)]",
                    navCollapsed ? "justify-center px-2" : "gap-3 px-4 text-left",
                  ].join(" ")}
                  title="Sign out"
                >
                  <LogOut size={16} />
                  {navCollapsed ? null : "Sign out"}
                </button>
              </form>
            </div>
          </aside>
        ) : (
          <TopBar
            appearance={appearance}
            customName={customName}
            fontFamily={fontFamily}
            navLayout={navLayout}
            prefsOpen={prefsOpen}
            setAppearance={setAppearance}
            setCustomName={setCustomName}
            setFontFamily={setFontFamily}
            setNavLayout={setNavLayout}
            setStudentProfile={setStudentProfile}
            studentProfile={admissionsProfile}
            setPrefsOpen={setPrefsOpen}
            setTopNavCollapsed={setTopNavCollapsed}
            setTab={setTab}
            tab={tab}
            topNavCollapsed={topNavCollapsed}
          />
        )}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <MobileBar
            appearance={appearance}
            customName={customName}
            fontFamily={fontFamily}
            navLayout={navLayout}
            prefsOpen={prefsOpen}
            setAppearance={setAppearance}
            setCustomName={setCustomName}
            setFontFamily={setFontFamily}
            setNavLayout={setNavLayout}
            setStudentProfile={setStudentProfile}
            studentProfile={admissionsProfile}
            setPrefsOpen={setPrefsOpen}
            setTab={setTab}
            tab={tab}
          />
          {tab === "overview" ? (
            <DashboardView
              awards={awards}
              collegeList={collegeList}
              firstName={firstName}
              goals={goals}
              guidedSessions={guidedSessions}
              notes={notes}
              onNavigateTab={(next) => setTab(next)}
              studentMemories={studentMemories}
              studentProfile={admissionsProfile}
              tasks={tasks}
              activities={activities}
              weeklyChallenges={weeklyChallenges}
            />
          ) : null}
          {/* Always mounted: full page on the Agent tab, floating dock elsewhere. */}
          <AgentSurface mode={tab === "agent" ? "page" : "dock"} />
          {tab === "activities" ? <ActivitiesView activities={activities} /> : null}
          {tab === "discover" ? <DiscoverView /> : null}
          {tab === "goals" ? <GoalsView goals={goals} /> : null}
          {tab === "sessions" ? (
            <GuidedSessionsView activities={activities} awards={awards} goals={goals} notes={notes} />
          ) : null}
          {tab === "action-plan" ? (
            <ActionPlan
              goals={goals}
              ownerName={firstName}
              tasks={tasks}
              weeklyChallenges={weeklyChallenges}
            />
          ) : null}
          {tab === "notes" ? <NotesView activities={activities} awards={awards} notes={notes} /> : null}
          {tab === "timeline" ? (
            <TimelineView
              activities={activities}
              awards={awards}
              goals={goals}
              ownerName={firstName}
              weeklyChallenges={weeklyChallenges}
            />
          ) : null}
        </section>
      </div>

      {prefsOpen ? (
        <div className="fixed inset-0 z-40" onClick={() => setPrefsOpen(false)} />
      ) : null}
    </main>
  );
}

function PrefsPopup({
  open,
  direction,
  navLayout,
  setNavLayout,
  studentProfile,
  setStudentProfile,
  customName,
  setCustomName,
  appearance,
  setAppearance,
  fontFamily,
  setFontFamily,
}: {
  open: boolean;
  direction: "up" | "down";
  navLayout: "left" | "top";
  setNavLayout: (v: "left" | "top") => void | Promise<void>;
  studentProfile: StudentAdmissionsProfile | null;
  setStudentProfile: (
    value: Parameters<typeof updateStudentAdmissionsProfile>[0],
  ) => void | Promise<void>;
  customName: string;
  setCustomName: (v: string) => void | Promise<void>;
  appearance: "paper" | "dark";
  setAppearance: (v: "paper" | "dark") => void | Promise<void>;
  fontFamily: "serif" | "sans";
  setFontFamily: (v: "serif" | "sans") => void | Promise<void>;
}) {
  const [nameInput, setNameInput] = useState(customName);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [studentSaveState, setStudentSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [dateOfBirth, setDateOfBirth] = useState(studentProfile?.date_of_birth ?? "");
  const [userIdentity, setUserIdentity] = useState<UserIdentity | "">(
    studentProfile?.user_identity ?? "",
  );
  const [location, setLocation] = useState(studentProfile?.location ?? "");
  const [gradeLevel, setGradeLevel] = useState(studentProfile?.grade_level ?? "");
  const [currentPriority, setCurrentPriority] = useState<CurrentPriority | "">(
    studentProfile?.current_priority ?? "",
  );
  const [coachingStyle, setCoachingStyle] = useState<
    "direct" | "encouraging" | "structured" | "exploratory"
  >(studentProfile?.coaching_style ?? "encouraging");
  const [personalityNotes, setPersonalityNotes] = useState(
    studentProfile?.personality_notes ?? "",
  );
  const [graduationYear, setGraduationYear] = useState(studentProfile?.graduation_year ?? "");
  const [schoolName, setSchoolName] = useState(studentProfile?.school_name ?? "");
  const [interests, setInterests] = useState(studentProfile?.interests ?? "");
  const [background, setBackground] = useState(studentProfile?.background ?? "");

  // Keep the input in sync if customName updates from outside (e.g. profile reload).
  // React-canonical "derive state from prop" pattern — compare against a tracked
  // copy of the prop and only push the new value when it actually changes.
  const [lastSeenCustomName, setLastSeenCustomName] = useState(customName);
  if (lastSeenCustomName !== customName) {
    setLastSeenCustomName(customName);
    setNameInput(customName);
  }

  const [lastSeenStudentProfile, setLastSeenStudentProfile] = useState(studentProfile);
  if (lastSeenStudentProfile !== studentProfile) {
    setLastSeenStudentProfile(studentProfile);
    setDateOfBirth(studentProfile?.date_of_birth ?? "");
    setUserIdentity(studentProfile?.user_identity ?? "");
    setLocation(studentProfile?.location ?? "");
    setGradeLevel(studentProfile?.grade_level ?? "");
    setCurrentPriority(studentProfile?.current_priority ?? "");
    setCoachingStyle(studentProfile?.coaching_style ?? "encouraging");
    setPersonalityNotes(studentProfile?.personality_notes ?? "");
    setGraduationYear(studentProfile?.graduation_year ?? "");
    setSchoolName(studentProfile?.school_name ?? "");
    setInterests(studentProfile?.interests ?? "");
    setBackground(studentProfile?.background ?? "");
  }

  async function handleSaveName() {
    if (saveState === "saving") return;
    setSaveState("saving");
    try {
      await setCustomName(nameInput);
      setSaveState("saved");
      setTimeout(() => setSaveState("idle"), 1400);
    } catch {
      setSaveState("idle");
    }
  }

  async function handleSaveStudentProfile() {
    if (studentSaveState === "saving") return;
    setStudentSaveState("saving");
    try {
      await setStudentProfile({
        dateOfBirth,
        userIdentity,
        location,
        gradeLevel,
        currentPriority,
        coachingStyle,
        personalityNotes,
        graduationYear,
        schoolName,
        interests,
        background,
      });
      setStudentSaveState("saved");
      setTimeout(() => setStudentSaveState("idle"), 1400);
    } catch {
      setStudentSaveState("idle");
    }
  }
  const popupRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const el = popupRef.current;
    if (!el) return;
    const parent = el.parentElement;
    if (!parent) return;

    const measure = () => {
      const rect = parent.getBoundingClientRect();
      const popupWidth = el.offsetWidth;
      const popupHeight = el.offsetHeight;
      const margin = 8;
      let top: number;
      let left: number;
      if (direction === "up") {
        top = rect.top - popupHeight - margin;
        left = rect.left;
      } else {
        top = rect.bottom + 4;
        left = rect.right - popupWidth;
      }
      // Keep within viewport
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      left = Math.max(8, Math.min(left, vw - popupWidth - 8));
      top = Math.max(8, Math.min(top, vh - popupHeight - 8));
      setCoords({ top, left });
    };

    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, direction]);

  const slideClass = open
    ? "translate-y-0 opacity-100 pointer-events-auto"
    : direction === "up"
      ? "translate-y-1 opacity-0 pointer-events-none"
      : "-translate-y-1 opacity-0 pointer-events-none";

  return (
    <div
      className={[
        "fixed z-50 max-h-[min(42rem,calc(100vh-1rem))] w-[20rem] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-5 text-[0.875rem] shadow-xl transition-all duration-150",
        slideClass,
      ].join(" ")}
      onClick={(e) => e.stopPropagation()}
      ref={popupRef}
      style={
        coords
          ? { top: coords.top, left: coords.left }
          : { top: -9999, left: -9999, visibility: open ? "hidden" : undefined }
      }
    >
      <p className="mb-4 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
        Preferences
      </p>

      {/* Display name */}
      <div className="pb-4">
        <p className="mb-1.5 text-[0.74rem] font-medium text-[color:var(--almanac-ink-soft)]">
          Display name
        </p>
        <div className="flex gap-2">
          <input
            className="h-9 flex-1 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 text-[0.88rem] font-medium text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Your name"
            type="text"
            value={nameInput}
          />
          <button
            className="h-9 min-w-[3.5rem] rounded-lg bg-[color:var(--almanac-ink)] px-3 text-[0.75rem] font-medium text-[color:var(--almanac-paper)] transition disabled:opacity-70"
            disabled={saveState === "saving"}
            onClick={handleSaveName}
            type="button"
          >
            {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save"}
          </button>
        </div>
      </div>

      {/* Appearance */}
      <div className="flex items-center justify-between border-t border-[color:var(--almanac-rule)] py-3.5">
        <span className="text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
          Appearance
        </span>
        <div className="flex gap-1 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-0.5">
          <button
            aria-label="Paper"
            className={[
              "flex size-8 items-center justify-center rounded-md transition",
              appearance === "paper"
                ? "bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)] shadow-sm"
                : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
            ].join(" ")}
            onClick={() => setAppearance("paper")}
            title="Paper"
            type="button"
          >
            <Sun size={16} strokeWidth={1.7} />
          </button>
          <button
            aria-label="Dark"
            className={[
              "flex size-8 items-center justify-center rounded-md transition",
              appearance === "dark"
                ? "bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)] shadow-sm"
                : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
            ].join(" ")}
            onClick={() => setAppearance("dark")}
            title="Dark"
            type="button"
          >
            <Moon size={16} strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Font */}
      <div className="flex items-center justify-between border-t border-[color:var(--almanac-rule)] py-3.5">
        <span className="text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
          Font
        </span>
        <div className="flex gap-1 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-0.5">
          {(["serif", "sans"] as const).map((value) => (
            <button
              className={[
                "rounded-md px-3 py-1.5 text-[0.78rem] font-medium transition",
                fontFamily === value
                  ? "bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)] shadow-sm"
                  : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
                value === "serif" ? "font-serif" : "",
              ].join(" ")}
              key={value}
              onClick={() => setFontFamily(value)}
              type="button"
            >
              {value === "serif" ? "Serif" : "Sans"}
            </button>
          ))}
        </div>
      </div>

      {/* Student profile */}
      <details className="border-t border-[color:var(--almanac-rule)] py-3.5">
        <summary className="cursor-pointer list-none text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
          Student profile
        </summary>
        <div className="mt-3 grid gap-2.5">
          <SettingsInput
            label="Date of birth"
            onChange={setDateOfBirth}
            placeholder=""
            type="date"
            value={dateOfBirth}
          />
          <SettingsSelect
            label="User identity"
            onChange={(v) => setUserIdentity(v as UserIdentity | "")}
            options={USER_IDENTITY_OPTIONS}
            placeholder="Select identity"
            value={userIdentity}
          />
          <SettingsInput
            label="Location"
            maxLength={120}
            onChange={setLocation}
            placeholder="City, State / Country"
            value={location}
          />
          <SettingsInput
            label="Grade/year"
            maxLength={60}
            onChange={setGradeLevel}
            placeholder="11th grade"
            value={gradeLevel}
          />
          <SettingsInput
            label="Graduation year"
            maxLength={20}
            onChange={setGraduationYear}
            placeholder="2028"
            value={graduationYear}
          />
          <SettingsInput
            label="School"
            maxLength={160}
            onChange={setSchoolName}
            placeholder="Lincoln High School (public, IB program)"
            value={schoolName}
          />
          <SettingsSelect
            label="Current priority"
            onChange={(v) => setCurrentPriority(v as CurrentPriority | "")}
            options={CURRENT_PRIORITY_OPTIONS}
            placeholder="Select priority"
            value={currentPriority}
          />
          <SettingsTextArea
            label="Interests, talents & favorite classes"
            maxLength={1000}
            onChange={setInterests}
            placeholder="Robotics, drawing, biology, debate"
            value={interests}
          />
          <SettingsTextArea
            label="Background (optional)"
            maxLength={2000}
            onChange={setBackground}
            placeholder="Anything about your background or situation you'd like your coach to keep in mind, e.g. first in my family to go to college."
            value={background}
          />
          <div>
            <p className="mb-1.5 text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)]">
              Coaching style
            </p>
            <div className="grid grid-cols-2 gap-1">
              {(["encouraging", "direct", "structured", "exploratory"] as const).map((style) => (
                <button
                  className={[
                    "rounded-md border border-[color:var(--almanac-rule)] px-2 py-1.5 text-[0.72rem] capitalize transition",
                    coachingStyle === style
                      ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                      : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
                  ].join(" ")}
                  key={style}
                  onClick={() => setCoachingStyle(style)}
                  type="button"
                >
                  {style}
                </button>
              ))}
            </div>
          </div>
          <SettingsTextArea
            label="How should Cultvr adapt?"
            maxLength={1200}
            onChange={setPersonalityNotes}
            placeholder="I like specific examples and shorter questions."
            value={personalityNotes}
          />
          <button
            className="h-9 rounded-lg bg-[color:var(--almanac-ink)] px-3 text-[0.75rem] font-medium text-[color:var(--almanac-paper)] transition disabled:opacity-70"
            disabled={studentSaveState === "saving"}
            onClick={handleSaveStudentProfile}
            type="button"
          >
            {studentSaveState === "saving"
              ? "Saving..."
              : studentSaveState === "saved"
                ? "Saved"
                : "Save student profile"}
          </button>
        </div>
      </details>

      {/* Resume header — personal details for exported resumes */}
      <ResumeProfileSection />

      {/* Contact the admin with questions / feedback / bug reports */}
      <ContactAdminSection />

      {/* AI instructions — renders only for the administrator account */}
      <AdminInstructionsSection />

      {/* Layout */}
      <div className="flex items-center justify-between border-t border-[color:var(--almanac-rule)] py-3.5">
        <span className="text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
          Layout
        </span>
        <div className="flex gap-1 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-0.5">
          {(["left", "top"] as const).map((layout) => (
            <button
              className={[
                "rounded-md px-3 py-1.5 text-[0.78rem] font-medium transition",
                navLayout === layout
                  ? "bg-[color:var(--almanac-paper)] text-[color:var(--almanac-ink)] shadow-sm"
                  : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
              ].join(" ")}
              key={layout}
              onClick={() => setNavLayout(layout)}
              type="button"
            >
              {layout === "left" ? "Left" : "Top"}
            </button>
          ))}
        </div>
      </div>

      {/* Download your data, and links to the privacy policy and terms. */}
      <YourDataSection />

      {/* Danger zone — bulk-reset destructive actions, intentionally last. */}
      <DangerZone />
    </div>
  );
}

function YourDataSection() {
  return (
    <details className="border-t border-[color:var(--almanac-rule)] py-3.5">
      <summary className="cursor-pointer list-none text-[0.88rem] font-medium text-[color:var(--almanac-ink)]">
        Your data
      </summary>
      <p className="mt-2 text-[0.7rem] leading-4 text-[color:var(--almanac-ink-soft)]">
        Download a copy of everything Cultivr stores for you (profile, activities, awards, goals,
        notes, sessions and more) as a file.
      </p>
      <a
        className="mt-2 inline-flex h-8 items-center rounded-md border border-[color:var(--almanac-rule)] px-3 text-[0.72rem] font-medium text-[color:var(--almanac-ink)] transition hover:bg-black/[0.04]"
        download
        href="/api/account/export"
      >
        Download my data
      </a>
      <p className="mt-3 text-[0.68rem] text-[color:var(--almanac-ink-soft)]">
        <a className="underline underline-offset-2" href="/privacy" rel="noreferrer" target="_blank">
          Privacy Policy
        </a>
        {" · "}
        <a className="underline underline-offset-2" href="/terms" rel="noreferrer" target="_blank">
          Terms of Use
        </a>
      </p>
    </details>
  );
}

function DeleteAccountAction() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    try {
      const { deleteMyAccount } = await import("@/app/dashboard/actions");
      const res = await deleteMyAccount(typed);
      if (!res.ok) {
        toast.error(res.error);
        setRunning(false);
        return;
      }
      window.location.href = `/login?message=${encodeURIComponent("Your account and all of its data were deleted.")}`;
    } catch {
      toast.error("Something went wrong. Please try again.");
      setRunning(false);
    }
  }

  return (
    <div className="rounded-lg border border-[#b0432e]/40 bg-[#b0432e]/[0.06] p-3">
      <p className="text-[0.78rem] font-medium text-[color:var(--almanac-ink)]">Delete my account</p>
      <p className="mt-1 text-[0.68rem] leading-4 text-[color:var(--almanac-ink-soft)]">
        Permanently deletes your account and everything in it: profile, activities, awards, goals,
        notes, sessions, uploads and agent history. Download your data first if you want a copy.
      </p>
      {open ? (
        <div className="mt-2 grid gap-2">
          <input
            aria-label="Type DELETE to confirm"
            className="h-8 rounded-md border border-[#b0432e]/40 bg-[color:var(--almanac-paper)] px-2 text-[0.75rem] outline-none focus:border-[#b0432e]"
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Type DELETE to confirm"
            value={typed}
          />
          <div className="flex gap-2">
            <button
              className="h-8 rounded-md bg-[#b0432e] px-3 text-[0.72rem] font-medium text-white transition hover:bg-[#9a3826] disabled:opacity-50"
              disabled={running || typed.trim().toUpperCase() !== "DELETE"}
              onClick={run}
              type="button"
            >
              {running ? "Deleting…" : "Delete my account forever"}
            </button>
            <button
              className="h-8 rounded-md border border-[color:var(--almanac-rule)] px-3 text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)] transition hover:text-[color:var(--almanac-ink)]"
              disabled={running}
              onClick={() => {
                setOpen(false);
                setTyped("");
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          className="mt-2 h-8 rounded-md border border-[#b0432e]/40 px-3 text-[0.72rem] font-medium text-[#b0432e] transition hover:bg-[#b0432e]/10"
          onClick={() => setOpen(true)}
          type="button"
        >
          Delete my account
        </button>
      )}
    </div>
  );
}

function DangerZone() {
  return (
    <details className="border-t border-[color:var(--almanac-rule)] py-3.5">
      <summary className="cursor-pointer list-none text-[0.88rem] font-medium text-[#b0432e]">
        Danger zone
      </summary>
      <p className="mt-2 text-[0.7rem] leading-4 text-[color:var(--almanac-ink-soft)]">
        These actions permanently delete your data and cannot be undone.
      </p>
      <div className="mt-3 grid gap-2">
        <DangerAction
          confirmLabel="Delete all guided sessions"
          description="Removes every saved guided session and the notes generated from them. Activity/award links survive but the sessions and their summaries are gone."
          label="Delete all guided sessions"
          onConfirm={async () => {
            const { deleteAllGuidedSessions } = await import("@/app/dashboard/actions");
            const res = await deleteAllGuidedSessions();
            return res.ok ? `Deleted ${res.count} session${res.count === 1 ? "" : "s"}.` : res.error;
          }}
        />
        <DangerAction
          confirmLabel="Delete all activities"
          description="Removes every activity. Linked notes and goals stay but lose the activity reference."
          label="Delete all activities"
          onConfirm={async () => {
            const { deleteAllActivities } = await import("@/app/dashboard/actions");
            const res = await deleteAllActivities();
            return res.ok ? `Deleted ${res.count} activit${res.count === 1 ? "y" : "ies"}.` : res.error;
          }}
        />
        <DangerAction
          confirmLabel="Delete all awards"
          description="Removes every award. Linked notes and goals stay but lose the award reference."
          label="Delete all awards"
          onConfirm={async () => {
            const { deleteAllAwards } = await import("@/app/dashboard/actions");
            const res = await deleteAllAwards();
            return res.ok ? `Deleted ${res.count} award${res.count === 1 ? "" : "s"}.` : res.error;
          }}
        />
        <DeleteAccountAction />
      </div>
    </details>
  );
}

function DangerAction({
  confirmLabel,
  description,
  label,
  onConfirm,
}: {
  confirmLabel: string;
  description: string;
  label: string;
  onConfirm: () => Promise<string>;
}) {
  const [stage, setStage] = useState<"idle" | "confirming" | "running" | "done">("idle");

  async function run() {
    setStage("running");
    try {
      const result = await onConfirm();
      toast.success(result);
      setStage("done");
      setTimeout(() => setStage("idle"), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
      setStage("idle");
    }
  }

  return (
    <div className="rounded-lg border border-[#b0432e]/25 bg-[#b0432e]/[0.04] p-3">
      <p className="text-[0.78rem] font-medium text-[color:var(--almanac-ink)]">{label}</p>
      <p className="mt-1 text-[0.68rem] leading-4 text-[color:var(--almanac-ink-soft)]">
        {description}
      </p>
      {stage === "confirming" ? (
        <div className="mt-2 flex gap-2">
          <button
            className="h-8 rounded-md bg-[#b0432e] px-3 text-[0.72rem] font-medium text-white transition hover:bg-[#9a3826]"
            onClick={run}
            type="button"
          >
            Yes, delete forever
          </button>
          <button
            className="h-8 rounded-md border border-[color:var(--almanac-rule)] px-3 text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)] transition hover:text-[color:var(--almanac-ink)]"
            onClick={() => setStage("idle")}
            type="button"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          className="mt-2 h-8 rounded-md border border-[#b0432e]/40 px-3 text-[0.72rem] font-medium text-[#b0432e] transition hover:bg-[#b0432e]/10 disabled:opacity-60"
          disabled={stage === "running"}
          onClick={() => setStage("confirming")}
          type="button"
        >
          {stage === "running" ? "Deleting…" : stage === "done" ? "Done" : confirmLabel}
        </button>
      )}
    </div>
  );
}

function SettingsInput({
  label,
  onChange,
  placeholder,
  type = "text",
  value,
  maxLength,
}: {
  label: string;
  onChange: (value: string) => void;
  placeholder: string;
  type?: "text" | "date";
  value: string;
  maxLength?: number;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)]">
        {label}
      </span>
      <input
        className="h-9 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 text-[0.82rem] text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type={type}
        value={value}
      />
    </label>
  );
}

function SettingsSelect({
  label,
  onChange,
  options,
  placeholder,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  placeholder: string;
  value: string;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)]">
        {label}
      </span>
      <select
        className="h-9 rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 text-[0.82rem] text-[color:var(--almanac-ink)] outline-none focus:border-[color:var(--almanac-olive)]"
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SettingsTextArea({
  label,
  onChange,
  placeholder,
  value,
  maxLength,
}: {
  label: string;
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
  maxLength?: number;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="flex items-baseline justify-between gap-2 text-[0.72rem] font-medium text-[color:var(--almanac-ink-soft)]">
        {label}
        {maxLength ? (
          <span className="text-[0.62rem] font-normal tabular-nums opacity-70">
            {value.length.toLocaleString()}/{maxLength.toLocaleString()}
          </span>
        ) : null}
      </span>
      <textarea
        maxLength={maxLength}
        className="min-h-20 resize-y rounded-lg border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] px-3 py-2 text-[0.82rem] leading-5 text-[color:var(--almanac-ink)] outline-none placeholder:text-[color:var(--almanac-ink-soft)] focus:border-[color:var(--almanac-olive)]"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
    </label>
  );
}


function TopBar({
  tab,
  setTab,
  prefsOpen,
  setPrefsOpen,
  navLayout,
  setNavLayout,
  setStudentProfile,
  customName,
  setCustomName,
  studentProfile,
  setTopNavCollapsed,
  topNavCollapsed,
  appearance,
  setAppearance,
  fontFamily,
  setFontFamily,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  navLayout: "left" | "top";
  prefsOpen: boolean;
  setPrefsOpen: (fn: (v: boolean) => boolean) => void;
  setNavLayout: (v: "left" | "top") => void | Promise<void>;
  setStudentProfile: (
    value: Parameters<typeof updateStudentAdmissionsProfile>[0],
  ) => void | Promise<void>;
  customName: string;
  setCustomName: (v: string) => void | Promise<void>;
  studentProfile: StudentAdmissionsProfile | null;
  setTopNavCollapsed: (v: boolean) => void | Promise<void>;
  topNavCollapsed: boolean;
  appearance: "paper" | "dark";
  setAppearance: (v: "paper" | "dark") => void | Promise<void>;
  fontFamily: "serif" | "sans";
  setFontFamily: (v: "serif" | "sans") => void | Promise<void>;
}) {
  return (
    <header
      className={[
        "hidden shrink-0 items-center justify-between border-b border-[color:var(--almanac-rule)] px-8 lg:flex",
        topNavCollapsed ? "gap-3 py-3" : "gap-6 py-4",
      ].join(" ")}
    >
      <Brand compact={topNavCollapsed} />

      <div className="flex min-w-0 items-center gap-4 xl:gap-6">
        <nav
          className={[
            "flex min-w-0 items-center",
            topNavCollapsed ? "gap-2" : "gap-6 text-sm",
          ].join(" ")}
        >
          {nav.map((item) => {
            const active = tab === item.id;
            return (
              <button
                className={[
                  "flex items-center font-medium transition",
                  topNavCollapsed ? "gap-2 rounded-full px-3 py-2 text-[0.84rem]" : "text-sm",
                  active
                    ? "text-[color:var(--almanac-ink)]"
                    : "text-[color:var(--almanac-ink-soft)] hover:text-[color:var(--almanac-ink)]",
                ].join(" ")}
                key={item.id}
                onClick={() => setTab(item.id)}
                aria-label={item.label}
                title={item.label}
                type="button"
              >
                {topNavCollapsed ? <item.icon size={16} /> : null}
                {topNavCollapsed ? null : item.label}
              </button>
            );
          })}
        </nav>
        <div className="flex items-center gap-1 border-l border-[color:var(--almanac-rule)] pl-4">
          <NavIconBtn
            ariaLabel={topNavCollapsed ? "Expand top navigation" : "Collapse top navigation"}
            label={topNavCollapsed ? "Expand top navigation" : "Collapse top navigation"}
            onClick={() => setTopNavCollapsed(!topNavCollapsed)}
          >
            {topNavCollapsed ? <PanelTopOpen size={16} /> : <PanelTopClose size={16} />}
          </NavIconBtn>
          <div className="relative">
            <NavIconBtn
              label="Settings"
              onClick={() => setPrefsOpen((v) => !v)}
            >
              <Settings size={16} />
            </NavIconBtn>
            <PrefsPopup
              appearance={appearance}
              customName={customName}
              direction="down"
              fontFamily={fontFamily}
              navLayout={navLayout}
              open={prefsOpen}
              setAppearance={setAppearance}
              setCustomName={setCustomName}
              setFontFamily={setFontFamily}
              setNavLayout={setNavLayout}
              setStudentProfile={setStudentProfile}
              studentProfile={studentProfile}
            />
          </div>

          <form action={signOut}>
            <NavIconBtn label="Sign out" type="submit">
              <LogOut size={16} />
            </NavIconBtn>
          </form>
        </div>
      </div>
    </header>
  );
}

function NavIconBtn({
  children,
  label,
  onClick,
  active = false,
  ariaLabel,
  type = "button",
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  active?: boolean;
  ariaLabel?: string;
  type?: "button" | "submit";
}) {
  return (
    <div className="group relative">
      <button
        className={[
          "flex size-9 items-center justify-center rounded-full transition",
          active
            ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
            : "text-[color:var(--almanac-ink-soft)] hover:bg-black/[0.06] hover:text-[color:var(--almanac-ink)]",
        ].join(" ")}
        aria-label={ariaLabel ?? label}
        onClick={onClick}
        type={type}
      >
        {children}
      </button>
      <span className="pointer-events-none absolute left-1/2 top-full mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-[color:var(--almanac-ink)] px-2 py-1 text-[0.68rem] text-[color:var(--almanac-paper)] opacity-0 transition-opacity group-hover:opacity-100">
        {label}
      </span>
    </div>
  );
}

function ActivitiesView({ activities }: { activities: Activity[] }) {
  return (
    <Scrollable>
      <PageHeader
        action={<AddButton label="Add activity" />}
        eyebrow={`${activities.length} logged`}
        title={
          <>
            Your{" "}
            <em className="font-serif text-[color:var(--almanac-olive)]">
              activities
            </em>
          </>
        }
      />
      <div className="grid gap-4 px-5 py-6 md:px-9">
        <InlineActivityForm />
        {activities.map((activity) => (
          <article
            className="grid gap-5 rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-5 md:grid-cols-[1fr_8rem_8rem]"
            key={activity.id}
          >
            <div>
              <p className="text-[0.68rem] uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
                Experience
              </p>
              <h2 className="mt-2 font-serif text-2xl leading-tight">
                {activity.name}
              </h2>
              <p className="mt-1 text-sm text-[color:var(--almanac-ink-soft)]">
                {activity.role || "Role not set"}
              </p>
              {activity.impact ? (
                <p className="mt-3 text-sm leading-6">{activity.impact}</p>
              ) : null}
            </div>
            <Metric label="Years" value={activity.years || "—"} />
            <Metric label="Added" value={shortDate(activity.created_at)} />
          </article>
        ))}
        {!activities.length ? <Empty label="No activities yet." /> : null}
      </div>
    </Scrollable>
  );
}


function GoalsView({ goals: allGoals }: { goals: Goal[] }) {
  // Goals hidden optimistically while a delete is in flight.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const goals = allGoals.filter((g) => !hidden.has(g.id));
  return (
    <Scrollable>
      <PageHeader
        eyebrow={`${goals.length} logged`}
        title={
          <>
            Your{" "}
            <em className="font-serif text-[color:var(--almanac-clay)]">
              goals
            </em>
          </>
        }
      />
      <div className="grid gap-4 px-5 py-6 md:px-9">
        {goals.map((goal) => (
          <article
            className="flex items-start justify-between gap-6 rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper)] p-5"
            key={goal.id}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[0.68rem] uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
                Goal
              </p>
              <h2 className="mt-2 font-serif text-2xl leading-tight">{goal.title}</h2>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[0.68rem] uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
                Target
              </p>
              <p className="mt-2 font-serif text-xl">{formatDate(goal.target_date)}</p>
            </div>
            <GoalDeleteButton
              goalId={goal.id}
              goalTitle={goal.title}
              onDeleted={(id) => setHidden((prev) => nextHidden(prev, id, true))}
              onRestore={(id) => setHidden((prev) => nextHidden(prev, id, false))}
            />
          </article>
        ))}
        {!goals.length ? <Empty label="No goals yet." /> : null}
      </div>
    </Scrollable>
  );
}

function TimelineView({
  activities,
  awards,
  goals,
  ownerName,
  weeklyChallenges,
}: {
  activities: Activity[];
  awards: Award[];
  goals: Goal[];
  ownerName: string;
  weeklyChallenges: WeeklyChallenge[];
}) {
  return (
    <Scrollable>
      <PageHeader
        eyebrow="grades 9 → 12"
        description="Your major achievements and milestones: activities, awards, and goals you've reached on the left; completed challenges on the right, organized by date. Filter by date range or export a timeframe as a PDF. Notes live on the Notes page."
        title={
          <>
            Your{" "}
            <em className="font-serif text-[color:var(--almanac-sage)]">
              timeline
            </em>
          </>
        }
      />
      <TimelineBoard
        activities={activities}
        awards={awards}
        goals={goals}
        ownerName={ownerName}
        weeklyChallenges={weeklyChallenges}
      />
    </Scrollable>
  );
}

function InlineActivityForm() {
  return (
    <CaptureForm action={createActivity} icon={<Leaf size={16} />} title="Activity">
      <TextInput name="name" placeholder="Robotics team" required />
      <div className="grid gap-2 sm:grid-cols-2">
        <TextInput name="role" placeholder="Role" />
        <TextInput name="years" placeholder="Years active" />
      </div>
      <TextArea name="impact" placeholder="Impact, leadership, outcomes" />
      <Submit>Add activity</Submit>
    </CaptureForm>
  );
}

function CaptureForm({
  action,
  children,
  icon,
  title,
}: {
  action: (formData: FormData) => void | Promise<void>;
  children: React.ReactNode;
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <form
      action={action}
      className="rounded-xl border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] p-4"
    >
      <h3 className="flex items-center gap-2 font-serif text-xl">
        <span className="flex size-8 items-center justify-center rounded-full bg-[color:var(--almanac-olive)] text-[color:var(--almanac-paper)]">
          {icon}
        </span>
        {title}
      </h3>
      <div className="mt-4 grid gap-2">{children}</div>
    </form>
  );
}

function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className="h-11 rounded-lg border border-[color:var(--almanac-rule)] bg-white/60 px-3 text-sm outline-none focus:border-[color:var(--almanac-olive)]"
    />
  );
}

function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className="min-h-24 rounded-lg border border-[color:var(--almanac-rule)] bg-white/60 px-3 py-2 text-sm outline-none focus:border-[color:var(--almanac-olive)]"
    />
  );
}

function Submit({ children }: { children: React.ReactNode }) {
  return (
    <button className="mt-1 h-10 rounded-lg bg-[color:var(--almanac-ink)] px-4 text-sm font-medium text-[color:var(--almanac-paper)]">
      {children}
    </button>
  );
}

function MobileBar({
  customName,
  navLayout,
  prefsOpen,
  setCustomName,
  setNavLayout,
  setStudentProfile,
  setPrefsOpen,
  setTab,
  studentProfile,
  tab,
  appearance,
  setAppearance,
  fontFamily,
  setFontFamily,
}: {
  customName: string;
  navLayout: "left" | "top";
  prefsOpen: boolean;
  setCustomName: (v: string) => void | Promise<void>;
  setNavLayout: (v: "left" | "top") => void | Promise<void>;
  setStudentProfile: (
    value: Parameters<typeof updateStudentAdmissionsProfile>[0],
  ) => void | Promise<void>;
  setPrefsOpen: (fn: (v: boolean) => boolean) => void;
  setTab: (tab: Tab) => void;
  studentProfile: StudentAdmissionsProfile | null;
  tab: Tab;
  appearance: "paper" | "dark";
  setAppearance: (v: "paper" | "dark") => void | Promise<void>;
  fontFamily: "serif" | "sans";
  setFontFamily: (v: "serif" | "sans") => void | Promise<void>;
}) {
  return (
    <header className="border-b border-[color:var(--almanac-rule)] px-5 py-4 lg:hidden">
      <div className="flex items-center justify-between gap-4">
        <Brand />
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              aria-label="Settings"
              className="flex size-10 items-center justify-center rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] text-[color:var(--almanac-ink)]"
              onClick={() => setPrefsOpen((v) => !v)}
              type="button"
            >
              <Settings size={18} />
            </button>
            <PrefsPopup
              appearance={appearance}
              customName={customName}
              direction="down"
              fontFamily={fontFamily}
              navLayout={navLayout}
              open={prefsOpen}
              setAppearance={setAppearance}
              setCustomName={setCustomName}
              setFontFamily={setFontFamily}
              setNavLayout={setNavLayout}
              setStudentProfile={setStudentProfile}
              studentProfile={studentProfile}
            />
          </div>
          <form action={signOut}>
            <button
              aria-label="Sign out"
              className="flex size-10 items-center justify-center rounded-full border border-[color:var(--almanac-rule)] bg-[color:var(--almanac-paper-deep)] text-[color:var(--almanac-ink)]"
            >
              <LogOut size={18} />
            </button>
          </form>
        </div>
      </div>
      <nav className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {nav.map((item) => {
          const active = tab === item.id;
          return (
            <button
              className={[
                "flex h-10 shrink-0 items-center gap-2 rounded-full px-3 text-sm",
                active
                  ? "bg-[color:var(--almanac-ink)] text-[color:var(--almanac-paper)]"
                  : "bg-[color:var(--almanac-paper-deep)] text-[color:var(--almanac-ink)]",
              ].join(" ")}
              key={item.id}
              onClick={() => setTab(item.id)}
              type="button"
            >
              <item.icon size={15} />
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

function PageHeader({
  action,
  description,
  eyebrow,
  title,
}: {
  action?: React.ReactNode;
  description?: string;
  eyebrow: string;
  title: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 border-b border-[color:var(--almanac-rule)] px-5 py-7 md:flex-row md:items-end md:justify-between md:px-9">
      <div>
        <p className="text-xs uppercase tracking-[0.18em] text-[color:var(--almanac-ink-soft)]">
          {eyebrow}
        </p>
        <h1 className="mt-2 font-serif text-4xl leading-none md:text-5xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="flex items-center gap-3">{action}</div> : null}
    </header>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={["flex items-center", compact ? "justify-center" : "gap-3"].join(" ")}>
      <span className="flex size-11 items-center justify-center rounded-full bg-[color:var(--almanac-ink)] font-serif text-2xl leading-none text-[color:var(--almanac-paper)]">
        c
      </span>
      {compact ? null : <p className="font-serif text-[2.15rem] leading-none">cultvr</p>}
    </div>
  );
}


function AddButton({
  label,
  tone = "olive",
}: {
  label: string;
  tone?: "olive" | "clay" | "ink";
}) {
  const color =
    tone === "clay"
      ? "bg-[color:var(--almanac-clay)]"
      : tone === "ink"
        ? "bg-[color:var(--almanac-ink)]"
        : "bg-[color:var(--almanac-olive)]";
  return (
    <span
      className={`inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-[color:var(--almanac-paper)] ${color}`}
    >
      <Plus size={16} />
      {label}
    </span>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[0.68rem] uppercase tracking-[0.16em] text-[color:var(--almanac-ink-soft)]">
        {label}
      </p>
      <p className="mt-2 font-serif text-2xl">{value}</p>
    </div>
  );
}

function Scrollable({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
      {children}
    </div>
  );
}

function Empty({ label }: { label: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[color:var(--almanac-rule)] p-5 text-sm text-[color:var(--almanac-ink-soft)]">
      {label}
    </div>
  );
}

function getDisplayName(email: string | null) {
  if (!email) return "Student";
  const local = email.split("@")[0] || "Student";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function shortDate(date: string | null) {
  if (!date) return "—";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(new Date(date));
}
