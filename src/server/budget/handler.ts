import { findSessionUser } from "@/server/auth/session";
import { getDatabase } from "@/server/db/client";
import { isTrustedOrigin, readJson } from "@/server/http";
import { logError } from "@/server/log";
import type { BudgetErrorCode, BudgetInput, SaveBudgetResult } from "@/shared/budget";
import { saveBudgetMonth } from "./store";

/** 가장 긴 이름으로 60줄을 채워도 들어가는 크기입니다. */
const BODY_MAX_BYTES = 32 * 1024;

const STATUS: Record<BudgetErrorCode, number> = {
  invalid_input: 400,
  duplicate_name: 409,
  not_editable: 409,
  unauthorized: 401,
  unavailable: 503,
};

export async function handleSaveBudget(
  request: Request,
  month: string,
  now: Date = new Date(),
): Promise<Response> {
  try {
    if (!isTrustedOrigin(request, "budget")) return respond({ ok: false, code: "unavailable" }, 403);

    const user = await findSessionUser(request.headers);
    if (!user) return respond({ ok: false, code: "unauthorized" });

    const input = readBudgetInput(await readJson(request, BODY_MAX_BYTES));
    if (!input) return respond({ ok: false, code: "invalid_input" });

    return respond(await saveBudgetMonth(getDatabase(), user.id, month, input, now));
  } catch (error) {
    logError("budget", "저장 실패", error);
    return respond({ ok: false, code: "unavailable" });
  }
}

function respond(result: SaveBudgetResult, status = result.ok ? 200 : STATUS[result.code]): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

/** 형식만 확인합니다. 값의 범위와 이름은 `validateBudget`이 확인합니다. */
function readBudgetInput(body: unknown): BudgetInput | null {
  if (!isRecord(body)) return null;
  const { startDay, income, saving, fixedCosts, categories } = body;
  if (typeof startDay !== "number" || typeof income !== "number" || typeof saving !== "number") return null;
  if (!Array.isArray(fixedCosts) || !fixedCosts.every(isLine)) return null;
  if (!Array.isArray(categories) || !categories.every(isLine)) return null;
  if (!categories.every(({ id }) => id === undefined || typeof id === "string")) return null;
  return {
    startDay,
    income,
    saving,
    fixedCosts: fixedCosts.map(({ name, amount }) => ({ name, amount })),
    categories: categories.map(({ id, name, amount }) => ({ id: id as string | undefined, name, amount })),
  };
}

type Line = { name: string; amount: number; id?: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isLine = (value: unknown): value is Line =>
  isRecord(value) && typeof value.name === "string" && typeof value.amount === "number";
