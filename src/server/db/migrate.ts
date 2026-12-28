import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import type { DatabaseConfig } from "./config";

const LOCK_ID = 8358_2026;

/** 아직 적용하지 않은 표 변경만 적용합니다. 이미 최신이면 아무것도 바꾸지 않습니다. */
export async function migrateDatabase(config: DatabaseConfig): Promise<void> {
  const client = new Client({ ...config, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    // 서버 두 개가 동시에 켜져도 한쪽씩 적용합니다. 잠금은 연결을 닫으면 풀립니다.
    await client.query("select pg_advisory_lock($1)", [LOCK_ID]);
    await migrate(drizzle({ client }), {
      migrationsFolder: path.join(/* turbopackIgnore: true */ process.cwd(), "src/server/db/migrations"),
    });
  } finally {
    await client.end();
  }
}
