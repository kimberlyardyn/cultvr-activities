import { expect, test, type BrowserContext } from "@playwright/test";

import { refreshCount, resetDatabase, signIn } from "./helpers";

// Supabase keeps the sign-in in a cookie: "base64-" + the session as JSON,
// split into .0, .1, ... cookies when it's long.
const COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

type Session = { access_token: string; refresh_token: string; expires_at: number };

async function readSession(context: BrowserContext): Promise<Session> {
  const parts = (await context.cookies())
    .filter((c) => COOKIE.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const value = parts.map((c) => c.value).join("");
  return JSON.parse(Buffer.from(value.replace(/^base64-/, ""), "base64url").toString());
}

/** Make the saved sign-in look an hour old (its access token has run out). */
async function expireSession(context: BrowserContext) {
  const cookies = (await context.cookies()).filter((c) => COOKIE.test(c.name));
  const session = await readSession(context);
  const past = Math.floor(Date.now() / 1000) - 60;
  const [header, payload, signature] = session.access_token.split(".");
  const claims = { ...JSON.parse(Buffer.from(payload, "base64url").toString()), exp: past };
  const expired = {
    ...session,
    expires_at: past,
    access_token: [header, Buffer.from(JSON.stringify(claims)).toString("base64url"), signature].join("."),
  };
  await context.clearCookies();
  const base = cookies[0];
  await context.addCookies([
    {
      ...base,
      name: base.name.replace(/\.\d+$/, ""),
      value: `base64-${Buffer.from(JSON.stringify(expired)).toString("base64url")}`,
    },
  ]);
}

test.beforeEach(resetDatabase);

test("an expired sign-in is renewed and saved, so the student stays signed in", async ({ page, context }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard/);
  const before = await readSession(context);

  await expireSession(context);
  await page.goto("/dashboard?tab=goals");
  await expect(page).toHaveURL(/\/dashboard/);

  // The renewed sign-in was saved in the browser, not just used once.
  const after = await readSession(context);
  expect(after.refresh_token).not.toBe(before.refresh_token);
  expect(after.expires_at).toBeGreaterThan(Date.now() / 1000);
  const renewals = await refreshCount();

  // Later visits use the saved sign-in: no more renewals, still signed in.
  await page.goto("/dashboard?tab=activities");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/dashboard?tab=agent");
  await expect(page).toHaveURL(/\/dashboard/);
  expect(await refreshCount()).toBe(renewals);
});
