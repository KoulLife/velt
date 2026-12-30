import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveBudgetMonth } from "@/server/budget/store";
import { createExpense, deleteExpense, updateExpense } from "@/server/expense/store";
import { loadHomeView } from "@/server/expense/view";
import { samePointDate, summarizeTrend } from "@/shared/expense-calc";
import { createTestDatabase, type TestDatabaseHandle } from "./_helpers/test-db";

describe("summarizeTrend & samePointDate (지난달 비교 순수 계산)", () => {
  it("문서 예시(248,000 / 280,000 / -32,000, 항목 순서 생활·식비·여가)를 정확히 계산한다", () => {
    const trend = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-10",
        daily: [
          { date: "2026-12-02", amount: 120_000 },
          { date: "2026-12-05", amount: 48_000 },
          { date: "2026-12-09", amount: 80_000 },
        ],
        spent: [
          { id: "c-food", name: "식비", amount: 120_000 },
          { id: "c-life", name: "생활", amount: 48_000 },
          { id: "c-leisure", name: "여가", amount: 80_000 },
        ],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [
          { date: "2026-11-03", amount: 100_000 },
          { date: "2026-11-06", amount: 100_000 },
          { date: "2026-11-10", amount: 80_000 },
          { date: "2026-11-20", amount: 50_000 },
        ],
        spent: [
          { id: "c-food", name: "식비", amount: 100_000 },
          { id: "c-life", name: "생활", amount: 100_000 },
          { id: "c-leisure", name: "여가", amount: 80_000 },
        ],
      },
    );

    expect(trend.current).toHaveLength(10);
    expect(trend.current.at(-1)).toBe(248_000);
    expect(trend.previous).not.toBeNull();
    expect(trend.previous!.samePoint).toBe(280_000);
    expect(trend.previous!.difference).toBe(-32_000);
    expect(trend.previous!.categories).toEqual([
      { id: "c-life", name: "생활", current: 48_000, previous: 100_000, difference: -52_000 },
      { id: "c-food", name: "식비", current: 120_000, previous: 100_000, difference: 20_000 },
      { id: "c-leisure", name: "여가", current: 80_000, previous: 80_000, difference: 0 },
    ]);
  });

  it("지출 없는 날은 전날 금액을 유지하고 첫날 지출이 없으면 0원이며 current 길이는 오늘까지의 날 수다", () => {
    const trend = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-05",
        daily: [
          { date: "2026-12-02", amount: 10_000 },
          { date: "2026-12-04", amount: 25_000 },
        ],
        spent: [{ id: "c1", name: "식비", amount: 35_000 }],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [],
        spent: [],
      },
    );

    expect(trend.current).toEqual([0, 10_000, 10_000, 35_000, 35_000]);
    expect(trend.previous).toBeNull();
  });

  it("첫날·마지막 날·31일째 vs 30일·3월 31일 vs 평년/윤년 2월·지난달이 더 긴 경우 전체 길이를 정확히 계산한다", () => {
    // 첫날 (1일째)
    expect(
      samePointDate("2026-12-01", "2026-12-01", { start: "2026-11-01", end: "2026-11-30" }),
    ).toBe("2026-11-01");

    // 31일째인데 지난달이 30일
    const dec31 = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-31",
        daily: [{ date: "2026-12-31", amount: 50_000 }],
        spent: [{ id: "c1", name: "식비", amount: 50_000 }],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [{ date: "2026-11-30", amount: 30_000 }],
        spent: [{ id: "c1", name: "식비", amount: 30_000 }],
      },
    );
    expect(dec31.current).toHaveLength(31);
    expect(dec31.previous!.cumulative).toHaveLength(30);
    expect(dec31.previous!.samePoint).toBe(30_000);
    expect(dec31.previous!.difference).toBe(20_000);

    // 3월 31일 vs 평년 2월(28일)
    expect(
      samePointDate("2027-03-01", "2027-03-31", { start: "2027-02-01", end: "2027-02-28" }),
    ).toBe("2027-02-28");

    // 3월 31일 vs 윤년 2월(29일)
    expect(
      samePointDate("2028-03-01", "2028-03-31", { start: "2028-02-01", end: "2028-02-29" }),
    ).toBe("2028-02-29");

    // 지난달이 더 긴 경우(2월 28일 vs 1월 31일): previous.cumulative는 전체 31일 길이, samePoint는 28일째까지
    const febVsJan = summarizeTrend(
      {
        start: "2027-02-01",
        today: "2027-02-28",
        daily: [{ date: "2027-02-10", amount: 40_000 }],
        spent: [{ id: "c1", name: "식비", amount: 40_000 }],
      },
      {
        month: "2027-01",
        period: { start: "2027-01-01", end: "2027-01-31" },
        daily: [
          { date: "2027-01-28", amount: 25_000 },
          { date: "2027-01-31", amount: 75_000 },
        ],
        spent: [{ id: "c1", name: "식비", amount: 25_000 }],
      },
    );
    expect(febVsJan.current).toHaveLength(28);
    expect(febVsJan.previous!.cumulative).toHaveLength(31);
    expect(febVsJan.previous!.samePoint).toBe(25_000);
    expect(febVsJan.previous!.cumulative.at(-1)).toBe(100_000);
    expect(febVsJan.previous!.difference).toBe(15_000);
  });

  it("지난달 지출이 같은 시점 뒤에만 있으면 samePoint는 0이고 null이 아니며, 당일 포함·다음 날 제외다", () => {
    // 같은 시점(5일째 = 11-05) 뒤(11-10)에만 지출이 있는 경우
    const onlyLater = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-05",
        daily: [{ date: "2026-12-03", amount: 15_000 }],
        spent: [{ id: "c1", name: "식비", amount: 15_000 }],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [{ date: "2026-11-10", amount: 40_000 }],
        spent: [],
      },
    );
    expect(onlyLater.previous).not.toBeNull();
    expect(onlyLater.previous!.samePoint).toBe(0);
    expect(onlyLater.previous!.difference).toBe(15_000);
    expect(onlyLater.previous!.cumulative[4]).toBe(0);
    expect(onlyLater.previous!.cumulative[9]).toBe(40_000);

    // 같은 날째 당일(11-05) 포함, 다음 날(11-06) 제외
    const boundary = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-05",
        daily: [{ date: "2026-12-05", amount: 20_000 }],
        spent: [{ id: "c1", name: "식비", amount: 20_000 }],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [
          { date: "2026-11-05", amount: 12_000 },
          { date: "2026-11-06", amount: 88_000 },
        ],
        spent: [{ id: "c1", name: "식비", amount: 12_000 }],
      },
    );
    expect(boundary.previous!.samePoint).toBe(12_000);
    expect(boundary.previous!.difference).toBe(8_000);
    expect(boundary.previous!.cumulative[4]).toBe(12_000);
    expect(boundary.previous!.cumulative[5]).toBe(100_000);
  });

  it("이번 달만·지난달만·차이 0원·6개 이상일 때 최대 5개·절댓값 동률 시 이름순을 정확히 정렬한다", () => {
    const trend = summarizeTrend(
      {
        start: "2026-12-01",
        today: "2026-12-10",
        daily: [{ date: "2026-12-01", amount: 100_000 }],
        spent: [
          { id: "c1", name: "이번달만", amount: 30_000 }, // diff +30,000
          { id: "c2", name: "동률나", amount: 20_000 }, // diff +20,000
          { id: "c3", name: "동률가", amount: 10_000 }, // prev 30,000 -> diff -20,000 (abs 20,000)
          { id: "c4", name: "차이영", amount: 5_000 }, // prev 5,000 -> diff 0
          { id: "c5", name: "작은차이", amount: 15_000 }, // prev 10,000 -> diff +5,000
        ],
      },
      {
        month: "2026-11",
        period: { start: "2026-11-01", end: "2026-11-30" },
        daily: [{ date: "2026-11-01", amount: 95_000 }],
        spent: [
          { id: "c6", name: "지난달만", amount: 50_000 }, // diff -50,000
          { id: "c3", name: "동률가", amount: 30_000 },
          { id: "c4", name: "차이영", amount: 5_000 },
          { id: "c5", name: "작은차이", amount: 10_000 },
        ],
      },
    );

    // 총 6개 항목 중 절댓값 큰 순 상위 5개 (차이영 0원은 6위로 제외), 동률(20,000)은 이름순 '동률가' -> '동률나'
    expect(trend.previous!.categories).toEqual([
      { id: "c6", name: "지난달만", current: 0, previous: 50_000, difference: -50_000 },
      { id: "c1", name: "이번달만", current: 30_000, previous: 0, difference: 30_000 },
      { id: "c3", name: "동률가", current: 10_000, previous: 30_000, difference: -20_000 },
      { id: "c2", name: "동률나", current: 20_000, previous: 0, difference: 20_000 },
      { id: "c5", name: "작은차이", current: 15_000, previous: 10_000, difference: 5_000 },
    ]);
  });

  it("합계가 안전한 정수 범위를 넘으면 RangeError를 던진다", () => {
    expect(() =>
      summarizeTrend(
        {
          start: "2026-12-01",
          today: "2026-12-02",
          daily: [
            { date: "2026-12-01", amount: Number.MAX_SAFE_INTEGER },
            { date: "2026-12-02", amount: 1 },
          ],
          spent: [],
        },
        {
          month: "2026-11",
          period: { start: "2026-11-01", end: "2026-11-30" },
          daily: [],
          spent: [],
        },
      ),
    ).toThrow(RangeError);

    expect(() =>
      summarizeTrend(
        {
          start: "2026-12-01",
          today: "2026-12-02",
          daily: [{ date: "2026-12-01", amount: 1_000 }],
          spent: [],
        },
        {
          month: "2026-11",
          period: { start: "2026-11-01", end: "2026-11-30" },
          daily: [
            { date: "2026-11-01", amount: Number.MAX_SAFE_INTEGER },
            { date: "2026-11-02", amount: 1 },
          ],
          spent: [],
        },
      ),
    ).toThrow(RangeError);
  });
});

describe("loadHomeView trend (실제 PostgreSQL 통합 검증)", () => {
  let dbHandle: TestDatabaseHandle;
  const userA = "user-trend-a";
  const userB = "user-trend-b";

  beforeAll(async () => {
    dbHandle = await createTestDatabase("expense_trend");
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user" CASCADE',
    );
    await dbHandle.database.pool.query(
      `INSERT INTO "user" (id, name, email) VALUES ($1, '', $2), ($3, '', $4)`,
      [userA, "trend-a@example.com", userB, "trend-b@example.com"],
    );
  });

  afterAll(async () => {
    await dbHandle?.cleanup();
  });

  it("지난달 기간 전날·다음 날 지출이 섞이지 않고, 예산 없는 항목도 포함되며, current 마지막 값이 usage.spentTotal과 같다", async () => {
    const dec10 = new Date("2026-12-10T03:00:00Z"); // KST 2026-12-10 (10일째)

    // 2026-12 예산에 식비만 넣고, '경조사'는 예산에 없는 항목으로 생성
    const budget = await saveBudgetMonth(
      dbHandle.database,
      userA,
      "2026-12",
      {
        startDay: 1,
        income: 3_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "식비", amount: 500_000 }],
      },
      dec10,
    );
    expect(budget.ok).toBe(true);
    if (!budget.ok) return;
    const foodId = budget.view.categories[0]!.id!;

    const unbudgetedId = randomUUID();
    await dbHandle.database.pool.query(
      `INSERT INTO category (id, user_id, name) VALUES ($1, $2, '경조사')`,
      [unbudgetedId, userA],
    );

    // 2026-10-31 (지난달 첫날의 전날): 섞이면 안 됨
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 999_000, category: { id: foodId }, date: "2026-10-31", memo: "전전달" },
      dec10,
    );
    // 2026-11-10 (지난달 10일째 당일): samePoint 포함
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 30_000, category: { id: foodId }, date: "2026-11-10", memo: "지난달당일" },
      dec10,
    );
    // 2026-11-11 (지난달 11일째 다음 날): samePoint 제외, cumulative에만 포함
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 70_000, category: { id: foodId }, date: "2026-11-11", memo: "지난달다음날" },
      dec10,
    );
    // 2026-12-01 (지난달 마지막 날의 다음 날 = 이번 달 첫날): 이번 달에만 포함
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 15_000, category: { id: foodId }, date: "2026-12-01", memo: "이번달첫날" },
      dec10,
    );
    // 예산 없는 항목 지출
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 50_000, category: { id: unbudgetedId }, date: "2026-12-05", memo: "축의금" },
      dec10,
    );

    const home = await loadHomeView(dbHandle.database, userA, dec10);
    expect(home.usage.spentTotal).toBe(65_000);
    expect(home.trend.current).toHaveLength(10);
    expect(home.trend.current.at(-1)).toBe(home.usage.spentTotal);

    expect(home.trend.previous).not.toBeNull();
    expect(home.trend.previous!.month).toBe("2026-11");
    expect(home.trend.previous!.samePoint).toBe(30_000);
    expect(home.trend.previous!.cumulative).toHaveLength(30);
    expect(home.trend.previous!.cumulative.at(-1)).toBe(100_000);
    expect(home.trend.previous!.difference).toBe(35_000);
    expect(home.trend.previous!.categories).toEqual([
      { id: unbudgetedId, name: "경조사", current: 50_000, previous: 0, difference: 50_000 },
      { id: foodId, name: "식비", current: 15_000, previous: 30_000, difference: -15_000 },
    ]);
  });

  it("시작일 25일, 31일 및 시작일이 중간에 바뀐 경우 지난달 실제 기간으로 비교한다", async () => {
    // 1. 시작일 25일: 2026-11(11.25~12.24), 2026-12(12.25~01.24), 오늘 2026-12-28 (4일째 -> 지난달 11.28까지)
    const dec28 = new Date("2026-12-28T03:00:00Z");
    const b25 = await saveBudgetMonth(
      dbHandle.database,
      userA,
      "2026-12",
      {
        startDay: 25,
        income: 3_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "식비", amount: 500_000 }],
      },
      dec28,
    );
    expect(b25.ok).toBe(true);
    if (!b25.ok) return;
    const foodId = b25.view.categories[0]!.id!;

    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 11_000, category: { id: foodId }, date: "2026-11-28", memo: "4일째" },
      dec28,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 22_000, category: { id: foodId }, date: "2026-11-29", memo: "5일째" },
      dec28,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 30_000, category: { id: foodId }, date: "2026-12-26", memo: "이번달" },
      dec28,
    );

    const home25 = await loadHomeView(dbHandle.database, userA, dec28);
    expect(home25.trend.current).toHaveLength(4);
    expect(home25.trend.previous!.period).toEqual({ start: "2026-11-25", end: "2026-12-24" });
    expect(home25.trend.previous!.cumulative).toHaveLength(30);
    expect(home25.trend.previous!.samePoint).toBe(11_000);
    expect(home25.trend.previous!.difference).toBe(19_000);

    // 2. 시작일이 중간에 바뀐 경우: 2026-10 시작일 10일, 2026-11 시작일 20일 -> 2026-10 기간은 10.10~11.19 (41일)
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category" CASCADE',
    );
    const oct15 = new Date("2026-10-15T03:00:00Z");
    const nov25 = new Date("2026-11-25T03:00:00Z");

    const octBudget = await saveBudgetMonth(
      dbHandle.database,
      userA,
      "2026-10",
      {
        startDay: 10,
        income: 2_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "식비", amount: 500_000 }],
      },
      oct15,
    );
    expect(octBudget.ok).toBe(true);
    if (!octBudget.ok) return;
    const catId = octBudget.view.categories[0]!.id!;

    const novBudget = await saveBudgetMonth(
      dbHandle.database,
      userA,
      "2026-11",
      {
        startDay: 20,
        income: 2_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ id: catId, name: "식비", amount: 500_000 }],
      },
      oct15,
    );
    expect(novBudget.ok).toBe(true);

    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 40_000, category: { id: catId }, date: "2026-11-19", memo: "긴지난달막날" },
      nov25,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 10_000, category: { id: catId }, date: "2026-11-25", memo: "새기간" },
      nov25,
    );

    const homeShifted = await loadHomeView(dbHandle.database, userA, nov25);
    expect(homeShifted.period).toEqual({ start: "2026-11-20", end: "2026-12-19" });
    expect(homeShifted.trend.previous!.period).toEqual({ start: "2026-10-10", end: "2026-11-19" });
    expect(homeShifted.trend.previous!.cumulative).toHaveLength(41);
    expect(homeShifted.trend.previous!.samePoint).toBe(0);
    expect(homeShifted.trend.previous!.cumulative.at(-1)).toBe(40_000);

    // 3. 시작일 31일: 2027-02(02.28~03.30, 31일), 2027-03(03.31~04.29, 30일), 오늘 2027-04-02 (3일째 -> 03.02까지)
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category" CASCADE',
    );
    const apr02 = new Date("2027-04-02T03:00:00Z");
    const b31 = await saveBudgetMonth(
      dbHandle.database,
      userA,
      "2027-03",
      {
        startDay: 31,
        income: 2_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "식비", amount: 500_000 }],
      },
      new Date("2027-03-31T03:00:00Z"),
    );
    expect(b31.ok).toBe(true);
    if (!b31.ok) return;
    const cat31 = b31.view.categories[0]!.id!;

    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 18_000, category: { id: cat31 }, date: "2027-03-02", memo: "3일째당일" },
      apr02,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 90_000, category: { id: cat31 }, date: "2027-03-03", memo: "4일째" },
      apr02,
    );
    await createExpense(
      dbHandle.database,
      userA,
      randomUUID(),
      { amount: 25_000, category: { id: cat31 }, date: "2027-04-01", memo: "이번달" },
      apr02,
    );

    const home31 = await loadHomeView(dbHandle.database, userA, apr02);
    expect(home31.period).toEqual({ start: "2027-03-31", end: "2027-04-29" });
    expect(home31.trend.current).toHaveLength(3);
    expect(home31.trend.previous!.period).toEqual({ start: "2027-02-28", end: "2027-03-30" });
    expect(home31.trend.previous!.cumulative).toHaveLength(31);
    expect(home31.trend.previous!.samePoint).toBe(18_000);
    expect(home31.trend.previous!.difference).toBe(7_000);
  });

  it("자정 직후 저장한 지출이 있어도 쓴 돈과 그래프의 오늘 금액이 같다", async () => {
    const beforeMidnight = new Date("2026-12-10T14:59:59Z");
    const afterMidnight = new Date("2026-12-10T15:00:00Z");
    for (const [amount, date] of [
      [30_000, "2026-12-10"],
      [5_000, "2026-12-11"],
    ] as const) {
      const saved = await createExpense(
        dbHandle.database,
        userA,
        randomUUID(),
        { amount, category: { name: "식비" }, date, memo: "" },
        afterMidnight,
      );
      expect(saved).toEqual({ ok: true });
    }

    // 자정 직전에 시작한 조회가 자정 직후의 저장까지 읽은 상황
    const view = await loadHomeView(dbHandle.database, userA, beforeMidnight);
    expect(view.today).toBe("2026-12-10");
    expect(view.usage.spentTotal).toBe(35_000);
    expect(view.trend.current).toHaveLength(10);
    expect(view.trend.current.at(-1)).toBe(35_000);
  });

  it("지출 수정·삭제 후 값이 바로 바뀌고 다른 사용자의 지출이 섞이지 않는다", async () => {
    const dec10 = new Date("2026-12-10T03:00:00Z");

    const prevId = randomUUID();
    const curId = randomUUID();
    await createExpense(
      dbHandle.database,
      userA,
      prevId,
      { amount: 50_000, category: { name: "식비" }, date: "2026-11-05", memo: "지난달A" },
      dec10,
    );
    await createExpense(
      dbHandle.database,
      userA,
      curId,
      { amount: 30_000, category: { name: "식비" }, date: "2026-12-05", memo: "이번달A" },
      dec10,
    );

    // 다른 사용자(userB)의 지출 추가 -> userA 결과에 전혀 영향 없어야 함
    await createExpense(
      dbHandle.database,
      userB,
      randomUUID(),
      { amount: 500_000, category: { name: "식비" }, date: "2026-11-05", memo: "지난달B" },
      dec10,
    );
    await createExpense(
      dbHandle.database,
      userB,
      randomUUID(),
      { amount: 700_000, category: { name: "식비" }, date: "2026-12-05", memo: "이번달B" },
      dec10,
    );

    const before = await loadHomeView(dbHandle.database, userA, dec10);
    expect(before.trend.current.at(-1)).toBe(30_000);
    expect(before.trend.previous!.samePoint).toBe(50_000);
    expect(before.trend.previous!.difference).toBe(-20_000);

    // 이번 달 지출 수정 (30,000 -> 80,000)
    await updateExpense(
      dbHandle.database,
      userA,
      curId,
      { amount: 80_000, category: { name: "식비" }, date: "2026-12-05", memo: "수정A" },
      dec10,
    );
    const afterUpdate = await loadHomeView(dbHandle.database, userA, dec10);
    expect(afterUpdate.trend.current.at(-1)).toBe(80_000);
    expect(afterUpdate.trend.previous!.difference).toBe(30_000);

    // 지난달 지출 삭제 -> 지난달 지출이 0건이므로 previous는 null
    await deleteExpense(dbHandle.database, userA, prevId);
    const afterDelete = await loadHomeView(dbHandle.database, userA, dec10);
    expect(afterDelete.trend.previous).toBeNull();
    expect(afterDelete.trend.current.at(-1)).toBe(80_000);
  });
});
