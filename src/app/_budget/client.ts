import type { BudgetErrorCode, BudgetInput, BudgetMonth, SaveBudgetResult } from "@/shared/budget";
import { validateBudget } from "@/shared/budget-calc";

const ERROR_CODES: Record<BudgetErrorCode, true> = {
  invalid_input: true,
  duplicate_name: true,
  not_editable: true,
  unauthorized: true,
  unavailable: true,
};

const unavailable: SaveBudgetResult = { ok: false, code: "unavailable" };

/** 한 달 예산을 저장합니다. 성공하면 다시 계산한 `view`를 돌려줍니다. 예외를 던지지 않습니다. */
export async function saveBudget(month: BudgetMonth, input: BudgetInput): Promise<SaveBudgetResult> {
  try {
    const code = validateBudget(input);
    if (code) return { ok: false, code };

    const response = await fetch(`/api/budget/${encodeURIComponent(month)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as SaveBudgetResult | null;
    if (response.ok && result?.ok === true && result.view) return result;
    if (result?.ok === false && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code };
    }
    return unavailable;
  } catch {
    return unavailable;
  }
}
