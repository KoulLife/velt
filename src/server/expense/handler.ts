import { findSessionUser } from "@/server/auth/session";
import { getDatabase, type Database } from "@/server/db/client";
import { isTrustedOrigin, readJson } from "@/server/http";
import { logError } from "@/server/log";
import type { ExpenseCategoryRef, ExpenseErrorCode, ExpenseInput, ExpenseResult } from "@/shared/expense";
import { createExpense, deleteExpense, updateExpense } from "./store";

const BODY_MAX_BYTES = 8 * 1024;

const STATUS: Record<ExpenseErrorCode, number> = {
  invalid_input: 400,
  future_date: 400,
  not_found: 404,
  unauthorized: 401,
  unavailable: 503,
};

const invalidInput: ExpenseResult = { ok: false, code: "invalid_input" };

export function handleCreateExpense(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const body = await readJson(request, BODY_MAX_BYTES);
    const input = readExpenseInput(body);
    if (!input || !isRecord(body) || typeof body.id !== "string") return invalidInput;
    return createExpense(database, userId, body.id, input, now);
  });
}

export function handleUpdateExpense(
  request: Request,
  id: string,
  now: Date = new Date(),
): Promise<Response> {
  return handle(request, async (database, userId) => {
    const input = readExpenseInput(await readJson(request, BODY_MAX_BYTES));
    return input ? updateExpense(database, userId, id, input, now) : invalidInput;
  });
}

export function handleDeleteExpense(request: Request, id: string): Promise<Response> {
  return handle(request, (database, userId) => deleteExpense(database, userId, id));
}

async function handle(
  request: Request,
  action: (database: Database, userId: string) => Promise<ExpenseResult>,
): Promise<Response> {
  try {
    if (!isTrustedOrigin(request, "expense")) return respond({ ok: false, code: "unavailable" }, 403);

    const user = await findSessionUser(request.headers);
    if (!user) return respond({ ok: false, code: "unauthorized" });

    return respond(await action(getDatabase(), user.id));
  } catch (error) {
    logError("expense", "저장 실패", error);
    return respond({ ok: false, code: "unavailable" });
  }
}

function respond(result: ExpenseResult, status = result.ok ? 200 : STATUS[result.code]): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

/** 형식만 확인합니다. 값의 범위는 `validateExpense`가 확인합니다. */
function readExpenseInput(body: unknown): ExpenseInput | null {
  if (!isRecord(body)) return null;
  const { amount, date, memo } = body;
  const category = readCategoryRef(body.category);
  if (typeof amount !== "number" || typeof date !== "string" || typeof memo !== "string") return null;
  return category && { amount, category, date, memo };
}

function readCategoryRef(value: unknown): ExpenseCategoryRef | null {
  if (!isRecord(value)) return null;
  const { id, name } = value;
  if (id !== undefined) return typeof id === "string" ? { id } : null;
  return typeof name === "string" ? { name } : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
