import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { createDatabase, type Database } from "@/server/db/client";
import { readDatabaseConfig, type DatabaseConfig } from "@/server/db/config";
import { migrateDatabase } from "@/server/db/migrate";

export const TEST_AUTH_SECRET = "velt-test-secret-key-at-least-32-chars-0123456789";
export const TEST_AUTH_ORIGIN = "http://127.0.0.1:3000";

type GlobalWithVeltDb = typeof globalThis & { veltDatabase?: Database };

/**
 * 실제 velt 데이터베이스를 건드리지 않기 위한 안전장치입니다.
 * 이름이 velt_test_로 시작하는 테스트 전용 데이터베이스만 허용합니다.
 */
export function assertTestDatabaseName(database: string): void {
  if (!/^velt_test_[a-z0-9_]+$/.test(database)) {
    throw new Error(
      `안전장치: 테스트 전용 데이터베이스 이름(velt_test_*)만 사용할 수 있습니다. 받은 이름: ${database}`,
    );
  }
}

export function generateTestDatabaseName(tag: string): string {
  const safeTag = tag.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "db";
  const suffix = randomBytes(4).toString("hex");
  const name = `velt_test_${safeTag}_${process.pid}_${suffix}`;
  assertTestDatabaseName(name);
  return name;
}

function getBasePostgresConfig(): DatabaseConfig {
  const base = readDatabaseConfig(process.env);
  return { ...base, database: "postgres" };
}

export type TestDatabaseHandle = {
  name: string;
  config: DatabaseConfig;
  database: Database;
  cleanup: () => Promise<void>;
};

export async function createTestDatabase(
  tag: string,
  options: { migrate?: boolean } = {},
): Promise<TestDatabaseHandle> {
  const name = generateTestDatabaseName(tag);
  assertTestDatabaseName(name);

  const base = getBasePostgresConfig();
  const admin = new Client({ ...base, connectionTimeoutMillis: 5_000 });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  const config: DatabaseConfig = { ...base, database: name };
  let database: Database | undefined;

  try {
    if (options.migrate !== false) {
      await migrateDatabase(config);
    }
    database = createDatabase(config);
  } catch (error) {
    if (database) await database.pool.end().catch(() => {});
    await dropTestDatabase(name).catch(() => {});
    throw error;
  }

  let cleaned = false;
  return {
    name,
    config,
    database,
    cleanup: async () => {
      if (cleaned) return;
      cleaned = true;
      await database.pool.end().catch(() => {});
      await dropTestDatabase(name);
    },
  };
}

export async function dropTestDatabase(name: string): Promise<void> {
  assertTestDatabaseName(name);
  const base = getBasePostgresConfig();
  const admin = new Client({ ...base, connectionTimeoutMillis: 5_000 });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

export type AuthEnvRestore = () => void;

export function bindTestAuthContext(
  database: Database,
  overrides: { secret?: string; url?: string } = {},
): AuthEnvRestore {
  const store = globalThis as GlobalWithVeltDb;
  const prevDb = store.veltDatabase;
  const prevSecret = process.env.BETTER_AUTH_SECRET;
  const prevUrl = process.env.BETTER_AUTH_URL;

  store.veltDatabase = database;
  process.env.BETTER_AUTH_SECRET = overrides.secret ?? TEST_AUTH_SECRET;
  process.env.BETTER_AUTH_URL = overrides.url ?? TEST_AUTH_ORIGIN;

  return () => {
    store.veltDatabase = prevDb;
    if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = prevSecret;
    if (prevUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = prevUrl;
  };
}

export function makeAuthRequest(
  path: string,
  body: unknown,
  options: {
    origin?: string | null;
    cookie?: string;
    headers?: Record<string, string>;
    rawBody?: string;
  } = {},
): Request {
  const origin = options.origin === undefined ? TEST_AUTH_ORIGIN : options.origin;
  const headers = new Headers({ "content-type": "application/json", ...options.headers });
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie) headers.set("cookie", options.cookie);

  return new Request(`${TEST_AUTH_ORIGIN}/api/auth/${path}`, {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

export function extractCookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .filter(Boolean)
    .join("; ");
}
