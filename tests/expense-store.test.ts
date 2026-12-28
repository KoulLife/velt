import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveBudgetMonth } from "@/server/budget/store";
import { migrateDatabase } from "@/server/db/migrate";
import { createExpense, deleteExpense, updateExpense } from "@/server/expense/store";
import { loadExpensesView, loadHomeView } from "@/server/expense/view";
import { createTestDatabase, type TestDatabaseHandle } from "./_helpers/test-db";

// 한국 시간 2026-12-28 12:00:00
const DEC_28_KST = new Date("2026-12-28T03:00:00Z");

describe("지출 저장, 홈 계산 경계, 기간 분류, 동시성 및 멱등성", () => {
  let dbHandle: TestDatabaseHandle;
  const userId = "user-expense-1";

  beforeAll(async () => {
    dbHandle = await createTestDatabase("expense_store");
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user" CASCADE',
    );
    await dbHandle.database.pool.query(`INSERT INTO "user" (id, name, email) VALUES ($1, '', $2)`, [
      userId,
      "expense1@example.com",
    ]);
  });

  afterAll(async () => {
    await dbHandle?.cleanup();
  });

  it("문서 예시(1,368,000원 / 28일 / 48,857원), 마지막 날(1일), 남은 돈 0원(하루 0원), 음수(null)를 정확히 계산한다", async () => {
    const budget = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      {
        startDay: 25,
        income: 3_500_000,
        fixedCosts: [{ name: "주거", amount: 1_100_000 }],
        saving: 800_000,
        categories: [
          { name: "식비", amount: 600_000 },
          { name: "자기관리", amount: 400_000 },
          { name: "생활", amount: 200_000 },
          { name: "여가", amount: 200_000 },
          { name: "기타", amount: 0 },
        ],
      },
      DEC_28_KST,
    );
    expect(budget.ok).toBe(true);
    if (!budget.ok) return;

    const foodId = budget.view.categories.find((c) => c.name === "식비")!.id!;
    const lifeId = budget.view.categories.find((c) => c.name === "생활")!.id!;

    await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 12_000, category: { id: foodId }, date: "2026-12-28", memo: "점심" },
      DEC_28_KST,
    );
    await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 20_000, category: { id: lifeId }, date: "2026-12-28", memo: "생필품" },
      DEC_28_KST,
    );

    // 1. 문서 예시: 2026-12-25 ~ 2027-01-24 기간의 2026-12-28 -> 남은 날 28일, 하루 48,857원
    const home = await loadHomeView(dbHandle.database, userId, DEC_28_KST);
    expect(home.period).toEqual({ start: "2026-12-25", end: "2027-01-24" });
    expect(home.usage.remaining).toBe(1_368_000);
    expect(home.daysLeft).toBe(28);
    expect(home.dailyAvailable).toBe(48_857);
    expect(home.unallocated).toBe(200_000);

    // 2. 마지막 날(2027-01-24 KST): daysLeft === 1, dailyAvailable === remaining
    const lastDayKst = new Date("2027-01-24T03:00:00Z");
    const lastDayHome = await loadHomeView(dbHandle.database, userId, lastDayKst);
    expect(lastDayHome.daysLeft).toBe(1);
    expect(lastDayHome.dailyAvailable).toBe(1_368_000);

    // 3. 남은 돈이 정확히 0원 -> dailyAvailable === 0
    await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 1_368_000, category: { id: foodId }, date: "2026-12-28", memo: "딱 맞춤" },
      DEC_28_KST,
    );
    const zeroHome = await loadHomeView(dbHandle.database, userId, DEC_28_KST);
    expect(zeroHome.usage.remaining).toBe(0);
    expect(zeroHome.dailyAvailable).toBe(0);

    // 4. 남은 돈이 음수(-1원) -> dailyAvailable === null
    await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 1, category: { id: foodId }, date: "2026-12-28", memo: "1원 초과" },
      DEC_28_KST,
    );
    const overHome = await loadHomeView(dbHandle.database, userId, DEC_28_KST);
    expect(overHome.usage.remaining).toBe(-1);
    expect(overHome.dailyAvailable).toBeNull();
  });

  it("한국 시간 자정 1초 전에는 다음 날이 future_date이고 정각에는 허용된다", async () => {
    const beforeMidnight = new Date("2026-12-27T14:59:59Z"); // KST 2026-12-27 23:59:59
    const atMidnight = new Date("2026-12-27T15:00:00Z"); // KST 2026-12-28 00:00:00

    const resFuture = await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 5_000, category: { name: "식비" }, date: "2026-12-28", memo: "" },
      beforeMidnight,
    );
    expect(resFuture).toEqual({ ok: false, code: "future_date" });

    const resOk = await createExpense(
      dbHandle.database,
      userId,
      randomUUID(),
      { amount: 5_000, category: { name: "식비" }, date: "2026-12-28", memo: "" },
      atMidnight,
    );
    expect(resOk).toEqual({ ok: true });
  });

  it("시작일 25일과 31일에서 첫날, 마지막 날, 전날, 다음 날이 맞는 달에 들어가고 시작일 변경 시 다시 나뉜다", async () => {
    // 시작일 25일: 2026-12 기간은 2026-12-25 ~ 2027-01-24
    const feb2027 = new Date("2027-02-10T03:00:00Z");
    const b25 = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      {
        startDay: 25,
        income: 1_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "식비", amount: 500_000 }],
      },
      DEC_28_KST,
    );
    expect(b25.ok).toBe(true);
    if (!b25.ok) return;
    const foodId = b25.view.categories[0]!.id!;

    for (const [date, memo] of [
      ["2026-12-24", "전날"],
      ["2026-12-25", "첫날"],
      ["2027-01-24", "마지막날"],
      ["2027-01-25", "다음날"],
    ] as const) {
      const r = await createExpense(
        dbHandle.database,
        userId,
        randomUUID(),
        { amount: 1_000, category: { id: foodId }, date, memo },
        feb2027,
      );
      expect(r).toEqual({ ok: true });
    }

    const m11 = await loadExpensesView(dbHandle.database, userId, { month: "2026-11" }, feb2027);
    const m12 = await loadExpensesView(dbHandle.database, userId, { month: "2026-12" }, feb2027);
    const m01 = await loadExpensesView(dbHandle.database, userId, { month: "2027-01" }, feb2027);

    expect(m11.expenses.map((e) => e.memo)).toEqual(["전날"]);
    expect(m12.expenses.map((e) => e.memo)).toEqual(["마지막날", "첫날"]);
    expect(m01.expenses.map((e) => e.memo)).toEqual(["다음날"]);

    // 시작일을 1일로 바꾸면 2026-12-24는 2026-12로, 2027-01-24는 2027-01로 다시 나뉨
    await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2026-12",
      {
        startDay: 1,
        income: 1_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ id: foodId, name: "식비", amount: 500_000 }],
      },
      DEC_28_KST,
    );
    const m12After = await loadExpensesView(dbHandle.database, userId, { month: "2026-12" }, feb2027);
    const m01After = await loadExpensesView(dbHandle.database, userId, { month: "2027-01" }, feb2027);
    expect(m12After.expenses.map((e) => e.memo)).toEqual(["첫날", "전날"]);
    expect(m01After.expenses.map((e) => e.memo)).toEqual(["다음날", "마지막날"]);

    // 시작일 31일: 2027-02 기간은 2027-02-28 ~ 2027-03-30
    const apr2027 = new Date("2027-04-10T03:00:00Z");
    const b31 = await saveBudgetMonth(
      dbHandle.database,
      userId,
      "2027-02",
      {
        startDay: 31,
        income: 1_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ id: foodId, name: "식비", amount: 500_000 }],
      },
      new Date("2027-02-15T03:00:00Z"),
    );
    expect(b31.ok).toBe(true);

    for (const [date, memo] of [
      ["2027-02-27", "31-전날"],
      ["2027-02-28", "31-첫날"],
      ["2027-03-30", "31-마지막날"],
      ["2027-03-31", "31-다음날"],
    ] as const) {
      expect(
        await createExpense(
          dbHandle.database,
          userId,
          randomUUID(),
          { amount: 1_000, category: { id: foodId }, date, memo },
          apr2027,
        ),
      ).toEqual({ ok: true });
    }

    const feb31 = await loadExpensesView(dbHandle.database, userId, { month: "2027-02" }, apr2027);
    const mar31 = await loadExpensesView(dbHandle.database, userId, { month: "2027-03" }, apr2027);
    expect(feb31.period).toEqual({ start: "2027-02-28", end: "2027-03-30" });
    expect(feb31.expenses.map((e) => e.memo)).toEqual(["31-마지막날", "31-첫날"]);
    expect(mar31.expenses.map((e) => e.memo)).toEqual(["31-다음날"]);
  });

  it("같은 날 같은 금액 두 건은 각각 저장되고, 같은 id 동시 요청은 한 건이며, 수정/삭제 후 늦게 온 첫 요청이 덮어쓰거나 되살리지 않는다", async () => {
    const id1 = randomUUID();
    const id2 = randomUUID();
    const input = { amount: 10_000, category: { name: "식비" }, date: "2026-12-28", memo: "커피" };

    // 같은 날 같은 금액, 다른 id 두 건 -> 각각 저장
    expect(await createExpense(dbHandle.database, userId, id1, input, DEC_28_KST)).toEqual({
      ok: true,
    });
    expect(await createExpense(dbHandle.database, userId, id2, input, DEC_28_KST)).toEqual({
      ok: true,
    });

    // 같은 id 동시 요청 5건 -> 1건만 저장
    const dupId = randomUUID();
    const dupResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        createExpense(dbHandle.database, userId, dupId, input, DEC_28_KST),
      ),
    );
    expect(dupResults.every((r) => r.ok)).toBe(true);

    const view = await loadExpensesView(dbHandle.database, userId, { month: "2026-12" }, DEC_28_KST);
    expect(view.expenses).toHaveLength(3);

    // 수정한 뒤 늦게 온 첫 create 요청이 수정된 내용을 덮어쓰지 않음
    expect(
      await updateExpense(
        dbHandle.database,
        userId,
        dupId,
        { ...input, amount: 25_000, memo: "수정됨" },
        DEC_28_KST,
      ),
    ).toEqual({ ok: true });
    expect(await createExpense(dbHandle.database, userId, dupId, input, DEC_28_KST)).toEqual({
      ok: true,
    });

    const afterLateCreate = await loadExpensesView(
      dbHandle.database,
      userId,
      { month: "2026-12" },
      DEC_28_KST,
    );
    const updated = afterLateCreate.expenses.find((e) => e.id === dupId);
    expect(updated?.amount).toBe(25_000);
    expect(updated?.memo).toBe("수정됨");

    // 지운 뒤 늦게 온 첫 create 요청이 되살리지 않음
    expect(await deleteExpense(dbHandle.database, userId, dupId)).toEqual({ ok: true });
    expect(await deleteExpense(dbHandle.database, userId, dupId)).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await createExpense(dbHandle.database, userId, dupId, input, DEC_28_KST)).toEqual({
      ok: true,
    });

    const afterDelete = await loadExpensesView(
      dbHandle.database,
      userId,
      { month: "2026-12" },
      DEC_28_KST,
    );
    expect(afterDelete.expenses.find((e) => e.id === dupId)).toBeUndefined();
    expect(afterDelete.expenses).toHaveLength(2);
  });

  it("이번 달보다 뒤의 달이나 잘못된 달을 고르면 이번 달을 보여준다", async () => {
    for (const month of ["2027-01", "9999-12", "2026-13", "1999-12", "abc"]) {
      const view = await loadExpensesView(dbHandle.database, userId, { month }, DEC_28_KST);
      expect(view.month, month).toBe("2026-12");
    }
    const past = await loadExpensesView(dbHandle.database, userId, { month: "2026-11" }, DEC_28_KST);
    expect(past.month).toBe("2026-11");
  });

  it("기본 항목 동시 첫 사용과 예산 저장이 겹쳐도 항목 중복 없이 모두 성공한다", async () => {
    const results = await Promise.all([
      createExpense(
        dbHandle.database,
        userId,
        randomUUID(),
        { amount: 9_000, category: { name: "식비" }, date: "2026-12-28", memo: "동시1" },
        DEC_28_KST,
      ),
      createExpense(
        dbHandle.database,
        userId,
        randomUUID(),
        { amount: 8_000, category: { name: "식비" }, date: "2026-12-28", memo: "동시2" },
        DEC_28_KST,
      ),
      saveBudgetMonth(
        dbHandle.database,
        userId,
        "2026-12",
        {
          startDay: 1,
          income: 3_000_000,
          fixedCosts: [],
          saving: 0,
          categories: [{ name: "식비", amount: 500_000 }],
        },
        DEC_28_KST,
      ),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);

    const { rows } = await dbHandle.database.pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM category WHERE user_id = $1 AND name = '식비'`,
      [userId],
    );
    expect(rows).toHaveLength(1);
  });
});

describe("표 변경 (0001_budget까지 적용된 DB에 0002_expenses 적용)", () => {
  it("기존 계정과 예산이 있는 0001 DB에 0002 표 변경을 적용해도 기존 데이터가 그대로 유지된다", async () => {
    const handle = await createTestDatabase("expense_mig0002", { migrate: false });
    const tempDir = mkdtempSync(path.join(tmpdir(), "velt-mig0001-"));

    try {
      const migrationsSrc = path.join(process.cwd(), "src/server/db/migrations");
      cpSync(path.join(migrationsSrc, "0000_auth.sql"), path.join(tempDir, "0000_auth.sql"));
      cpSync(path.join(migrationsSrc, "0001_budget.sql"), path.join(tempDir, "0001_budget.sql"));
      const metaDir = path.join(tempDir, "meta");
      cpSync(path.join(migrationsSrc, "meta/0000_snapshot.json"), path.join(metaDir, "0000_snapshot.json"));
      cpSync(path.join(migrationsSrc, "meta/0001_snapshot.json"), path.join(metaDir, "0001_snapshot.json"));
      writeFileSync(
        path.join(metaDir, "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            { idx: 0, version: "7", when: 1798442390362, tag: "0000_auth", breakpoints: true },
            { idx: 1, version: "7", when: 1798446252805, tag: "0001_budget", breakpoints: true },
          ],
        }),
      );

      // 1. 0001까지만 적용하고 기존 계정 + 예산 저장
      const client = new Client({ ...handle.config, connectionTimeoutMillis: 5_000 });
      await client.connect();
      try {
        await migrate(drizzle({ client }), { migrationsFolder: tempDir });
        await client.query(
          `INSERT INTO "user" (id, name, email) VALUES ('u-0001', '', 'u0001@example.com')`,
        );
      } finally {
        await client.end();
      }

      const savedBudget = await saveBudgetMonth(
        handle.database,
        "u-0001",
        "2026-12",
        {
          startDay: 1,
          income: 2_500_000,
          fixedCosts: [{ name: "주거", amount: 500_000 }],
          saving: 500_000,
          categories: [{ name: "식비", amount: 400_000 }],
        },
        DEC_28_KST,
      );
      expect(savedBudget.ok).toBe(true);
      if (!savedBudget.ok) return;
      const foodId = savedBudget.view.categories[0]!.id!;

      // 2. 0002_expenses 마이그레이션 적용
      await migrateDatabase(handle.config);

      // 3. 기존 계정·예산 보존 + 지출 저장 및 홈 조회 확인
      expect(
        await createExpense(
          handle.database,
          "u-0001",
          randomUUID(),
          { amount: 15_000, category: { id: foodId }, date: "2026-12-28", memo: "마이그레이션 후 지출" },
          DEC_28_KST,
        ),
      ).toEqual({ ok: true });

      const home = await loadHomeView(handle.database, "u-0001", DEC_28_KST);
      expect(home.usage.budgetTotal).toBe(400_000);
      expect(home.usage.spentTotal).toBe(15_000);
      expect(home.usage.remaining).toBe(385_000);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      await handle.cleanup();
    }
  });
});
