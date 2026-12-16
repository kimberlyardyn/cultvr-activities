import { describe, expect, it } from "vitest";

import {
  asksToChange,
  asksToSave,
  claimsCard,
  duplicateOf,
  sameName,
  saysDone,
  schoolPlace,
  talksGoals,
  tidyCardArgs,
  timeSaidFor,
  trimActivityUpdate,
} from "@/lib/agent/card-guards";
import { isChatChore, similar as similarTask } from "@/lib/agent/digest";
import { messageLanguage, studentLanguage } from "@/lib/agent/language";
import { activityChanges, cardProblem, dropBlankArgs, summarizeAction } from "@/lib/agent/tools";

const GOAL_ID = "4f9c2a7e-5d1b-4c3a-9e8f-1a2b3c4d5e6f";

describe("dropBlankArgs and cardProblem: cards that can actually be saved", () => {
  it("drops blank fields instead of failing on them", () => {
    const args = { goal_id: GOAL_ID, goal_title: "PSAT", new_title: "", status: "achieved", target_date: null };
    expect(dropBlankArgs(args)).toEqual({ goal_id: GOAL_ID, goal_title: "PSAT", status: "achieved" });
    expect(cardProblem("update_goal", dropBlankArgs(args))).toBeNull();
    // Before the fix, new_title "" failed validation only when the student tapped Save.
    expect(cardProblem("update_goal", args)).not.toBeNull();
  });

  it("flags an update card that changes nothing", () => {
    expect(cardProblem("update_goal", { goal_id: GOAL_ID, goal_title: "PSAT" })).toMatch(/doesn't change anything/);
    expect(cardProblem("update_activity", { activity_id: "a1", activity_name: "Tennis" })).toMatch(/change/);
  });

  it("accepts structured corrections to an activity", () => {
    const args = { activity_id: "a1", activity_name: "Chick-fil-A", hours_per_week: 6, start_date: "2025-06" };
    expect(cardProblem("update_activity", args)).toBeNull();
    expect(activityChanges(args)).toEqual(["6 hrs/week", "from 2025-06"]);
    expect(summarizeAction("update_activity", args)).toBe("Chick-fil-A → 6 hrs/week · from 2025-06");
  });

  it("checks a college removal card", () => {
    expect(cardProblem("remove_college", { college_id: GOAL_ID, college_name: "Duke" })).toBeNull();
    expect(cardProblem("remove_college", { college_id: "duke", college_name: "Duke" })).not.toBeNull();
    expect(summarizeAction("remove_college", { college_name: "Duke University" })).toBe("Remove Duke University");
  });
});

describe("duplicates against the whole workspace", () => {
  it("catches a reworded task that's already open", () => {
    const existing = [{ tool: "create_task", title: "Talk to Mr. Lee about advising a coding club", id: "t1" }];
    const dup = duplicateOf("create_task", { title: "Meet with Mr. Lee about advising the coding club" }, [], [], existing);
    expect(dup).toEqual({ exists: existing[0] });
  });

  it("matches names with generic extra words only", () => {
    expect(sameName("Duke", "Duke University")).toBe(true);
    expect(sameName("Penn", "Penn State")).toBe(false);
    expect(sameName("Washington University", "University of Washington")).toBe(false);
    const existing = [{ tool: "add_college", title: "Duke University", id: "c1" }];
    expect(duplicateOf("add_college", { name: "Duke" }, [], [], existing)).toEqual({ exists: existing[0] });
    expect(duplicateOf("add_college", { name: "Rice University" }, [], [], existing)).toBeNull();
  });
});

describe("timeSaidFor: dates count only for the activity they were said about", () => {
  const message = "add activities too — Chick-fil-A team member since summer 2026, like 10 hrs a week, and JV tennis";
  const names = ["Chick-fil-A Team Member", "JV Tennis"];

  it("keeps the date for the activity it was said about", () => {
    expect(timeSaidFor("Chick-fil-A Team Member", [message], names)).toBe(true);
  });

  it("doesn't give that date to another activity in the same message", () => {
    expect(timeSaidFor("JV Tennis", [message], names)).toBe(false);
  });

  it("counts an answer that names no activity (\"since 9th grade\")", () => {
    expect(timeSaidFor("Robotics Club", ["I do robotics", "since 9th grade, like 5 hrs a week"], ["Robotics Club"])).toBe(true);
  });

  it("counts nothing when no time was said", () => {
    expect(timeSaidFor("JV Tennis", ["I play JV tennis"], names)).toBe(false);
  });
});

describe("language of the student's messages", () => {
  it.each([
    ["hola, estoy en décimo grado", "Spanish"],
    ["estudio en Hollywood High School en Los Angeles", "Spanish"],
    ["je suis en première et je veux étudier la médecine", "French"],
    ["eu sou do segundo ano e quero estudar medicina", "Portuguese"],
    ["我是十一年级的学生，想学计算机", "Chinese"],
    ["I'm in 11th grade at a school in Seattle", "English"],
    ["I volunteer at La Casa de la Familia in Los Angeles", "English"],
  ])("%s → %s", (text, language) => expect(messageLanguage(text)).toBe(language));

  it("doesn't decide from a word or two", () => {
    expect(messageLanguage("gracias")).toBeNull();
    expect(messageLanguage("ok")).toBeNull();
  });

  it("keeps the student's language through short replies", () => {
    expect(studentLanguage(["hola, estoy en décimo grado", "sí"])).toBe("Spanish");
    expect(studentLanguage(["hola, estoy en décimo grado", "can we do this in English please"])).toBe("English");
  });
});

describe("isChatChore: not real to-dos", () => {
  it.each([
    "Paste activities list",
    "Send the algebra problem",
    "Leave Seattle Humane volunteer entry as is",
    "Send additional awards or activities to save",
    "Provide Science National Honor Society details",
  ])("%s", (title) => expect(isChatChore(title)).toBe(true));

  it.each([
    "Email Ms. Lee about a rec letter",
    "Send thank-you note to Ms. Rivera",
    "Submit the Michigan supplement",
    "Share essay draft with English teacher",
  ])("not: %s", (title) => expect(isChatChore(title)).toBe(false));
});

describe("trimActivityUpdate: an update card only carries real changes", () => {
  const saved = {
    name: "Varsity Orchestra (Violin)",
    position: "Section violin",
    category: "Music: Instrumental",
    grades: ["9", "10", "11"],
    start_date: "2024-08",
    in_progress: true,
    hours_per_week: 8,
    weeks_per_year: 36,
  };

  it("drops copied values, 0 hours and an unasked 'ended' (seen in testing)", () => {
    const card = {
      activity_id: "a1",
      activity_name: "Varsity Orchestra (Violin)",
      new_name: "Varsity Orchestra (Violin)",
      category: "Music: Instrumental",
      position: "Concertmaster",
      in_progress: false,
      hours_per_week: 0,
      weeks_per_year: 0,
      impact: "Served as concertmaster and led sectionals for 12 violinists.",
    };
    const texts = ["i was concertmaster this year and led sectionals for 12 violinists"];
    expect(trimActivityUpdate(card, saved, texts)).toEqual({
      activity_id: "a1",
      activity_name: "Varsity Orchestra (Violin)",
      position: "Concertmaster",
      impact: "Served as concertmaster and led sectionals for 12 violinists.",
    });
  });

  it("keeps hours and dates the student corrected", () => {
    const card = { activity_id: "a1", activity_name: "Chick-fil-A", hours_per_week: 6, start_date: "2025-06" };
    const texts = ["fix chick-fil-a, i started summer 2025 not 2026 and it's 6 hrs a week not 10"];
    expect(trimActivityUpdate(card, { hours_per_week: 10, start_date: "2026-06" }, texts)).toEqual(card);
  });

  it("keeps 'ended' when they said they stopped", () => {
    const card = { activity_id: "a1", activity_name: "Tennis", in_progress: false, end_date: "2026-05" };
    expect(trimActivityUpdate(card, { in_progress: true }, ["i quit tennis in may 2026"])).toEqual(card);
  });
});

describe("more ways students ask and tell", () => {
  it("counts a task mentioned as already done", () => {
    expect(saysDone("i already talked to mr. lee about being the club advisor btw")).toBe(true);
    expect(saysDone("i already emailed her")).toBe(true);
  });

  it("counts 'make those into tasks' as asking for cards", () => {
    expect(asksToSave("yeah make those into tasks pls")).toBe(true);
    expect(asksToSave("can you turn that into a goal")).toBe(true);
    expect(asksToSave("make the agenda sections like intro and next steps")).toBe(false);
  });

  it("only offers goal cards in profile setup when the student brings one up", () => {
    expect(talksGoals(["11th grade", "Princeton High School in Princeton, NJ"])).toBe(false);
    expect(talksGoals(["i wanna get better at debate"])).toBe(true);
  });
});

describe("activity corrections only change what the student asked", () => {
  it("doesn't read 'this year' as a new start date, or rename without asking", () => {
    const card = {
      activity_id: "a1",
      activity_name: "Varsity Orchestra (Violin)",
      new_name: "Varsity Orchestra",
      position: "Concertmaster",
      start_date: "2026-08",
    };
    const texts = ["can u make my orchestra description stronger? i was concertmaster this year"];
    expect(trimActivityUpdate(card, { start_date: "2024-08" }, texts)).toEqual({
      activity_id: "a1",
      activity_name: "Varsity Orchestra (Violin)",
      position: "Concertmaster",
    });
  });

  it("drops 0 hours on a new activity card", () => {
    const args = { name: "JV Tennis", hours_per_week: 0, weeks_per_year: 0 };
    expect(tidyCardArgs("create_activity", args, { focusSaid: false, timeSaid: false })).toEqual({ name: "JV Tennis" });
  });

  it("spots a fix request and a reply that only talks about a card", () => {
    expect(asksToChange("can you fix my chick-fil-a activity? i started in summer 2025")).toBe(true);
    expect(claimsCard("I’m proposing an update to your Chick-fil-A activity with the corrected hours.")).toBe(true);
  });
});

describe("smaller follow-ups from the second test run", () => {
  it("finds the school's city so the coach doesn't ask where they live", () => {
    expect(schoolPlace("Northside College Prep in Chicago")).toBe("Chicago");
    expect(schoolPlace("estudio en Hollywood High School en Los Angeles")).toBe("Los Angeles");
    expect(schoolPlace("northside college prep in chicago, il. also save the reminder")).toBe("chicago, il");
    expect(schoolPlace("Mesa High School lol")).toBeNull();
  });

  it("treats reworded tasks as the same task", () => {
    expect(similarTask("Finish the Michigan supplement by Dec 30", "Finish Michigan supplemental essay")).toBe(true);
    expect(similarTask("Finish Common App essay", "Finish Michigan supplemental essay")).toBe(false);
  });

  it("skips vague or data-entry tasks", () => {
    expect(isChatChore("Think about one thing wanted in a college")).toBe(true);
    expect(isChatChore("Add the rest of the awards")).toBe(true);
    expect(isChatChore("Add Ms. Rivera's recommendation to the Common App portal")).toBe(false);
  });

  it("keeps grades only when said about this activity", () => {
    const card = { activity_id: "a1", activity_name: "Varsity Orchestra", position: "Concertmaster", grades: ["9", "10", "11"] };
    const texts = ["AP Scholar with Distinction — 10th grade", "can you make my orchestra description better? i was concertmaster"];
    expect(trimActivityUpdate(card, {}, texts)).toEqual({ activity_id: "a1", activity_name: "Varsity Orchestra", position: "Concertmaster" });
  });

  it("reads a Spanish 'since'", () => {
    expect(timeSaidFor("Ballet Folklórico", ["hago ballet folklórico como 6 horas a la semana desde 7mo"], [])).toBe(true);
  });
});
