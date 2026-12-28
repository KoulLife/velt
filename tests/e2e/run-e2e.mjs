import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

if (existsSync(".env")) process.loadEnvFile(".env");

const E2E_PORT = 3210;
const E2E_URL = `http://127.0.0.1:${E2E_PORT}`;
const E2E_SECRET = "velt-e2e-test-secret-key-at-least-32-chars-9876543210";

function assertTestDatabaseName(database) {
  if (!/^velt_test_[a-z0-9_]+$/.test(database)) {
    throw new Error(
      `안전장치: E2E 테스트 전용 데이터베이스 이름(velt_test_*)이 아닙니다: ${database}`,
    );
  }
}

function getPostgresConnection(database) {
  const host = process.env.POSTGRES_HOST?.trim();
  const port = Number(process.env.POSTGRES_PORT);
  const user = process.env.POSTGRES_USER?.trim();
  const password = process.env.POSTGRES_PASSWORD?.trim();
  if (!host || !Number.isInteger(port) || !user || !password) {
    throw new Error("E2E 실행에 필요한 PostgreSQL 환경 변수가 없습니다.");
  }
  return { host, port, user, password, database, connectionTimeoutMillis: 5_000 };
}

async function createAndMigrate(dbName) {
  assertTestDatabaseName(dbName);
  const admin = new Client(getPostgresConnection("postgres"));
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  const client = new Client(getPostgresConnection(dbName));
  await client.connect();
  try {
    await migrate(drizzle({ client }), {
      migrationsFolder: path.join(process.cwd(), "src/server/db/migrations"),
    });
  } finally {
    await client.end();
  }
}

async function dropDatabase(dbName) {
  assertTestDatabaseName(dbName);
  const admin = new Client(getPostgresConnection("postgres"));
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

function runPlaywright(env, extraArgs) {
  return new Promise((resolve, reject) => {
    const cliPath = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
    const child = spawn(process.execPath, [cliPath, "test", ...extraArgs], {
      stdio: "inherit",
      env,
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) resolve(1);
      else resolve(code ?? 1);
    });
  });
}

async function main() {
  const dbName = `velt_test_e2e_${process.pid}_${randomBytes(4).toString("hex")}`;
  assertTestDatabaseName(dbName);

  await createAndMigrate(dbName);
  try {
    const exitCode = await runPlaywright(
      {
        ...process.env,
        POSTGRES_DB: dbName,
        BETTER_AUTH_SECRET: E2E_SECRET,
        BETTER_AUTH_URL: E2E_URL,
        E2E_BASE_URL: E2E_URL,
      },
      process.argv.slice(2),
    );
    process.exitCode = exitCode;
  } finally {
    await dropDatabase(dbName);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
