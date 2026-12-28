export const MAX_AMOUNT = 999_999_999_999;
export const MAX_LINES = 30;
export const MAX_NAME_LENGTH = 20;

/** 시작하는 달의 이름입니다. 예: `2026-12` */
export type BudgetMonth = string;

export type FixedCost = { name: string; amount: number };

/** 새로 추가한 항목은 `id`가 없습니다. */
export type CategoryBudgetInput = { id?: string; name: string; amount: number };
export type CategoryBudget = { id: string | null; name: string; amount: number };

/** 금액은 모두 원 단위 정수입니다. */
export type BudgetInput = {
  startDay: number;
  income: number;
  fixedCosts: FixedCost[];
  saving: number;
  categories: CategoryBudgetInput[];
};

export type BudgetAmounts = {
  income: number;
  fixedCosts: { amount: number }[];
  saving: number;
  categories: { amount: number }[];
};

export type BudgetSummary = {
  fixedTotal: number;
  /** 생활비. 음수가 될 수 있습니다. */
  living: number;
  allocated: number;
  /** 아직 배정하지 않은 돈. 음수면 그만큼 생활비를 넘게 나눈 것입니다. */
  unallocated: number;
};

export type BudgetView = {
  month: BudgetMonth;
  currentMonth: BudgetMonth;
  previousMonth: BudgetMonth;
  nextMonth: BudgetMonth;
  /** 첫날과 마지막 날을 모두 포함합니다. 예: `2026-12-25` */
  period: { start: string; end: string };
  /** `saved` 저장한 예산, `copied` 저장한 다른 달에서 가져온 내용, `default` 기본 목록 */
  source: "saved" | "copied" | "default";
  editable: boolean;
  startDay: number;
  income: number;
  fixedCosts: FixedCost[];
  saving: number;
  /** 아직 저장한 적 없는 기본 항목은 `id`가 `null`입니다. */
  categories: CategoryBudget[];
};

export type BudgetErrorCode =
  | "invalid_input"
  | "duplicate_name"
  | "not_editable"
  | "unauthorized"
  | "unavailable";

export type SaveBudgetResult = { ok: true; view: BudgetView } | { ok: false; code: BudgetErrorCode };
