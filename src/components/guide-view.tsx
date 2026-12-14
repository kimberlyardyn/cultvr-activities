"use client";

/**
 * The in-app guide: what Cultvr is, how to talk with the agent, where things
 * live, and best practices. Plain bullet lists, two columns on wide screens.
 */

type Section = { title: string; items: string[] };

const SECTIONS: Section[] = [
  {
    title: "Getting started",
    items: [
      "Set up your profile first, so the agent's advice fits you. It takes a couple of minutes.",
      "Upload a resume or activities list, or talk it through with the agent.",
      "Short on time? Share the basics (grade, school, where you live) and add more later.",
      "Have more time? Describe your activities, brainstorm new ones, and set goals.",
    ],
  },
  {
    title: "Talking with the agent",
    items: [
      "Tap the mic to start a conversation, then just talk. Tap it again to pause.",
      "You can interrupt the agent anytime by talking.",
      "Prefer typing? Tap Type.",
      "Use a quiet spot: background noise can make the agent mishear you.",
      "While you set up your profile, \"Your profile so far\" fills in as you talk. If a note is wrong, just say so.",
    ],
  },
  {
    title: "Saving what matters",
    items: [
      "The agent suggests things to save as cards: activities, awards, goals, tasks, notes, and profile details.",
      "Nothing is saved until you approve it. Tap a card to save it, or just tell the agent.",
      "Small things, like checking off a task, happen automatically, with Undo.",
      "Finishing up? Tap \"Wrap up & save\" (or \"Review & save\" in voice) to collect everything worth keeping.",
    ],
  },
  {
    title: "Where things live",
    items: [
      "Agent: your coach, plus Today: a few next steps for today and what's coming up.",
      "Dashboard: your activities, awards, weekly challenge, targets, and progress.",
      "Guided Session: focused conversations, like brainstorming, adding an activity, telling your story, or interview prep.",
      "Action Plan: your tasks and goals by date. Download it as a PDF.",
      "Notes: ideas, research, and notes from your sessions.",
      "Timeline: everything in one timeline. Download it as a PDF.",
      "Discover: application portals, college research, deadlines, and other resources.",
    ],
  },
  {
    title: "Best practices",
    items: [
      "Check in for 10 to 15 minutes once or twice a week, instead of one long session.",
      "Use your own words. The agent turns them into polished descriptions.",
      "Add numbers and results to activities: hours, people reached, money raised, places won.",
      "Tell the agent when something changes: a new role, an award, a new interest.",
      "Look over each card before you approve it.",
      "Ask anything: what to work on next, how an activity could grow, which colleges might fit.",
    ],
  },
  {
    title: "Your data and help",
    items: [
      "Settings > Your data lets you download your data or delete parts of it.",
      "A question, a bug, or an idea? Tap Help & feedback.",
    ],
  },
];

export function GuideView() {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <header className="border-b border-[color:var(--almanac-rule)] px-5 pb-5 pt-6 md:px-9">
        <p className="text-xs uppercase tracking-[0.18em] text-[color:var(--almanac-ink-soft)]">How it works</p>
        <h1 className="mt-2 font-serif text-4xl leading-[1.05] text-[color:var(--almanac-ink)] md:text-5xl">Guide</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[color:var(--almanac-ink-soft)]">
          Cultvr is your college coaching workspace. The agent helps you plan activities, goals, and
          college steps, and keeps everything organized here. This page covers how to use it.
        </p>
      </header>
      <div className="grid max-w-5xl gap-x-12 gap-y-8 px-5 py-7 md:grid-cols-2 md:px-9">
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h2 className="text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-[color:var(--almanac-ink-soft)]">
              {section.title}
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-[color:var(--almanac-ink)] marker:text-[color:var(--almanac-ink-soft)]">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
