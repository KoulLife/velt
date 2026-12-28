import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// PC에서는 .env를 읽고, CI에서는 이미 설정된 환경 변수를 씁니다.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
