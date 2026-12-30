import type { BudgetMonth, BudgetView } from "./budget";

export const MIN_EXPENSE_DATE = "2000-01-01";
export const MAX_MEMO_LENGTH = 100;

/** 아직 저장한 적 없는 기본 항목만 이름으로 보냅니다. */
export type ExpenseCategoryRef = { id: string } | { name: string };

export type ExpenseInput = {
  /** 원 단위 정수. 1원 이상 */
  amount: number;
  category: ExpenseCategoryRef;
  /** 실제로 쓴 날짜. 예: `2026-12-28` */
  date: string;
  /** 없으면 빈 문자열 */
  memo: string;
};

export type Expense = {
  id: string;
  amount: number;
  category: { id: string; name: string };
  date: string;
  memo: string;
};

export type CategoryUsage = {
  /** 저장한 적 없는 기본 항목은 `null` */
  id: string | null;
  name: string;
  /** 그 달 예산에 없는 항목은 `null` */
  budget: number | null;
  spent: number;
  /** 예산에서 쓴 돈을 뺀 금액. 음수면 초과입니다. */
  remaining: number;
};

export type UsageSummary = {
  budgetTotal: number;
  spentTotal: number;
  /** 더 쓸 수 있는 돈. 음수가 될 수 있습니다. */
  remaining: number;
  /** 예산에 있는 항목이 예산 순서대로 먼저, 예산 없는 항목이 뒤에 옵니다. */
  categories: CategoryUsage[];
};

export type MonthInfo = {
  month: BudgetMonth;
  currentMonth: BudgetMonth;
  previousMonth: BudgetMonth;
  nextMonth: BudgetMonth;
  period: { start: string; end: string };
  /** 한국 시간의 오늘 */
  today: string;
  budgetSource: BudgetView["source"];
};

export type CategoryOption = { id: string | null; name: string };

/** 하루에 하나씩, 그날까지 쓴 돈을 모두 더한 금액. 첫 값이 기간의 첫날입니다. */
export type CumulativeSpending = number[];

export type CategoryChange = {
  id: string;
  name: string;
  current: number;
  /** 지난달 같은 시점까지 쓴 돈 */
  previous: number;
  /** `current - previous`. 양수면 이번 달에 더 썼습니다. */
  difference: number;
};

export type SpendingTrend = {
  /** 첫날부터 오늘까지. 마지막 값은 `UsageSummary.spentTotal`과 같습니다. */
  current: CumulativeSpending;
  /** 지난달 기간에 지출이 없으면 `null` */
  previous: {
    month: BudgetMonth;
    period: { start: string; end: string };
    /** 지난달 첫날부터 마지막 날까지 */
    cumulative: CumulativeSpending;
    /** 같은 날째까지 쓴 돈. 지난달이 더 짧으면 마지막 날까지 */
    samePoint: number;
    /** 이번 달에서 `samePoint`를 뺀 금액. 양수면 더 썼습니다. */
    difference: number;
    /** 차이가 큰 순서로 최대 5개 */
    categories: CategoryChange[];
  } | null;
};

export type HomeView = MonthInfo & {
  usage: UsageSummary;
  trend: SpendingTrend;
  /** 아직 배정하지 않은 돈 */
  unallocated: number;
  /** 오늘을 포함한 남은 날 수 */
  daysLeft: number;
  /** 하루에 쓸 수 있는 돈. 더 쓸 수 있는 돈이 음수면 `null` */
  dailyAvailable: number | null;
  recent: Expense[];
  categoryOptions: CategoryOption[];
};

export type ExpensesView = MonthInfo & {
  usage: UsageSummary;
  /** 고른 항목. 전체면 `null` */
  categoryId: string | null;
  /** 고른 항목의 지출. 최근 것부터 */
  expenses: Expense[];
  categoryOptions: CategoryOption[];
};

export type ExpenseErrorCode =
  | "invalid_input"
  | "future_date"
  | "not_found"
  | "unauthorized"
  | "unavailable";

export type ExpenseResult = { ok: true } | { ok: false; code: ExpenseErrorCode };
