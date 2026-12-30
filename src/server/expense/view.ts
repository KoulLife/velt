import { and, asc, between, desc, eq, sql } from "drizzle-orm";
import { currentMonthOf, periodOf, seoulToday, type SavedMonth } from "@/server/budget/period";
import { readBudgetView, readSavedMonths } from "@/server/budget/store";
import type { Database, Transaction } from "@/server/db/client";
import { category, expense } from "@/server/db/schema";
import { logError } from "@/server/log";
import type { BudgetMonth, BudgetView } from "@/shared/budget";
import { summarize } from "@/shared/budget-calc";
import {
  MIN_EXPENSE_DATE,
  type CategoryOption,
  type Expense,
  type ExpensesView,
  type HomeView,
  type MonthInfo,
} from "@/shared/expense";
import { countDays, samePointDate, summarizeTrend, summarizeUsage } from "@/shared/expense-calc";

const RECENT_COUNT = 5;

type Period = MonthInfo["period"];

export function loadHomeView(
  database: Database,
  userId: string,
  now: Date = new Date(),
): Promise<HomeView> {
  return readOnly(database, async (tx) => {
    const budget = await readBudgetView(tx, userId, undefined, now);
    const today = seoulToday(now);
    const { start, end } = budget.period;
    const spent = await readSpent(tx, userId, budget.period);
    const usage = summarizeUsage(budget.categories, spent);
    const daysLeft = countDays(today, end);

    const previousPeriod = periodOf(await readSavedMonths(tx, userId), budget.previousMonth);
    const previousPoint = samePointDate(start, today, previousPeriod);

    return {
      ...monthInfo(budget, today),
      usage,
      trend: summarizeTrend(
        { start, today, daily: await readDaily(tx, userId, budget.period), spent },
        {
          month: budget.previousMonth,
          period: previousPeriod,
          daily: await readDaily(tx, userId, previousPeriod),
          spent: await readSpent(tx, userId, { start: previousPeriod.start, end: previousPoint }),
        },
      ),
      unallocated: summarize(budget).unallocated,
      daysLeft,
      dailyAvailable: usage.remaining < 0 ? null : Math.floor(usage.remaining / daysLeft),
      recent: await readExpenses(tx, userId, budget.period, { limit: RECENT_COUNT }),
      categoryOptions: categoryOptions(budget),
    };
  });
}

export function loadExpensesView(
  database: Database,
  userId: string,
  query: { month?: string; categoryId?: string } = {},
  now: Date = new Date(),
): Promise<ExpensesView> {
  return readOnly(database, async (tx) => {
    const month = selectMonth(await readSavedMonths(tx, userId), query.month, now);
    const budget = await readBudgetView(tx, userId, month, now);
    const isCurrent = budget.month === budget.currentMonth;
    const current = isCurrent ? budget : await readBudgetView(tx, userId, undefined, now);

    const owned = await tx.select({ id: category.id }).from(category).where(eq(category.userId, userId));
    const categoryId = owned.find(({ id }) => id === query.categoryId)?.id ?? null;

    return {
      ...monthInfo(budget, seoulToday(now)),
      usage: summarizeUsage(budget.categories, await readSpent(tx, userId, budget.period)),
      categoryId,
      expenses: await readExpenses(tx, userId, budget.period, { categoryId }),
      categoryOptions: categoryOptions(current),
    };
  });
}

/** 한 화면의 숫자들이 서로 맞도록 모두 한 시점의 내용에서 읽습니다. */
async function readOnly<T>({ db }: Database, read: (tx: Transaction) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
  } catch (error) {
    // 원래 오류를 그대로 던지면 Next.js가 질의 값까지 로그에 남깁니다.
    logError("expense", "조회 실패", error);
    throw new Error("지출을 불러올 수 없습니다.");
  }
}

/** 지출을 적을 수 있는 가장 이른 날이 든 달부터 이번 달까지만 고를 수 있습니다. */
function selectMonth(saved: SavedMonth[], month: string | undefined, now: Date): BudgetMonth {
  const currentMonth = currentMonthOf(saved, now);
  if (month === undefined || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return currentMonth;
  if (month > currentMonth || periodOf(saved, month).end < MIN_EXPENSE_DATE) return currentMonth;
  return month;
}

function monthInfo(budget: BudgetView, today: string): MonthInfo {
  const { month, currentMonth, previousMonth, nextMonth, period, source } = budget;
  return { month, currentMonth, previousMonth, nextMonth, period, today, budgetSource: source };
}

const categoryOptions = ({ categories }: BudgetView): CategoryOption[] =>
  categories.map(({ id, name }) => ({ id, name }));

const inPeriod = (userId: string, { start, end }: Period) =>
  and(eq(expense.userId, userId), between(expense.spentOn, start, end));

const withCategory = and(eq(category.userId, expense.userId), eq(category.id, expense.categoryId));

/** 항목별로 쓴 돈. 많이 쓴 항목부터 */
async function readSpent(tx: Transaction, userId: string, period: Period) {
  const total = sql<string>`sum(${expense.amount})`;
  const rows = await tx
    .select({ id: category.id, name: category.name, amount: total })
    .from(expense)
    .innerJoin(category, withCategory)
    .where(inPeriod(userId, period))
    .groupBy(category.id, category.name)
    .orderBy(desc(total), asc(category.name));

  // 합계는 bigint보다 클 수 있어 문자열로 옵니다. 범위를 넘으면 합치는 쪽에서 오류를 냅니다.
  return rows.map(({ id, name, amount }) => ({ id, name, amount: Number(amount) }));
}

/** 날짜별로 쓴 돈. 지출이 있는 날만 돌려줍니다. */
async function readDaily(tx: Transaction, userId: string, period: Period) {
  const rows = await tx
    .select({ date: expense.spentOn, amount: sql<string>`sum(${expense.amount})` })
    .from(expense)
    .where(inPeriod(userId, period))
    .groupBy(expense.spentOn);
  return rows.map(({ date, amount }) => ({ date, amount: Number(amount) }));
}

function readExpenses(
  tx: Transaction,
  userId: string,
  period: Period,
  { categoryId, limit }: { categoryId?: string | null; limit?: number },
): Promise<Expense[]> {
  const query = tx
    .select({
      id: expense.id,
      amount: expense.amount,
      category: { id: category.id, name: category.name },
      date: expense.spentOn,
      memo: expense.memo,
    })
    .from(expense)
    .innerJoin(category, withCategory)
    .where(and(inPeriod(userId, period), categoryId ? eq(expense.categoryId, categoryId) : undefined))
    .orderBy(desc(expense.spentOn), desc(expense.createdAt), desc(expense.id))
    .$dynamic();
  return limit === undefined ? query : query.limit(limit);
}
