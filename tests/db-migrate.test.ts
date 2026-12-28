import { afterEach, describe, expect, it } from "vitest";
import { migrateDatabase } from "@/server/db/migrate";
import {
  assertTestDatabaseName,
  createTestDatabase,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

const EXPECTED_TABLES = [
  "user",
  "session",
  "account",
  "verification",
  "rate_limit",
  "login_lock",
];

describe("migrateDatabase", () => {
  const handles: TestDatabaseHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      const handle = handles.pop();
      if (handle) await handle.cleanup();
    }
  });

  it("테스트 안전장치가 velt_test_로 시작하지 않는 데이터베이스 이름을 거절한다", () => {
    expect(() => assertTestDatabaseName("velt")).toThrowError("안전장치");
    expect(() => assertTestDatabaseName("postgres")).toThrowError("안전장치");
    expect(() => assertTestDatabaseName("velt_prod")).toThrowError("안전장치");
  });

  it("빈 데이터베이스에 표를 생성하고 두 번 실행해도 오류가 없다", async () => {
    const handle = await createTestDatabase("migrate_twice", { migrate: false });
    handles.push(handle);

    await migrateDatabase(handle.config);
    await migrateDatabase(handle.config);

    const { rows } = await handle.database.pool.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public'",
    );
    const tableNames = rows.map((row) => row.tablename);

    for (const table of EXPECTED_TABLES) {
      expect(tableNames).toContain(table);
    }
  });

  it("빈 데이터베이스에서 동시에 여러 번 실행해도 잠금으로 안전하게 완료된다", async () => {
    const handle = await createTestDatabase("migrate_concurrent", { migrate: false });
    handles.push(handle);

    await Promise.all([
      migrateDatabase(handle.config),
      migrateDatabase(handle.config),
      migrateDatabase(handle.config),
    ]);

    const { rows } = await handle.database.pool.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public'",
    );
    const tableNames = rows.map((row) => row.tablename);

    for (const table of EXPECTED_TABLES) {
      expect(tableNames).toContain(table);
    }
  });
});
