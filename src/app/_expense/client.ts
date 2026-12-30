import type { ExpenseErrorCode, ExpenseInput, ExpenseResult } from "@/shared/expense";
import { validateExpense } from "@/shared/expense-calc";
import {
  IMPORT_BATCH_SIZE,
  type ImportCheckResult,
  type ImportCheckRow,
  type ImportItem,
  type ImportSaveResult,
} from "@/shared/expense-import";

type Failure = { ok: false; code: ExpenseErrorCode };

const ERROR_CODES: Record<ExpenseErrorCode, true> = {
  invalid_input: true,
  future_date: true,
  not_found: true,
  unauthorized: true,
  unavailable: true,
};

/**
 * 새 지출을 저장합니다. `id`는 `crypto.randomUUID()`로 지출마다 한 번 만듭니다.
 * 실패해서 다시 보낼 때는 같은 `id`를 써야 두 번 저장되지 않습니다.
 */
export function createExpense(id: string, input: ExpenseInput): Promise<ExpenseResult> {
  return send("POST", "/api/expenses", { ...input, id }, () => validate(input));
}

export function updateExpense(id: string, input: ExpenseInput): Promise<ExpenseResult> {
  return send("PUT", `/api/expenses/${encodeURIComponent(id)}`, input, () => validate(input));
}

export function deleteExpense(id: string): Promise<ExpenseResult> {
  return send("DELETE", `/api/expenses/${encodeURIComponent(id)}`);
}

/** 이미 저장된 지출과, 같은 내용에 전에 쓴 항목을 찾습니다. 한 번에 1,000건까지입니다. */
export function checkImport(rows: ImportCheckRow[]): Promise<ImportCheckResult> {
  // 파일의 다른 열이 섞여 나가지 않도록 필요한 값만 골라 보냅니다.
  const body = { rows: rows.map(({ date, amount, memo }) => ({ date, amount, memo })) };
  return send("POST", "/api/expenses/check", body, () => checkSize(rows));
}

/**
 * 여러 지출을 한꺼번에 저장합니다. 모두 저장되거나 하나도 저장되지 않습니다. 한 번에 1,000건까지입니다.
 * 실패해서 다시 보낼 때는 같은 `id`를 써야 두 번 저장되지 않습니다.
 */
export function importExpenses(items: ImportItem[]): Promise<ImportSaveResult> {
  const body = {
    items: items.map(({ id, amount, category, date, memo }) => ({ id, amount, category, date, memo })),
  };
  return send("POST", "/api/expenses/import", body, () => {
    for (const item of items) {
      const code = validate(item);
      if (code) return code;
    }
    return checkSize(items);
  });
}

/** 기기 시계가 틀릴 수 있어 미래 날짜인지는 서버가 판단합니다. */
const validate = (input: ExpenseInput) => validateExpense(input, "9999-12-31");

const checkSize = (list: unknown[]) => (list.length > IMPORT_BATCH_SIZE ? "invalid_input" : null);

async function send<T extends { ok: true }>(
  method: string,
  url: string,
  body?: object,
  check?: () => ExpenseErrorCode | null,
): Promise<T | Failure> {
  try {
    const code = check?.();
    if (code) return { ok: false, code };

    const response = await fetch(url, {
      method,
      headers: body && { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as T | Failure | null;
    if (response.ok && result?.ok === true) return result;
    if (result?.ok === false && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code };
    }
  } catch {
    // 연결이 끊겼거나 응답이 JSON이 아닌 경우
  }
  return { ok: false, code: "unavailable" };
}
