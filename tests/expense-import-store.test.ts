import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveBudgetMonth } from "@/server/budget/store";
import { checkImport, importExpenses } from "@/server/expense/import";
import { createExpense, deleteExpense, updateExpense } from "@/server/expense/store";
import { loadExpensesView } from "@/server/expense/view";
import { IMPORT_BATCH_SIZE } from "@/shared/expense-import";
import { createTestDatabase, type TestDatabaseHandle } from "./_helpers/test-db";

const DEC_30_KST = new Date("2026-12-30T03:00:00Z");

describe("CSV 지출 확인 및 일괄 저장 (expense-import store)", () => {
  let dbHandle: TestDatabaseHandle;
  const userA = "user-csv-a";
  const userB = "user-csv-b";

  beforeAll(async () => {
    dbHandle = await createTestDatabase("expense_import_store");
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user" CASCADE',
    );
    await dbHandle.database.pool.query(
      `INSERT INTO "user" (id, name, email) VALUES ($1, '', $2), ($3, '', $4)`,
      [userA, "csv-a@example.com", userB, "csv-b@example.com"],
    );
  });

  afterAll(async () => {
    await dbHandle?.cleanup();
  });

  it("checkImport는 DB에 저장하지 않고, 다른 사용자의 지출·항목이 나오지 않으며, 같은 내용의 가장 최근 항목을 추천한다", async () => {
    // userA: 같은 내용('스타벅스')으로 12-10 '여가', 12-20 '식비' 기록 -> 가장 최근 '식비' 추천
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 5_000, category: { name: "여가" }, date: "2026-12-10", memo: "스타벅스" },
      DEC_30_KST,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 6_000, category: { name: "식비" }, date: "2026-12-20", memo: "스타벅스" },
      DEC_30_KST,
    );

    // userB: 같은 날짜·금액과 고유 내용 지출 -> userA checkImport에 나오면 안 됨
    await createExpense(
      dbHandle.database,
      userB,
      randomUUID(),
      { amount: 9_900, category: { name: "생활" }, date: "2026-12-25", memo: "B전용상점" },
      DEC_30_KST,
    );

    const beforeCount = await dbHandle.database.pool.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM expense`,
    );

    const res = await checkImport(
      dbHandle.database,
      userA,
      [
        { date: "2026-12-20", amount: 6_000, memo: "스타벅스" },
        { date: "2026-12-25", amount: 9_900, memo: "B전용상점" },
      ],
      DEC_30_KST,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // DB 행 수 불변 (저장하지 않음)
    const afterCount = await dbHandle.database.pool.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM expense`,
    );
    expect(afterCount.rows[0]?.c).toBe(beforeCount.rows[0]?.c);

    // userA 것만 매칭, userB 것 미노출
    expect(res.existing).toEqual([{ date: "2026-12-20", amount: 6_000, memo: "스타벅스", count: 1 }]);
    expect(res.hints).toHaveLength(1);
    expect(res.hints[0]?.memo).toBe("스타벅스");
    expect(res.hints[0]?.category.name).toBe("식비");
  });

  it("남의 항목 id가 하나라도 섞이면 전부 저장되지 않는다", async () => {
    const bBudget = await saveBudgetMonth(
      dbHandle.database,
      userB,
      "2026-12",
      {
        startDay: 1,
        income: 1_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "B항목", amount: 200_000 }],
      },
      DEC_30_KST,
    );
    expect(bBudget.ok).toBe(true);
    if (!bBudget.ok) return;
    const bobCatId = bBudget.view.categories[0]!.id!;

    const res = await importExpenses(
      dbHandle.database,
      userA,
      [
        { id: randomUUID(), amount: 5_000, category: { name: "식비" }, date: "2026-12-20", memo: "정상1" },
        { id: randomUUID(), amount: 7_000, category: { id: bobCatId }, date: "2026-12-21", memo: "남의항목" },
      ],
      DEC_30_KST,
    );
    expect(res).toEqual({ ok: false, code: "invalid_input" });

    const viewA = await loadExpensesView(dbHandle.database, userA, { month: "2026-12" }, DEC_30_KST);
    expect(viewA.expenses).toHaveLength(0);
  });

  it("같은 id 재전송·동시 요청·요청 내 중복 id, 수정/삭제 후 재전송 시 되돌아가지 않음", async () => {
    const id1 = randomUUID();
    const id2 = randomUUID();

    // 요청 안에 대소문자가 다른 같은 id가 두 번 -> 처음 것 1건만 저장
    const intraDup = await importExpenses(
      dbHandle.database,
      userA,
      [
        { id: id1.toLowerCase(), amount: 10_000, category: { name: "식비" }, date: "2026-12-20", memo: "첫번째" },
        { id: id1.toUpperCase(), amount: 99_000, category: { name: "식비" }, date: "2026-12-20", memo: "두번째" },
      ],
      DEC_30_KST,
    );
    expect(intraDup).toEqual({ ok: true, saved: 1 });

    // 같은 id 재전송 -> saved: 0
    expect(
      await importExpenses(
        dbHandle.database,
        userA,
        [{ id: id1, amount: 10_000, category: { name: "식비" }, date: "2026-12-20", memo: "첫번째" }],
        DEC_30_KST,
      ),
    ).toEqual({ ok: true, saved: 0 });

    // 동시 요청 5건 -> 총 saved 합계 === 1
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        importExpenses(
          dbHandle.database,
          userA,
          [{ id: id2, amount: 15_000, category: { name: "여가" }, date: "2026-12-21", memo: "동시" }],
          DEC_30_KST,
        ),
      ),
    );
    expect(concurrent.every((r) => r.ok)).toBe(true);
    const totalSaved = concurrent.reduce((sum, r) => sum + (r.ok ? r.saved : 0), 0);
    expect(totalSaved).toBe(1);

    // id1 수정 후 원래 값으로 다시 import -> 수정된 값 유지
    await updateExpense(
      dbHandle.database,
      userA,
      id1,
      { amount: 22_000, category: { name: "식비" }, date: "2026-12-20", memo: "수정됨" },
      DEC_30_KST,
    );
    expect(
      await importExpenses(
        dbHandle.database,
        userA,
        [{ id: id1, amount: 10_000, category: { name: "식비" }, date: "2026-12-20", memo: "첫번째" }],
        DEC_30_KST,
      ),
    ).toEqual({ ok: true, saved: 0 });

    // id2 삭제 후 다시 import -> 되살아나지 않음
    await deleteExpense(dbHandle.database, userA, id2);
    expect(
      await importExpenses(
        dbHandle.database,
        userA,
        [{ id: id2, amount: 15_000, category: { name: "여가" }, date: "2026-12-21", memo: "동시" }],
        DEC_30_KST,
      ),
    ).toEqual({ ok: true, saved: 0 });

    const view = await loadExpensesView(dbHandle.database, userA, { month: "2026-12" }, DEC_30_KST);
    expect(view.expenses).toHaveLength(1);
    expect(view.expenses[0]).toMatchObject({ id: id1, amount: 22_000, memo: "수정됨" });
  });

  it("0건, 1,000건은 통과하고 1,001건은 invalid_input으로 거절한다", async () => {
    expect(await importExpenses(dbHandle.database, userA, [], DEC_30_KST)).toEqual({
      ok: true,
      saved: 0,
    });

    const items1000 = Array.from({ length: IMPORT_BATCH_SIZE }, (_, i) => ({
      id: randomUUID(),
      amount: 1_000 + i,
      category: { name: "식비" },
      date: "2026-12-20",
      memo: `건${i}`,
    }));
    expect(await importExpenses(dbHandle.database, userA, items1000, DEC_30_KST)).toEqual({
      ok: true,
      saved: IMPORT_BATCH_SIZE,
    });

    const items1001 = [
      ...items1000,
      {
        id: randomUUID(),
        amount: 500,
        category: { name: "식비" },
        date: "2026-12-20",
        memo: "초과",
      },
    ];
    expect(await importExpenses(dbHandle.database, userA, items1001, DEC_30_KST)).toEqual({
      ok: false,
      code: "invalid_input",
    });
  });
});
