import { expect, test } from "@playwright/test";

import { resetDatabase, signIn } from "./helpers";

test.beforeEach(resetDatabase);

test("a wrong password shows a clear message", async ({ page }) => {
  await signIn(page, "student@example.com", "not-the-password");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText(/Wrong email or password/)).toBeVisible();
});

test("the right password opens the workspace", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByText("Let's set up your profile first").first()).toBeVisible();
});

test("the workspace sends signed-out visitors to sign in", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});

test("a missing page shows a friendly 404", async ({ page }) => {
  const res = await page.goto("/this-page-does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.getByText("We couldn't find that page")).toBeVisible();
});
