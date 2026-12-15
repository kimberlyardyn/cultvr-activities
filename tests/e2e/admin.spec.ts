import { expect, test } from "@playwright/test";

import { fakeAgentReply, preferTyping, resetDatabase, sendChat, signIn } from "./helpers";

test.beforeEach(resetDatabase);

test("students can't open the admin page", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(404);
  await expect(page.getByText("Student progress")).toHaveCount(0);
});

test("the admin page shows each student's progress", async ({ page, context }) => {
  // A student signs up and saves their basics.
  await preferTyping(page);
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/dashboard?tab=agent");
  await page.getByRole("button", { name: /Talk it through with me/ }).first().click();
  await fakeAgentReply(page, "Got it.", [
    { tool: "update_profile", args: { grade_level: "11th grade", school_name: "Lincoln High", location: "Austin, TX" } },
  ]);
  await sendChat(page, "11th grade at Lincoln High in Austin");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/Profile details saved/).first()).toBeVisible();

  // The admin sees them.
  await context.clearCookies();
  await signIn(page, "admin@example.com");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Student progress" })).toBeVisible();
  const row = page.getByRole("row", { name: /student@example\.com/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Done");
  // The admin's own account isn't counted as a student.
  await expect(page.getByRole("row", { name: /admin@example\.com/ })).toHaveCount(0);
});
