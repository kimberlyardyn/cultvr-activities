import { z } from "zod";

import { CURRENT_PRIORITY_VALUES, currentPriorityLabel } from "@/lib/student-profile";

/**
 * Agent tool registry — shared by the agent route (/api/agent), the execute
 * route (/api/agent/execute), and the Agent panel UI. Must stay client-safe
 * (plain data + zod only).
 *
 * Two kinds of tools:
 * - WRITE tools are consequential. The model calls them to PROPOSE an action;
 *   nothing is written until the student approves it and the execute route
 *   runs the matching mutation.
 * - READ tools run immediately on the server during the agent loop (e.g.
 *   search_workspace for retrieval) and feed their results back to the model.
 */

const reasonParam = {
  type: "string",
  description:
    "One sentence on why you are proposing this, tied to something real in the student's workspace.",
} as const;

export const WRITE_TOOLS = [
  {
    type: "function",
    name: "create_goal",
    description:
      "Propose creating a new goal for the student (a concrete outcome to work toward). The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short, specific goal title (2-160 characters)." },
        target_date: { type: "string", description: "Optional target date in YYYY-MM-DD format." },
        reason: reasonParam,
      },
      required: ["title", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "create_task",
    description:
      "Propose creating a task / to-do with an optional due date (a near-term, actionable step). The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short, actionable task title (2-160 characters)." },
        due_date: { type: "string", description: "Optional due date in YYYY-MM-DD format." },
        reason: reasonParam,
      },
      required: ["title", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "update_activity",
    description:
      "Propose improving an EXISTING activity the student already has, by rewriting its impact statement and/or description to be clearer and more specific. Only use an activity_id taken from the provided workspace index. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        activity_id: {
          type: "string",
          description: "The id of the existing activity to update, copied exactly from the workspace index.",
        },
        activity_name: {
          type: "string",
          description: "The activity's name, for display in the approval card.",
        },
        impact: {
          type: "string",
          description: "Optional rewritten impact / result statement (clearer and more specific).",
        },
        description: { type: "string", description: "Optional rewritten description." },
        reason: reasonParam,
      },
      required: ["activity_id", "activity_name", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "add_college",
    description:
      "Propose adding a college to the student's college list, when they have shown real interest in it or it clearly fits what they want. Never duplicate a college already on their list. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The college's name." },
        location: { type: "string", description: "Optional city / state or country." },
        fit_reason: {
          type: "string",
          description: "Why this school fits the student, in their own terms where possible.",
        },
        status: {
          type: "string",
          enum: ["Dream", "Reach", "Match", "Necessity"],
          description: "Optional list category. Defaults to Dream.",
        },
        reason: reasonParam,
      },
      required: ["name", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "create_note",
    description:
      "Propose saving a note to the student's workspace — e.g. a reflection, an essay idea, or a summary of what you worked out together. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short note title (2-120 characters)." },
        body: {
          type: "string",
          description:
            "The note content (2-6000 characters). For a list or checklist, put one item per line, e.g. '- [ ] Draft the intro paragraph'.",
        },
        category: {
          type: "string",
          description: "Optional category: Research (things you looked up, with links), Brainstorm, Essay Idea, Planning, or Reflection. Defaults to Reflection.",
        },
        reason: reasonParam,
      },
      required: ["title", "body", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "create_activity",
    description:
      "Propose adding a NEW extracurricular activity to the student's profile, once you know enough about it. Never duplicate an activity they already have. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The organization or activity name, e.g. 'Robotics Club'." },
        category: {
          type: "string",
          description:
            "Best match, e.g. Academic, Art, Athletic - Club, Athletic - JV/Varsity, Community Service (Volunteer), Computer/Technology, Debate/Speech, Music: Instrumental, Research, Robotics, Science/Math, Student Govt./Politics, Theater/Drama, Work (Paid), Other Club/Activity.",
        },
        position: { type: "string", description: "Their role or title, e.g. Captain, Founder, Member." },
        description: {
          type: "string",
          description:
            "Polished first-person resume prose (2-4 sentences): 'I led…', strong verbs, concrete numbers they shared. No third person, no opinions, nothing invented.",
        },
        grades: {
          type: "array",
          items: { type: "string" },
          description: "School years participated, e.g. ['9','10','11'].",
        },
        start_date: { type: "string", description: "Start, as YYYY-MM if known." },
        end_date: { type: "string", description: "End, as YYYY-MM, if it has ended." },
        in_progress: { type: "boolean", description: "True if they are still doing it." },
        hours_per_week: { type: "integer", description: "Approximate hours per week." },
        weeks_per_year: { type: "integer", description: "Approximate weeks per year." },
        reason: reasonParam,
      },
      required: ["name", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "create_award",
    description:
      "Propose adding a NEW award, honor, or recognition to the student's profile. Never duplicate one they already have. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The award's name." },
        organization: { type: "string", description: "Who gave it." },
        level: {
          type: "string",
          enum: ["School", "Regional", "State", "National", "International", "Other"],
          description: "Level of recognition.",
        },
        year: { type: "string", description: "Year received, e.g. '2026'." },
        scope: {
          type: "string",
          description: "What makes it meaningful, e.g. 'top 1% of 1.5M test takers'.",
        },
        description: {
          type: "string",
          description: "Polished first-person resume prose (1-3 sentences). Nothing invented.",
        },
        reason: reasonParam,
      },
      required: ["name", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "update_profile",
    description:
      "Propose saving the student's profile details: grade/year, graduation year, school, location, current focus, interests, and background they chose to share. Only include fields the student actually told you, in their own terms. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        grade_level: { type: "string", description: "Grade or year, e.g. '11th grade' or 'College sophomore'." },
        graduation_year: { type: "string", description: "High school graduation year, e.g. '2028'." },
        school_name: { type: "string", description: "Their school's name, and type if mentioned (e.g. public, charter, IB)." },
        location: { type: "string", description: "City/state or country." },
        interests: {
          type: "string",
          description: "Interests, talents, hobbies, and favorite subjects, in a short comma-separated list.",
        },
        background: {
          type: "string",
          description:
            "Background or identity details the student chose to share as relevant to applications (e.g. first-generation, family responsibilities, moved schools). Only what they said, in their words.",
        },
        current_priority: {
          type: "string",
          enum: [...CURRENT_PRIORITY_VALUES],
          description: "What they're focused on right now. Only if the student said so; otherwise leave it out.",
        },
        reason: reasonParam,
      },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "remember",
    description:
      "Save something you learned about the student to your long-term memory, so future conversations and plans can use it (a strength, interest, goal theme, preference, gap, essay idea, or college fit). Runs automatically; the student can undo it. Use it for durable facts, not small talk, and don't announce routine memories at length.",
    parameters: {
      type: "object",
      properties: {
        memory_type: {
          type: "string",
          enum: ["theme", "strength", "gap", "activity_evidence", "essay_seed", "college_fit", "coaching_preference"],
          description: "What kind of memory this is.",
        },
        label: { type: "string", description: "Short label (2-80 characters), e.g. 'Loves marine biology'." },
        summary: { type: "string", description: "One or two sentences with the specifics, in plain words." },
        reason: reasonParam,
      },
      required: ["memory_type", "label", "summary", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "complete_task",
    description:
      "Mark one of the student's open tasks as done, ONLY when the student says they finished it. Use the exact task id from the open tasks list. Runs automatically; the student can undo it.",
    parameters: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "Exact id of the open task (from the list in brackets)." },
        task_title: { type: "string", description: "The task's title, for the confirmation." },
        reason: reasonParam,
      },
      required: ["task_id", "task_title", "reason"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "update_goal",
    description:
      "Propose changing one of the student's existing goals: mark it achieved (or active again), move its target date, or sharpen its title. Use the exact goal id from the goals list. The student must approve before it is saved.",
    parameters: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "Exact id of the goal (from the list in brackets)." },
        goal_title: { type: "string", description: "The goal's current title, for the card." },
        status: { type: "string", enum: ["active", "achieved"], description: "Optional new status." },
        target_date: { type: "string", description: "Optional new target date, YYYY-MM-DD." },
        new_title: { type: "string", description: "Optional clearer title." },
        reason: reasonParam,
      },
      required: ["goal_id", "goal_title", "reason"],
      additionalProperties: false,
    },
  },
] as const;

export const READ_TOOLS = [
  {
    type: "function",
    name: "search_workspace",
    description:
      "Search the student's whole workspace (notes, activities, awards, past sessions, goals, colleges) for details relevant to a query. Use it before making claims or proposals about specifics you do not see in the summary context. Runs immediately and returns matching excerpts.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "What to look for, in plain words (e.g. 'robotics leadership moments').",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
] as const;

export const AGENT_TOOLS = [...WRITE_TOOLS, ...READ_TOOLS];

export type AgentToolName = (typeof WRITE_TOOLS)[number]["name"];

const WRITE_TOOL_NAMES = new Set<string>(WRITE_TOOLS.map((tool) => tool.name));

/** True for consequential (approval-gated) tools only. */
export function isAgentToolName(name: string): name is AgentToolName {
  return WRITE_TOOL_NAMES.has(name);
}

// Validation applied in the execute route before any write.
export const toolArgSchemas = {
  create_goal: z.object({
    title: z.string().min(2).max(160),
    target_date: z.string().max(40).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  create_task: z.object({
    title: z.string().min(2).max(160),
    due_date: z.string().max(40).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  update_activity: z.object({
    activity_id: z.string().min(1).max(100),
    activity_name: z.string().max(200).nullish(),
    impact: z.string().max(2000).nullish(),
    description: z.string().max(2000).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  add_college: z.object({
    name: z.string().min(2).max(160),
    location: z.string().max(160).nullish(),
    fit_reason: z.string().max(1000).nullish(),
    status: z.enum(["Dream", "Reach", "Match", "Necessity"]).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  create_note: z.object({
    title: z.string().min(2).max(120),
    body: z.string().min(2).max(6000),
    category: z.string().max(40).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  create_activity: z.object({
    name: z.string().min(1).max(160),
    category: z.string().max(120).nullish(),
    position: z.string().max(160).nullish(),
    description: z.string().max(2000).nullish(),
    grades: z.array(z.string().max(20)).max(8).nullish(),
    start_date: z.string().max(40).nullish(),
    end_date: z.string().max(40).nullish(),
    in_progress: z.boolean().nullish(),
    hours_per_week: z.number().int().min(0).max(168).nullish(),
    weeks_per_year: z.number().int().min(0).max(52).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  create_award: z.object({
    name: z.string().min(1).max(200),
    organization: z.string().max(200).nullish(),
    level: z.string().max(80).nullish(),
    year: z.string().max(40).nullish(),
    scope: z.string().max(120).nullish(),
    description: z.string().max(2000).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  update_profile: z.object({
    grade_level: z.string().max(80).nullish(),
    graduation_year: z.string().max(20).nullish(),
    school_name: z.string().max(160).nullish(),
    location: z.string().max(160).nullish(),
    interests: z.string().max(1000).nullish(),
    background: z.string().max(2000).nullish(),
    current_priority: z.enum(CURRENT_PRIORITY_VALUES).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  remember: z.object({
    memory_type: z.enum(["theme", "strength", "gap", "activity_evidence", "essay_seed", "college_fit", "coaching_preference"]),
    label: z.string().min(2).max(80),
    summary: z.string().min(2).max(600),
    reason: z.string().max(400).nullish(),
  }),
  complete_task: z.object({
    task_id: z.string().uuid(),
    task_title: z.string().max(160).nullish(),
    reason: z.string().max(400).nullish(),
  }),
  update_goal: z.object({
    goal_id: z.string().uuid(),
    goal_title: z.string().max(160).nullish(),
    status: z.enum(["active", "achieved"]).nullish(),
    target_date: z.string().max(40).nullish(),
    new_title: z.string().min(2).max(160).nullish(),
    reason: z.string().max(400).nullish(),
  }),
} satisfies Record<AgentToolName, z.ZodTypeAny>;

export const TOOL_META: Record<AgentToolName, { label: string; verb: string }> = {
  create_goal: { label: "New goal", verb: "Create goal" },
  create_task: { label: "New task", verb: "Create task" },
  update_activity: { label: "Improve activity", verb: "Apply update" },
  add_college: { label: "Add college", verb: "Add to list" },
  create_note: { label: "New note", verb: "Save note" },
  create_activity: { label: "New activity", verb: "Add activity" },
  create_award: { label: "New award", verb: "Add award" },
  update_profile: { label: "Profile details", verb: "Save profile" },
  remember: { label: "Remembered", verb: "Remember" },
  complete_task: { label: "Task done", verb: "Mark done" },
  update_goal: { label: "Update goal", verb: "Update goal" },
};

function str(value: unknown) {
  return typeof value === "string" ? value : "";
}

function clip(text: string, max = 90) {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** One-line summary of a proposed action for the approval card / log. */
export function summarizeAction(tool: AgentToolName, args: Record<string, unknown>): string {
  switch (tool) {
    case "update_activity": {
      const name = str(args.activity_name) || "activity";
      const change = str(args.impact) || str(args.description);
      return change ? `${name} → ${clip(change)}` : name;
    }
    case "add_college": {
      const name = str(args.name) || "(unnamed college)";
      const status = str(args.status);
      return status ? `${name} · ${status}` : name;
    }
    case "create_note":
      return str(args.title) || "(untitled note)";
    case "create_activity": {
      const name = str(args.name) || "(unnamed activity)";
      const role = str(args.position);
      return role ? `${name} · ${role}` : name;
    }
    case "create_award": {
      const name = str(args.name) || "(unnamed award)";
      const level = str(args.level);
      const year = str(args.year);
      return [name, [level, year].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    }
    case "update_profile":
      return (
        [
          str(args.grade_level),
          str(args.school_name),
          str(args.location),
          currentPriorityLabel(str(args.current_priority)) ?? "",
        ]
          .filter(Boolean)
          .join(" · ") || "Profile details"
      );
    case "remember":
      return str(args.label) || "Note to self";
    case "complete_task":
      return str(args.task_title) || "Task";
    case "update_goal": {
      const title = str(args.new_title) || str(args.goal_title) || "Goal";
      const change = [
        str(args.status) === "achieved" ? "achieved" : str(args.status) === "active" ? "active again" : "",
        str(args.target_date) ? `by ${str(args.target_date)}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return change ? `${title} · ${change}` : title;
    }
    default: {
      const title = str(args.title) || "(untitled)";
      const when = str(args.target_date) || str(args.due_date);
      return when ? `${title} · ${when}` : title;
    }
  }
}
