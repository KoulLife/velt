import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";
import { readDatabaseConfig } from "./src/server/db/config";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { ...readDatabaseConfig(process.env), ssl: false },
});
