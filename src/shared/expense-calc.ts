import { MAX_AMOUNT } from "./budget";
import {
  MAX_MEMO_LENGTH,
  MIN_EXPENSE_DATE,
  type CategoryChange,
  type CategoryUsage,
  type CumulativeSpending,
  type ExpenseInput,
  type MonthInfo,
  type SpendingTrend,
  type UsageSummary,
} from "./expense";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CATEGORY_CHANGES = 5;

type Period = MonthInfo["period"];
type DailyAmount = { date: string; amount: number };
type CategoryAmount = { id: string; name: string; amount: number };

/** 앞뒤 공백을 빼고, 기기마다 다른 한글 저장 방식을 하나로 맞춥니다. */
export function normalizeMemo(memo: string): string {
  return memo.normalize("NFC").trim();
}

/**
 * 화면에서 바로 알려주기 위한 확인입니다. 서버에서도 같은 확인을 합니다.
 * `today`는 한국 시간의 오늘입니다. 화면에서는 `MonthInfo.today`를 넣습니다.
 */
export function validateExpense(
  { amount, category, date, memo }: ExpenseInput,
  today: string,
): "invalid_input" | "future_date" | null {
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) return "invalid_input";
  if (("id" in category ? category.id : category.name).trim() === "") return "invalid_input";
  const text = normalizeMemo(memo);
  if ([...text].length > MAX_MEMO_LENGTH || /[\p{Cc}\p{Cs}]/u.test(text)) return "invalid_input";
  if (!isRealDate(date) || date < MIN_EXPENSE_DATE) return "invalid_input";
  return date > today ? "future_date" : null;
}

/** `2026-02-30`처럼 달력에 없는 날짜를 걸러냅니다. */
export function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(date);
}

/**
 * 항목별 예산과 쓴 돈을 합칩니다. `spent`는 지출이 있는 항목만 담습니다.
 * 합계가 안전한 정수 범위를 넘으면 틀린 값을 돌려주지 않고 오류를 냅니다.
 */
export function summarizeUsage(
  budget: { id: string | null; name: string; amount: number }[],
  spent: CategoryAmount[],
): UsageSummary {
  const spentById = new Map(spent.map(({ id, amount }) => [id, amount]));
  const budgetIds = new Set(budget.map(({ id }) => id));

  const categories: CategoryUsage[] = [
    ...budget.map(({ id, name, amount }) => {
      const used = (id !== null && spentById.get(id)) || 0;
      return { id, name, budget: amount, spent: used, remaining: amount - used };
    }),
    ...spent
      .filter(({ id }) => !budgetIds.has(id))
      .map(({ id, name, amount }) => ({ id, name, budget: null, spent: amount, remaining: -amount })),
  ];
  const budgetTotal = categories.reduce((sum, item) => sum + (item.budget ?? 0), 0);
  const spentTotal = categories.reduce((sum, item) => sum + item.spent, 0);
  assertSafe(budgetTotal);
  assertSafe(spentTotal);

  return { budgetTotal, spentTotal, remaining: budgetTotal - spentTotal, categories };
}

/** 두 날짜를 모두 포함한 날 수. 날짜는 UTC로만 계산해 PC의 시간대에 영향받지 않습니다. */
export function countDays(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
}

/** 이번 달의 오늘과 같은 날째인 지난달 날짜. 지난달이 더 짧으면 지난달 마지막 날입니다. */
export function samePointDate(start: string, today: string, previous: Period): string {
  const time = Date.parse(previous.start) + (countDays(start, today) - 1) * DAY_MS;
  const date = new Date(time).toISOString().slice(0, 10);
  return date < previous.end ? date : previous.end;
}

/**
 * 이번 달과 지난달의 쌓인 금액, 같은 시점의 차이를 구합니다.
 * `daily`는 지출이 있는 날만, `spent`는 지출이 있는 항목만 담습니다.
 * 지난달의 `spent`는 `samePointDate`까지 쓴 돈입니다.
 */
export function summarizeTrend(
  current: { start: string; today: string; daily: DailyAmount[]; spent: CategoryAmount[] },
  previous: { month: string; period: Period; daily: DailyAmount[]; spent: CategoryAmount[] },
): SpendingTrend {
  const cumulative = accumulate(current.daily, current.start, current.today);
  if (previous.daily.length === 0) return { current: cumulative, previous: null };

  const { month, period } = previous;
  const previousCumulative = accumulate(previous.daily, period.start, period.end);
  const samePointDays = countDays(period.start, samePointDate(current.start, current.today, period));
  const samePoint = previousCumulative[samePointDays - 1]!;

  return {
    current: cumulative,
    previous: {
      month,
      period,
      cumulative: previousCumulative,
      samePoint,
      difference: cumulative.at(-1)! - samePoint,
      categories: compareCategories(current.spent, previous.spent),
    },
  };
}

/** `start`부터 `end`까지 하루에 하나씩 쌓인 금액 */
function accumulate(daily: DailyAmount[], start: string, end: string): CumulativeSpending {
  const amounts = new Array<number>(countDays(start, end)).fill(0);
  for (const { date, amount } of daily) {
    // 자정 무렵에는 화면의 오늘보다 하루 뒤 지출이 이미 저장돼 있을 수 있습니다.
    // 쓴 돈 합계와 어긋나지 않게 마지막 날에 더합니다.
    const day = Math.min(countDays(start, date), amounts.length) - 1;
    amounts[day] = amounts[day]! + amount;
  }

  let total = 0;
  const cumulative = amounts.map((amount) => (total += amount));
  assertSafe(total);
  return cumulative;
}

/** 차이가 큰 순서, 같으면 이름순 */
function compareCategories(current: CategoryAmount[], previous: CategoryAmount[]): CategoryChange[] {
  const currentById = new Map(current.map((item) => [item.id, item]));
  const previousById = new Map(previous.map((item) => [item.id, item]));

  return [...new Map([...previousById, ...currentById]).values()]
    .map(({ id, name }) => {
      const now = currentById.get(id)?.amount ?? 0;
      const before = previousById.get(id)?.amount ?? 0;
      return { id, name, current: now, previous: before, difference: now - before };
    })
    .sort(
      (a, b) =>
        Math.abs(b.difference) - Math.abs(a.difference) ||
        // localeCompare는 실행 환경의 언어 설정에 따라 순서가 달라집니다.
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    )
    .slice(0, MAX_CATEGORY_CHANGES);
}

export function assertSafe(total: number): void {
  if (!Number.isSafeInteger(total)) throw new RangeError("합계가 계산할 수 있는 범위를 넘었습니다.");
}
