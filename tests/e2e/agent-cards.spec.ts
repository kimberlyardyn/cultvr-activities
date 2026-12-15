import { expect, test } from "@playwright/test";

import { databaseRows, fakeAgentReply, preferTyping, resetDatabase, sendChat, signIn } from "./helpers";

test.beforeEach(async ({ page }) => {
  await resetDatabase();
  await preferTyping(page);
});

test("profile setup: approving the profile card saves it", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/dashboard?tab=agent");

  await page.getByRole("button", { name: /Talk it through with me/ }).first().click();
  await fakeAgentReply(page, "Nice to meet you! I put your basics in a card below.", [
    {
      tool: "update_profile",
      args: { grade_level: "9th grade", school_name: "Roosevelt High School", location: "Fresno, CA" },
    },
  ]);
  await sendChat(page, "I'm in 9th grade at Roosevelt High School in Fresno");

  await expect(page.getByText("I put your basics in a card below.")).toBeVisible();
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/Profile details saved/).first()).toBeVisible();

  const [profile] = await databaseRows("student_admissions_profiles");
  expect(profile).toMatchObject({
    grade_level: "9th grade",
    school_name: "Roosevelt High School",
    location: "Fresno, CA",
  });
});

test("saving an activity card adds it to the student's activities", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/dashboard?tab=agent");
  await page.getByRole("button", { name: "Skip for now" }).first().click();

  await fakeAgentReply(page, "Here's a card for Varsity Soccer.", [
    {
      tool: "create_activity",
      args: {
        name: "Varsity Soccer",
        category: "Athletics: Club",
        position: "Midfielder",
        description: "Started every game; led warm-ups for the team.",
        hours_per_week: 8,
        weeks_per_year: 20,
      },
    },
  ]);
  await sendChat(page, "I play varsity soccer, about 8 hours a week");

  await expect(page.getByText("Here's a card for Varsity Soccer.")).toBeVisible();
  await page.getByRole("button", { name: "Add activity" }).click();
  await expect(page.getByText(/Activity added: Varsity Soccer/).first()).toBeVisible();

  const activities = await databaseRows("activities");
  expect(activities).toHaveLength(1);
  expect(activities[0]).toMatchObject({ name: "Varsity Soccer", hours_per_week: 8 });
});

test("dismissing a card saves nothing", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/dashboard?tab=agent");
  await page.getByRole("button", { name: "Skip for now" }).first().click();

  await fakeAgentReply(page, "Want me to add Robotics Club?", [
    { tool: "create_activity", args: { name: "Robotics Club" } },
  ]);
  await sendChat(page, "I'm also in robotics club");
  await expect(page.getByRole("button", { name: "Add activity" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("button", { name: "Add activity" })).toHaveCount(0);

  expect(await databaseRows("activities")).toHaveLength(0);
});
