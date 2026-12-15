import { defineConfig, devices } from "@playwright/test";

// Browser tests for the key flows (sign in, profile setup, saving a card).
// They run the real app against a stand-in Supabase (tests/e2e/mock-supabase.mjs),
// so they never touch the live database, and with no OpenAI key: the agent's
// replies are faked in each test.
const APP_PORT = 3100;
const SUPABASE_PORT = 54321;

const appEnv = {
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${SUPABASE_PORT}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${APP_PORT}`,
  NEXT_PUBLIC_GA_ID: "",
  OPENAI_API_KEY: "",
  RESEND_API_KEY: "",
  ADMIN_EMAILS: "admin@example.com",
};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: "off",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "node tests/e2e/mock-supabase.mjs",
      url: `http://127.0.0.1:${SUPABASE_PORT}/__state`,
      env: { MOCK_SUPABASE_PORT: String(SUPABASE_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // A production build, so the tests see what students see.
      command: `pnpm exec next build && pnpm exec next start -p ${APP_PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${APP_PORT}/login`,
      env: appEnv,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
