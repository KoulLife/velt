import { findSessionUser } from "@/server/auth/session";
import { getDatabase, type Database } from "@/server/db/client";
import { isTrustedOrigin, readJson } from "@/server/http";
import { logError } from "@/server/log";
import type { ExpenseCategoryRef, ExpenseErrorCode, ExpenseInput, ExpenseResult } from "@/shared/expense";
import type {
  ImportCheckResult,
  ImportCheckRow,
  ImportItem,
  ImportSaveResult,
} from "@/shared/expense-import";
import { checkImport, importExpenses } from "./import";
import { createExpense, deleteExpense, updateExpense } from "./store";

const BODY_MAX_BYTES = 8 * 1024;
/** 1,000건 모두 내용 100자를 4바이트 글자로 채워도 들어가는 크기입니다. */
const IMPORT_BODY_MAX_BYTES = 640 * 1024;

type Result = ExpenseResult | ImportCheckResult | ImportSaveResult;

const STATUS: Record<ExpenseErrorCode, number> = {
  invalid_input: 400,
  future_date: 400,
  not_found: 404,
  unauthorized: 401,
  unavailable: 503,
};

const invalidInput = { ok: false, code: "invalid_input" } as const;

export function handleCreateExpense(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const body = await readJson(request, BODY_MAX_BYTES);
    const item = readImportItem(body);
    return item ? createExpense(database, userId, item.id, item, now) : invalidInput;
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

export function handleCheckImport(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const rows = readList(await readJson(request, IMPORT_BODY_MAX_BYTES), "rows", readAmountDateMemo);
    return rows ? checkImport(database, userId, rows, now) : invalidInput;
  });
}

export function handleImportExpenses(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const items = readList(await readJson(request, IMPORT_BODY_MAX_BYTES), "items", readImportItem);
    return items ? importExpenses(database, userId, items, now) : invalidInput;
  });
}

async function handle(
  request: Request,
  action: (database: Database, userId: string) => Promise<Result>,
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

function respond(result: Result, status = result.ok ? 200 : STATUS[result.code]): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

/** 형식만 확인합니다. 값의 범위는 `validateExpense`가 확인합니다. */
function readExpenseInput(body: unknown): ExpenseInput | null {
  if (!isRecord(body)) return null;
  const row = readAmountDateMemo(body);
  const category = readCategoryRef(body.category);
  return row && category && { ...row, category };
}

function readAmountDateMemo(body: unknown): ImportCheckRow | null {
  if (!isRecord(body)) return null;
  const { amount, date, memo } = body;
  if (typeof amount !== "number" || typeof date !== "string" || typeof memo !== "string") return null;
  return { amount, date, memo };
}

function readImportItem(body: unknown): ImportItem | null {
  const input = readExpenseInput(body);
  return input && isRecord(body) && typeof body.id === "string" ? { ...input, id: body.id } : null;
}

/** 하나라도 형식이 틀리면 `null` */
function readList<T>(body: unknown, key: string, read: (item: unknown) => T | null): T[] | null {
  const list = isRecord(body) ? body[key] : null;
  if (!Array.isArray(list)) return null;
  const items: T[] = [];
  for (const value of list) {
    const item = read(value);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

function readCategoryRef(value: unknown): ExpenseCategoryRef | null {
  if (!isRecord(value)) return null;
  const { id, name } = value;
  if (id !== undefined) return typeof id === "string" ? { id } : null;
  return typeof name === "string" ? { name } : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
