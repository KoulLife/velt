import {
  MAX_AMOUNT,
  MAX_LINES,
  MAX_NAME_LENGTH,
  type BudgetAmounts,
  type BudgetInput,
  type BudgetSummary,
} from "./budget";

const total = (lines: { amount: number }[]) => lines.reduce((sum, { amount }) => sum + amount, 0);

/** 한도 안의 금액이면 합계도 안전한 정수 범위를 넘지 않습니다(최대 약 60조). */
export function summarize({ income, fixedCosts, saving, categories }: BudgetAmounts): BudgetSummary {
  const fixedTotal = total(fixedCosts);
  const living = income - fixedTotal - saving;
  const allocated = total(categories);
  return { fixedTotal, living, allocated, unallocated: living - allocated };
}

/** 앞뒤 공백을 빼고, 기기마다 다른 한글 저장 방식을 하나로 맞춥니다. */
export function normalizeName(name: string): string {
  return name.normalize("NFC").trim();
}

/** 화면에서 바로 알려주기 위한 확인입니다. 서버에서도 같은 확인을 합니다. */
export function validateBudget(input: BudgetInput): "invalid_input" | "duplicate_name" | null {
  const { startDay, income, saving, fixedCosts, categories } = input;
  if (!Number.isInteger(startDay) || startDay < 1 || startDay > 31) return "invalid_input";
  if (fixedCosts.length > MAX_LINES || categories.length > MAX_LINES) return "invalid_input";

  const lines = [...fixedCosts, ...categories];
  if (![income, saving, ...lines.map(({ amount }) => amount)].every(isAmount)) return "invalid_input";
  if (!lines.every(({ name }) => isName(normalizeName(name)))) return "invalid_input";

  const ids = categories.flatMap(({ id }) => (id === undefined ? [] : [id]));
  if (hasDuplicate(ids)) return "invalid_input";

  const repeated = [fixedCosts, categories].some((group) =>
    hasDuplicate(group.map(({ name }) => normalizeName(name))),
  );
  return repeated ? "duplicate_name" : null;
}

const isAmount = (value: number) => Number.isInteger(value) && value >= 0 && value <= MAX_AMOUNT;

/** 제어 문자나 깨진 글자가 있거나, 눈에 보이는 글자가 하나도 없는 이름은 받지 않습니다. */
export const isName = (name: string, maxLength = MAX_NAME_LENGTH) =>
  [...name].length <= maxLength && !/[\p{Cc}\p{Cs}]/u.test(name) && /[^\p{C}\p{Z}]/u.test(name);

const hasDuplicate = (values: string[]) => new Set(values).size !== values.length;
