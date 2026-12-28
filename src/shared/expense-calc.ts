import { MAX_AMOUNT } from "./budget";
import {
  MAX_MEMO_LENGTH,
  MIN_EXPENSE_DATE,
  type CategoryUsage,
  type ExpenseInput,
  type UsageSummary,
} from "./expense";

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
function isRealDate(date: string): boolean {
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
  spent: { id: string; name: string; amount: number }[],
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
  if (!Number.isSafeInteger(budgetTotal) || !Number.isSafeInteger(spentTotal)) {
    throw new RangeError("합계가 계산할 수 있는 범위를 넘었습니다.");
  }

  return { budgetTotal, spentTotal, remaining: budgetTotal - spentTotal, categories };
}
