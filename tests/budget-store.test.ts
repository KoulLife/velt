import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadBudgetView, saveBudgetMonth } from "@/server/budget/store";
import { migrateDatabase } from "@/server/db/migrate";
import type { BudgetInput } from "@/shared/budget";
import { createTestDatabase, type TestDatabaseHandle } from "./_helpers/test-db";

// 한국 시간 2026-12-10 12:00:00 (UTC 2026-12-10 03:00:00)
const DEC_10_KST = new Date("2026-12-10T03:00:00Z");

function sampleInput(overrides: Partial<BudgetInput> = {}): BudgetInput {
  return {
    startDay: 1,
    income: 3_500_000,
    fixedCosts: [
      { name: "주거", amount: 800_000 },
      { name: "통신", amount: 300_000 },
    ],
    saving: 800_000,
    categories: [
      { name: "식비", amount: 600_000 },
      { name: "여가", amount: 200_000 },
    ],
    ...overrides,
  };
}

describe("예산 저장, 복사, 카테고리 수명주기, 동시성 및 롤백", () => {
  let dbHandle: TestDatabaseHandle;
  const userId = "user-budget-1";

  beforeAll(async () => {
    dbHandle = await createTestDatabase("budget_store");
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user" CASCADE',
    );
    await dbHandle.database.pool.query(
      `INSERT INTO "user" (id, name, email) VALUES ($1, '', $2)`,
      [userId, "budget1@example.com"],
    );
  });

  afterAll(async () => {
    await dbHandle?.cleanup();
  });

  it("저장하고 다시 읽으면 저장한 내용 그대로 source: saved로 조회된다", async () => {
    const saved = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput(),
      DEC_10_KST,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    expect(saved.view.source).toBe("saved");
    expect(saved.view.income).toBe(3_500_000);
    expect(saved.view.saving).toBe(800_000);
    expect(saved.view.fixedCosts).toEqual([
      { name: "주거", amount: 800_000 },
      { name: "통신", amount: 300_000 },
    ]);
    expect(saved.view.categories.map(({ name, amount }) => ({ name, amount }))).toEqual([
      { name: "식비", amount: 600_000 },
      { name: "여가", amount: 200_000 },
    ]);
    expect(saved.view.categories.every((c) => typeof c.id === "string")).toBe(true);

    const loaded = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(loaded).toEqual(saved.view);
  });

  it("다음 달 복사, 다음 달 수정 시 이번 달 유지, 이번 달 수정 시 저장된 다음 달 유지", async () => {
    const decRes = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput(),
      DEC_10_KST,
    );
    expect(decRes.ok).toBe(true);
    if (!decRes.ok) return;

    // 2027-01은 저장 전이므로 앞 달 내용을 복사해 보여주고 DB에는 기록하지 않음
    const janCopied = await loadBudgetView(dbHandle.database, userId, "2027-01", DEC_10_KST);
    expect(janCopied.source).toBe("copied");
    expect(janCopied.income).toBe(3_500_000);
    expect(janCopied.categories).toEqual(decRes.view.categories);

    const { rows: monthRows } = await dbHandle.database.pool.query<{ month: string }>(
      `SELECT month FROM budget_month WHERE user_id = $1`,
      [userId],
    );
    expect(monthRows.map((r) => r.month)).toEqual(["2026-12"]);

    // 2027-01 저장 (금액 변경) -> 2026-12는 그대로
    const janSaved = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-01",
      sampleInput({
        income: 4_000_000,
        categories: decRes.view.categories.map((c) => ({
          id: c.id!,
          name: c.name,
          amount: c.amount + 100_000,
        })),
      }),
      DEC_10_KST,
    );
    expect(janSaved.ok).toBe(true);

    const decAfterJanSave = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(decAfterJanSave.income).toBe(3_500_000);
    expect(decAfterJanSave.categories[0]?.amount).toBe(600_000);

    // 2026-12 수정 -> 이미 저장한 2027-01은 그대로
    await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput({ income: 3_000_000 }),
      DEC_10_KST,
    );
    const janAfterDecEdit = await loadBudgetView(dbHandle.database, userId, "2027-01", DEC_10_KST);
    expect(janAfterDecEdit.source).toBe("saved");
    expect(janAfterDecEdit.income).toBe(4_000_000);
    expect(janAfterDecEdit.categories[0]?.amount).toBe(700_000);
  });

  it("지난달과 다다음 달 저장은 not_editable로 거절한다", async () => {
    const prevRes = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-11",
      sampleInput(),
      DEC_10_KST,
    );
    expect(prevRes).toEqual({ ok: false, code: "not_editable" });

    const twoMonthsLaterRes = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-02",
      sampleInput(),
      DEC_10_KST,
    );
    expect(twoMonthsLaterRes).toEqual({ ok: false, code: "not_editable" });
  });

  it("항목 삭제가 다른 달에 영향 없고, 이름 변경은 모든 달에 반영되며, 이름 맞바꾸기·재추가 동일 id·duplicate_name이 동작한다", async () => {
    const dec = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput({
        categories: [
          { name: "식비", amount: 600_000 },
          { name: "여가", amount: 200_000 },
          { name: "교통", amount: 100_000 },
        ],
      }),
      DEC_10_KST,
    );
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;

    const food = dec.view.categories.find((c) => c.name === "식비")!;
    const leisure = dec.view.categories.find((c) => c.name === "여가")!;
    const transit = dec.view.categories.find((c) => c.name === "교통")!;

    // 2027-01에서 '교통' 삭제 -> 2026-12에는 여전히 '교통'이 남아 있음
    const jan = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-01",
      sampleInput({
        categories: [
          { id: food.id!, name: "식비", amount: 650_000 },
          { id: leisure.id!, name: "여가", amount: 250_000 },
        ],
      }),
      DEC_10_KST,
    );
    expect(jan.ok).toBe(true);

    const decAfterDelete = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(decAfterDelete.categories.map((c) => c.name)).toEqual(["식비", "여가", "교통"]);

    // 예전에 뺀 항목('교통') 이름으로 다른 항목('여가') 이름 변경 시 duplicate_name
    const dupRename = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-01",
      sampleInput({
        categories: [
          { id: food.id!, name: "식비", amount: 650_000 },
          { id: leisure.id!, name: "교통", amount: 250_000 },
        ],
      }),
      DEC_10_KST,
    );
    expect(dupRename).toEqual({ ok: false, code: "duplicate_name" });

    // 이름 맞바꾸기 ('식비' <-> '여가') -> 모든 달에 반영
    const swapped = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-01",
      sampleInput({
        categories: [
          { id: food.id!, name: "여가", amount: 650_000 },
          { id: leisure.id!, name: "식비", amount: 250_000 },
        ],
      }),
      DEC_10_KST,
    );
    expect(swapped.ok).toBe(true);

    const decAfterSwap = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(decAfterSwap.categories.find((c) => c.id === food.id)?.name).toBe("여가");
    expect(decAfterSwap.categories.find((c) => c.id === leisure.id)?.name).toBe("식비");

    // 뺀 항목('교통')을 id 없이 다시 추가하면 기존 id를 재사용
    const reAdded = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-01",
      sampleInput({
        categories: [
          { id: food.id!, name: "여가", amount: 650_000 },
          { id: leisure.id!, name: "식비", amount: 250_000 },
          { name: "교통", amount: 150_000 },
        ],
      }),
      DEC_10_KST,
    );
    expect(reAdded.ok).toBe(true);
    if (!reAdded.ok) return;
    expect(reAdded.view.categories.find((c) => c.name === "교통")?.id).toBe(transit.id);
  });

  it("처음 저장하면서 시작일을 바꿔 이번 달이 한 달 앞으로 바뀌면 처음 저장한 달의 내용을 가져온다", async () => {
    // 2026-12-10 KST: 저장 전 기본 시작일 1일이므로 이번 달은 2026-12
    const before = await loadBudgetView(dbHandle.database, userId, undefined, DEC_10_KST);
    expect(before.currentMonth).toBe("2026-12");
    expect(before.source).toBe("default");

    // 시작일을 25일로 바꿔 2026-12를 처음 저장 -> 저장 후 이번 달은 2026-11(11.25~12.24)로 변경
    const saved = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput({ startDay: 25, income: 4_200_000 }),
      DEC_10_KST,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.view.month).toBe("2026-12");
    expect(saved.view.currentMonth).toBe("2026-11");

    // 이번 달(2026-11)을 열면 처음 저장한 2026-12의 내용을 가져와 보여줌
    const novView = await loadBudgetView(dbHandle.database, userId, undefined, DEC_10_KST);
    expect(novView.month).toBe("2026-11");
    expect(novView.source).toBe("copied");
    expect(novView.startDay).toBe(25);
    expect(novView.period).toEqual({ start: "2026-11-25", end: "2026-12-24" });
    expect(novView.income).toBe(4_200_000);

    // 편집 불가한 지난달(2026-10)은 뒤의 달을 복사하지 않고 기본 목록(default)을 보여줌
    const octView = await loadBudgetView(dbHandle.database, userId, "2026-10", DEC_10_KST);
    expect(octView.editable).toBe(false);
    expect(octView.source).toBe("default");
    expect(octView.income).toBe(0);
  });

  it("저장 도중 실패하면 트랜잭션이 롤백되어 아무것도 바뀌지 않는다", async () => {
    const initial = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      sampleInput({ income: 3_500_000 }),
      DEC_10_KST,
    );
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    // budget_category 삽입 시 강제 오류를 내는 임시 트리거 생성
    await dbHandle.database.pool.query(`
      CREATE OR REPLACE FUNCTION fail_budget_category_insert() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated_db_failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_budget_category
        BEFORE INSERT ON budget_category
        FOR EACH ROW EXECUTE FUNCTION fail_budget_category_insert();
    `);

    try {
      await expect(
        saveBudgetMonth(
          dbHandle.database,
          userId,
          "2026-12",
          sampleInput({
            income: 9_999_999,
            fixedCosts: [{ name: "변경된고정", amount: 1 }],
            categories: [{ id: initial.view.categories[0]!.id!, name: "변경된식비", amount: 1 }],
          }),
          DEC_10_KST,
        ),
      ).rejects.toThrow();
    } finally {
      await dbHandle.database.pool.query(`
        DROP TRIGGER IF EXISTS trg_fail_budget_category ON budget_category;
        DROP FUNCTION IF EXISTS fail_budget_category_insert();
      `);
    }

    // 이전 상태가 완전히 그대로 남아 있어야 함
    const after = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(after).toEqual(initial.view);
  });

  it("같은 사용자가 동시에 여러 번 저장해도 오류 없이 일관된 상태로 저장된다", async () => {
    const incomes = [1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000];
    const results = await Promise.all(
      incomes.map((income) =>
        saveBudgetMonth(
          dbHandle.database,
          userId,
          "2026-12",
          sampleInput({ income }),
          DEC_10_KST,
        ),
      ),
    );

    expect(results.every((r) => r.ok)).toBe(true);

    const finalView = await loadBudgetView(dbHandle.database, userId, "2026-12", DEC_10_KST);
    expect(incomes).toContain(finalView.income);
    expect(finalView.fixedCosts).toHaveLength(2);
    expect(finalView.categories).toHaveLength(2);
  });
});

describe("표 변경 (0000_auth만 적용된 기존 계정 DB에 0001_budget 적용)", () => {
  it("기존 계정이 들어 있는 0000 DB에 0001 표 변경을 적용해도 계정이 유지되고 예산 기능이 동작한다", async () => {
    const handle = await createTestDatabase("budget_mig0001", { migrate: false });
    const tempDir = mkdtempSync(path.join(tmpdir(), "velt-mig0000-"));

    try {
      // 0000_auth만 담긴 임시 마이그레이션 폴더 구성
      const migrationsSrc = path.join(process.cwd(), "src/server/db/migrations");
      cpSync(path.join(migrationsSrc, "0000_auth.sql"), path.join(tempDir, "0000_auth.sql"));
      const metaDir = path.join(tempDir, "meta");
      cpSync(path.join(migrationsSrc, "meta/0000_snapshot.json"), path.join(metaDir, "0000_snapshot.json"));
      writeFileSync(
        path.join(metaDir, "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            { idx: 0, version: "7", when: 1798442390362, tag: "0000_auth", breakpoints: true },
          ],
        }),
      );

      // 1. 0000_auth만 적용
      const client = new Client({ ...handle.config, connectionTimeoutMillis: 5_000 });
      await client.connect();
      try {
        await migrate(drizzle({ client }), { migrationsFolder: tempDir });
        await client.query(
          `INSERT INTO "user" (id, name, email) VALUES ('legacy-user', '', 'legacy@example.com')`,
        );
      } finally {
        await client.end();
      }

      // 2. 전체 migrateDatabase 실행 (0001_budget 적용)
      await migrateDatabase(handle.config);

      // 3. 기존 계정 보존 + 예산 표 생성 및 저장/조회 확인
      const { rows: users } = await handle.database.pool.query<{ id: string; email: string }>(
        `SELECT id, email FROM "user" WHERE id = 'legacy-user'`,
      );
      expect(users).toEqual([{ id: "legacy-user", email: "legacy@example.com" }]);

      const saved = await saveBudgetMonth(
        handle.database,
        "legacy-user",
        "2026-12",
        sampleInput(),
        DEC_10_KST,
      );
      expect(saved.ok).toBe(true);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      await handle.cleanup();
    }
  });
});
