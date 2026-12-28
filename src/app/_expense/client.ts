import type { ExpenseErrorCode, ExpenseInput, ExpenseResult } from "@/shared/expense";
import { validateExpense } from "@/shared/expense-calc";

const ERROR_CODES: Record<ExpenseErrorCode, true> = {
  invalid_input: true,
  future_date: true,
  not_found: true,
  unauthorized: true,
  unavailable: true,
};

const unavailable: ExpenseResult = { ok: false, code: "unavailable" };

/**
 * 새 지출을 저장합니다. `id`는 `crypto.randomUUID()`로 지출마다 한 번 만듭니다.
 * 실패해서 다시 보낼 때는 같은 `id`를 써야 두 번 저장되지 않습니다.
 */
export function createExpense(id: string, input: ExpenseInput): Promise<ExpenseResult> {
  return send("POST", "/api/expenses", input, { ...input, id });
}

export function updateExpense(id: string, input: ExpenseInput): Promise<ExpenseResult> {
  return send("PUT", `/api/expenses/${encodeURIComponent(id)}`, input, input);
}

export function deleteExpense(id: string): Promise<ExpenseResult> {
  return send("DELETE", `/api/expenses/${encodeURIComponent(id)}`);
}

async function send(
  method: string,
  url: string,
  input?: ExpenseInput,
  body?: object,
): Promise<ExpenseResult> {
  try {
    // 기기 시계가 틀릴 수 있어 미래 날짜인지는 서버가 판단합니다.
    const code = input && validateExpense(input, "9999-12-31");
    if (code) return { ok: false, code };

    const response = await fetch(url, {
      method,
      headers: body && { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as ExpenseResult | null;
    if (response.ok && result?.ok === true) return { ok: true };
    if (result?.ok === false && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code };
    }
    return unavailable;
  } catch {
    return unavailable;
  }
}
