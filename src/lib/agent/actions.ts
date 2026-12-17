import type { SupabaseClient } from "@supabase/supabase-js";

import { dropBlankArgs, toolArgSchemas, type AgentToolName } from "@/lib/agent/tools";

type Db = SupabaseClient;

/** How to reverse an automatic action (only these tables and ops are allowed). */
export type UndoSpec =
  | { table: "student_memories" | "tasks" | "goals"; op: "update"; id: string; set: Record<string, unknown> }
  | { table: "tasks" | "goals"; op: "delete"; id: string };

export type ActionOutcome = { detail: string; undo?: UndoSpec };

const UNDO_TABLES = new Set<UndoSpec["table"]>(["student_memories", "tasks", "goals"]);

/** Reverse an automatic action for this student. */
export async function applyUndo(supabase: Db, userId: string, undo: UndoSpec) {
  if (!UNDO_TABLES.has(undo.table)) throw new Error("This action can't be undone.");
  if (undo.op === "delete") {
    // Only things the agent itself created (tasks/goals) can be removed this way.
    if (undo.table !== "tasks" && undo.table !== "goals") throw new Error("This action can't be undone.");
    const { error } = await supabase.from(undo.table).delete().eq("id", undo.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    return;
  }
  if (undo.op !== "update") throw new Error("This action can't be undone.");
  const { error } = await supabase.from(undo.table).update(undo.set).eq("id", undo.id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

/** Where an action came from (stored on tasks the agent creates). */
export type ActionMeta = { source?: "conversation" | "agent"; threadId?: string | null };

/**
 * Runs one validated action (approved by the student, or an automatic
 * low-risk one). Returns a short confirmation and, for actions that can be
 * reversed, how to undo them. Throws on database errors.
 */
export async function runAction(
  supabase: Db,
  userId: string,
  tool: AgentToolName,
  args: Record<string, unknown>,
  meta: ActionMeta = {},
): Promise<ActionOutcome> {
  // Blank fields mean "leave it out" (never "erase it").
  args = dropBlankArgs(args);
  const data = toolArgSchemas[tool].parse(args) as Record<string, string | null | undefined>;

  switch (tool) {
    case "create_goal": {
      const { error } = await supabase
        .from("goals")
        .insert({ title: data.title, target_date: data.target_date || null, user_id: userId });
      if (error) throw new Error(error.message);
      return { detail: `Goal created: ${data.title}` };
    }
    case "create_task": {
      const { data: created, error } = await supabase
        .from("tasks")
        .insert({
          title: data.title,
          due_date: data.due_date || null,
          user_id: userId,
          ...(meta.source ? { source: meta.source } : {}),
          ...(meta.threadId ? { source_thread_id: meta.threadId } : {}),
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return {
        detail: `Task created: ${data.title}`,
        undo: { table: "tasks", op: "delete", id: created.id as string },
      };
    }
    case "update_activity": {
      const a = toolArgSchemas.update_activity.parse(args);
      const updates: Record<string, unknown> = {};
      if (a.new_name) updates.name = a.new_name;
      if (a.position) {
        // Also the legacy role column, like the Activities form.
        updates.position = a.position;
        updates.role = a.position;
      }
      if (a.category) updates.category = a.category;
      if (a.grades?.length) updates.grades = a.grades;
      if (a.hours_per_week != null) updates.hours_per_week = a.hours_per_week;
      if (a.weeks_per_year != null) updates.weeks_per_year = a.weeks_per_year;
      if (a.impact) updates.impact = a.impact;
      if (a.description) updates.description = a.description;
      const datesChange = Boolean(a.start_date || a.end_date || a.in_progress != null);
      if (!Object.keys(updates).length && !datesChange) throw new Error("No changes provided.");
      if (datesChange) {
        // The legacy "years" text is built from both dates, so read the saved ones.
        const { data: before, error: readError } = await supabase
          .from("activities")
          .select("start_date,end_date,in_progress")
          .eq("id", a.activity_id)
          .eq("user_id", userId)
          .maybeSingle();
        if (readError) throw new Error(readError.message);
        if (!before) throw new Error("That activity was not found.");
        const ongoing = a.in_progress ?? (a.end_date ? false : Boolean(before.in_progress));
        const start = a.start_date || (before.start_date as string | null) || null;
        const end = ongoing ? null : a.end_date || (before.end_date as string | null) || null;
        Object.assign(updates, {
          start_date: start,
          end_date: end,
          in_progress: ongoing,
          years: start && end ? `${start} – ${end}` : start,
        });
      }
      const { data: updated, error } = await supabase
        .from("activities")
        .update(updates)
        .eq("id", a.activity_id)
        .eq("user_id", userId)
        .select("id");
      if (error) throw new Error(error.message);
      if (!updated?.length) throw new Error("That activity was not found.");
      return { detail: `Activity updated: ${a.new_name || a.activity_name || "activity"}` };
    }
    case "add_college": {
      const { error } = await supabase.from("college_list").insert({
        name: data.name,
        location: data.location || null,
        fit_reason: data.fit_reason || null,
        status: data.status || "Dream",
        priority: "Medium",
        source: "conversation",
        last_mentioned_at: new Date().toISOString(),
        user_id: userId,
      });
      if (error) throw new Error(error.message);
      return { detail: `College added: ${data.name}` };
    }
    case "remove_college": {
      const a = toolArgSchemas.remove_college.parse(args);
      const { data: removed, error } = await supabase
        .from("college_list")
        .delete()
        .eq("id", a.college_id)
        .eq("user_id", userId)
        .select("name");
      if (error) throw new Error(error.message);
      if (!removed?.length) throw new Error("That college isn't on the list anymore.");
      return { detail: `College removed: ${removed[0].name ?? a.college_name ?? "college"}` };
    }
    case "create_note": {
      const category = (data.category || "Reflection").trim();
      const { error } = await supabase.from("notes").insert({
        title: data.title,
        body: data.body,
        category: category.length >= 2 ? category : "Reflection",
        user_id: userId,
      });
      if (error) throw new Error(error.message);
      return { detail: `Note saved: ${data.title}` };
    }
    case "create_activity": {
      const a = toolArgSchemas.create_activity.parse(args);
      const start = a.start_date || null;
      const end = a.in_progress ? null : a.end_date || null;
      // Also fill the legacy role/impact/years columns, like the Activities form.
      const { error } = await supabase.from("activities").insert({
        name: a.name,
        category: a.category || null,
        position: a.position || null,
        role: a.position || null,
        description: a.description || null,
        impact: a.description || null,
        grades: a.grades ?? [],
        start_date: start,
        end_date: end,
        in_progress: Boolean(a.in_progress),
        hours_per_week: a.hours_per_week ?? 0,
        weeks_per_year: a.weeks_per_year ?? 0,
        years: start && end ? `${start} – ${end}` : start,
        user_id: userId,
      });
      if (error) throw new Error(error.message);
      return { detail: `Activity added: ${a.name}` };
    }
    case "create_award": {
      const a = toolArgSchemas.create_award.parse(args);
      const { error } = await supabase.from("awards").insert({
        name: a.name,
        organization: a.organization || null,
        level: a.level || null,
        year: a.year || null,
        scope: a.scope || null,
        description: a.description || null,
        user_id: userId,
      });
      if (error) throw new Error(error.message);
      return { detail: `Award added: ${a.name}` };
    }
    case "update_profile": {
      const a = toolArgSchemas.update_profile.parse(args);
      const fields: Record<string, string> = {};
      if (a.grade_level) fields.grade_level = a.grade_level;
      if (a.graduation_year) fields.graduation_year = a.graduation_year;
      if (a.school_name) fields.school_name = a.school_name;
      if (a.location) fields.location = a.location;
      if (a.interests) fields.interests = a.interests;
      if (a.background) fields.background = a.background;
      if (a.current_priority) fields.current_priority = a.current_priority;
      if (!Object.keys(fields).length) throw new Error("No profile details provided.");
      const { error } = await supabase
        .from("student_admissions_profiles")
        .upsert({ user_id: userId, ...fields, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) throw new Error(error.message);
      return { detail: "Profile details saved" };
    }
    case "remember": {
      const a = toolArgSchemas.remember.parse(args);
      const { data: row, error } = await supabase
        .from("student_memories")
        .insert({
          user_id: userId,
          memory_type: a.memory_type,
          label: a.label,
          summary: a.summary,
          confidence: 0.8,
          status: "active",
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return {
        detail: `Remembered: ${a.label}`,
        undo: { table: "student_memories", op: "update", id: row.id as string, set: { status: "rejected" } },
      };
    }
    case "complete_task": {
      const a = toolArgSchemas.complete_task.parse(args);
      const { data: before, error: readError } = await supabase
        .from("tasks")
        .select("id,title,status")
        .eq("id", a.task_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!before) throw new Error("That task was not found.");
      const { error } = await supabase
        .from("tasks")
        .update({ status: "done" })
        .eq("id", a.task_id)
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
      return {
        detail: `Marked done: ${before.title}`,
        undo: { table: "tasks", op: "update", id: a.task_id, set: { status: before.status ?? "todo" } },
      };
    }
    case "update_goal": {
      const a = toolArgSchemas.update_goal.parse(args);
      const { data: before, error: readError } = await supabase
        .from("goals")
        .select("id,title,status,target_date")
        .eq("id", a.goal_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!before) throw new Error("That goal was not found.");
      const changes: Record<string, string> = {};
      if (a.status) changes.status = a.status;
      if (a.target_date) changes.target_date = a.target_date;
      if (a.new_title) changes.title = a.new_title;
      if (!Object.keys(changes).length) throw new Error("No changes provided.");
      const { error } = await supabase.from("goals").update(changes).eq("id", a.goal_id).eq("user_id", userId);
      if (error) throw new Error(error.message);
      return {
        detail: `Goal updated: ${a.new_title || before.title}`,
        undo: {
          table: "goals",
          op: "update",
          id: a.goal_id,
          set: { status: before.status, target_date: before.target_date, title: before.title },
        },
      };
    }
  }
}

