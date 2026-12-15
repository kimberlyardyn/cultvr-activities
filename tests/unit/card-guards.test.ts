import { describe, expect, it } from "vitest";

import {
  asksToSave,
  claimsCard,
  duplicateOf,
  mentionsFocus,
  mentionsTime,
  sameAsProfile,
  savedItems,
  saysDone,
  sharesAboutSelf,
  similarTitles,
  tidyCardArgs,
} from "@/lib/agent/card-guards";

describe("claimsCard: the reply says a card is ready", () => {
  it.each([
    "I put a card below for you to approve.",
    "I've put the basics into a profile card below.",
    "If you want, I can draft the activity card.",
    "If you want, I can save your interests now in one quick profile update card.",
    "One quick detail I still need before I make the card: weeks?",
    "If you want, I can turn it into a polished activities entry right here.",
  ])("%s", (reply) => expect(claimsCard(reply)).toBe(true));

  it.each(["What do you like most about band?", "Nice, 9th grade. What school do you go to?"])(
    "not: %s",
    (reply) => expect(claimsCard(reply)).toBe(false),
  );
});

describe("asksToSave and saysDone", () => {
  it("spots a save request, but not a later one", () => {
    expect(asksToSave("yeah save that pls")).toBe(true);
    expect(asksToSave("maybe save it for later")).toBe(false);
  });
  it("only counts a task as done when the student says so", () => {
    expect(saysDone("I sent the email to Ms Ortiz")).toBe(true);
    expect(saysDone("finished it last night")).toBe(true);
    expect(saysDone("yeah save both pls. and can you do deadlines next?")).toBe(false);
  });
});

describe("what the student said", () => {
  it("mentionsTime needs a start or a date, not just their grade", () => {
    expect(mentionsTime("varsity since 9th grade")).toBe(true);
    expect(mentionsTime("started summer after 10th")).toBe(true);
    expect(mentionsTime("I'm in 10th grade")).toBe(false);
    expect(mentionsTime("every weekend, maybe 3-4 hrs")).toBe(false);
  });
  it("mentionsFocus", () => {
    expect(mentionsFocus(["I'm mostly focused on college apps"])).toBe(true);
    expect(mentionsFocus(["9th grade at Roosevelt"])).toBe(false);
  });
  it("sharesAboutSelf", () => {
    expect(sharesAboutSelf("i'm into cars and fixing stuff, and i like auto shop and math")).toBe(true);
    expect(sharesAboutSelf("i watch my little sister after school")).toBe(true);
    expect(sharesAboutSelf("i like that idea")).toBe(false);
    expect(sharesAboutSelf("i have one award too, unless you want me to add hobbies")).toBe(false);
  });
});

describe("profile and card details", () => {
  it("sameAsProfile ignores case and punctuation, and treats an empty card as nothing new", () => {
    expect(sameAsProfile({ grade_level: "9th grade", location: "Fresno, CA" }, { grade_level: "9th Grade", location: "Fresno CA" })).toBe(true);
    expect(sameAsProfile({ grade_level: "9th grade", interests: "band" }, { grade_level: "9th grade" })).toBe(false);
    expect(sameAsProfile({ reason: "x" }, {})).toBe(true);
  });
  it("tidyCardArgs drops a focus or dates the student never gave", () => {
    const profile = tidyCardArgs("update_profile", { grade_level: "9", current_priority: "x" }, { focusSaid: false, timeSaid: false });
    expect(profile).toEqual({ grade_level: "9" });
    const kept = tidyCardArgs("update_profile", { current_priority: "x" }, { focusSaid: true, timeSaid: false });
    expect(kept).toEqual({ current_priority: "x" });
    const activity = tidyCardArgs("create_activity", { name: "Band", start_date: "2026-01", end_date: "" }, { focusSaid: false, timeSaid: false });
    expect(activity).toEqual({ name: "Band" });
  });
});

describe("duplicates", () => {
  const messages = [
    { role: "user", content: "save it" },
    { role: "user", content: "(I approved these and they're saved: Activity added: Varsity Soccer; Note saved: Summer programs)" },
  ];
  it("reads what was saved in the conversation", () => {
    expect(savedItems(messages)).toEqual([
      { tool: "create_activity", title: "Varsity Soccer" },
      { tool: "create_note", title: "Summer programs" },
    ]);
  });
  it("finds a repeat of something saved or already on screen", () => {
    const saved = savedItems(messages);
    expect(duplicateOf("create_activity", { name: "Varsity soccer" }, saved, [])).toBe("saved");
    expect(duplicateOf("create_task", { title: "Email Ms. Ortiz" }, saved, [{ tool: "create_task", args: { title: "Email Ms Ortiz" } }])).toBe("pending");
    expect(duplicateOf("create_activity", { name: "Robotics Club" }, saved, [])).toBeNull();
  });
  it("similarTitles allows small wording changes", () => {
    expect(similarTitles("Compare 3 programs", "Compare the 3 programs")).toBe(true);
    expect(similarTitles("Varsity Soccer", "Robotics Club")).toBe(false);
  });
});
