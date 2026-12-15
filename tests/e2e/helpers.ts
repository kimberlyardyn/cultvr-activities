import { expect, type Page } from "@playwright/test";

export const SUPABASE = "http://127.0.0.1:54321";
export const PASSWORD = "right-password";

type Row = Record<string, unknown>;

/** Empty the stand-in database. */
export async function resetDatabase() {
  await fetch(`${SUPABASE}/__reset`, { method: "POST" });
}

/** Every table in the stand-in database. */
export async function databaseRows(table: string): Promise<Row[]> {
  const res = await fetch(`${SUPABASE}/__state`);
  const { tables } = (await res.json()) as { tables: Record<string, Row[]> };
  return tables[table] ?? [];
}

/** Sign in through the real login form. */
export async function signIn(page: Page, email = "student@example.com", password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
}

/** Type in the agent chat instead of talking (headless browsers have no mic). */
export async function preferTyping(page: Page) {
  await page.addInitScript(() => localStorage.setItem("cultvr-agent-input-mode", "text"));
}

/** Fake one agent reply, with the given cards for the student to approve. */
export async function fakeAgentReply(
  page: Page,
  message: string,
  cards: Array<{ tool: string; args: Row; reason?: string }>,
) {
  await page.route("**/api/agent", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      json: {
        message,
        proposedActions: cards.map((card, i) => ({
          id: `test-card-${i}`,
          reason: "From the conversation",
          ...card,
        })),
      },
    });
  });
}

export async function sendChat(page: Page, text: string) {
  const box = page.getByPlaceholder("What is on your mind today?").first();
  await box.fill(text);
  await box.press("Enter");
}

export { expect };

/** How many times a sign-in has been renewed with a refresh token. */
export async function refreshCount(): Promise<number> {
  const res = await fetch(`${SUPABASE}/__state`);
  return ((await res.json()) as { refreshCount: number }).refreshCount;
}
