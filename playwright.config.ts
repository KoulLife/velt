import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const PORT = 3210;
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;
const hasBuild = existsSync(path.join(process.cwd(), ".next", "BUILD_ID"));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    channel: "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: hasBuild
      ? `npx next start -H 127.0.0.1 -p ${PORT}`
      : `npx next dev -H 127.0.0.1 -p ${PORT}`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
