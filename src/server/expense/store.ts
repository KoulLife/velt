import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { seoulToday } from "@/server/budget/period";
import { DEFAULT_CATEGORIES, lockUser } from "@/server/budget/store";
import type { Database, Transaction } from "@/server/db/client";
import { category, deletedExpense, expense } from "@/server/db/schema";
import { normalizeName } from "@/shared/budget-calc";
import type { ExpenseCategoryRef, ExpenseInput, ExpenseResult } from "@/shared/expense";
import { normalizeMemo, validateExpense } from "@/shared/expense-calc";

export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 같은 `id`를 이미 처리했으면, 그 뒤에 고쳤거나 지웠더라도 그대로 두고 성공을 돌려줍니다. */
export async function createExpense(
  { db }: Database,
  userId: string,
  id: string,
  input: ExpenseInput,
  now: Date = new Date(),
): Promise<ExpenseResult> {
  if (!UUID.test(id)) return { ok: false, code: "invalid_input" };
  const invalid = validateExpense(input, seoulToday(now));
  if (invalid) return { ok: false, code: invalid };

  return db.transaction(async (tx): Promise<ExpenseResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, code: "unauthorized" };

    const [created] = await tx.select({ id: expense.id }).from(expense).where(isExpense(userId, id));
    const [deleted] = await tx
      .select({ id: deletedExpense.id })
      .from(deletedExpense)
      .where(and(eq(deletedExpense.userId, userId), eq(deletedExpense.id, id)));
    if (created || deleted) return { ok: true };

    const categoryIds = await resolveCategories(tx, userId, [input.category]);
    if (!categoryIds) return { ok: false, code: "invalid_input" };
    const [categoryId] = categoryIds;

    await tx.insert(expense).values({ userId, id, categoryId, ...columns(input) });
    return { ok: true };
  });
}

export async function updateExpense(
  { db }: Database,
  userId: string,
  id: string,
  input: ExpenseInput,
  now: Date = new Date(),
): Promise<ExpenseResult> {
  const invalid = validateExpense(input, seoulToday(now));
  if (invalid) return { ok: false, code: invalid };
  if (!UUID.test(id)) return { ok: false, code: "not_found" };

  return db.transaction(async (tx): Promise<ExpenseResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, code: "unauthorized" };

    const [found] = await tx.select({ id: expense.id }).from(expense).where(isExpense(userId, id));
    if (!found) return { ok: false, code: "not_found" };

    const categoryIds = await resolveCategories(tx, userId, [input.category]);
    if (!categoryIds) return { ok: false, code: "invalid_input" };
    const [categoryId] = categoryIds;

    await tx.update(expense).set({ categoryId, ...columns(input) }).where(isExpense(userId, id));
    return { ok: true };
  });
}

export async function deleteExpense(
  { db }: Database,
  userId: string,
  id: string,
): Promise<ExpenseResult> {
  if (!UUID.test(id)) return { ok: false, code: "not_found" };

  return db.transaction(async (tx): Promise<ExpenseResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, code: "unauthorized" };

    const removed = await tx.delete(expense).where(isExpense(userId, id)).returning({ id: expense.id });
    if (removed.length === 0) return { ok: false, code: "not_found" };

    await tx.insert(deletedExpense).values({ userId, id });
    return { ok: true };
  });
}

const isExpense = (userId: string, id: string) => and(eq(expense.userId, userId), eq(expense.id, id));

export const columns = ({ amount, date, memo }: ExpenseInput) => ({
  amount,
  spentOn: date,
  memo: normalizeMemo(memo),
});

/**
 * `refs` 순서대로 항목 `id`를 돌려줍니다. 아직 없는 기본 항목은 새로 만듭니다.
 * 본인의 항목이 아니거나 기본 항목 이름이 아닌 것이 하나라도 있으면 아무것도 만들지 않고 `null`입니다.
 * 사용자를 잠근 뒤에 부릅니다.
 */
export async function resolveCategories<T extends ExpenseCategoryRef[]>(
  tx: Transaction,
  userId: string,
  refs: [...T],
): Promise<{ [K in keyof T]: string } | null> {
  const owned = await tx
    .select({ id: category.id, name: category.name })
    .from(category)
    .where(eq(category.userId, userId));
  const ownedIds = new Set(owned.map(({ id }) => id));
  const idsByName = new Map(owned.map(({ id, name }) => [name, id]));

  const added: { id: string; userId: string; name: string }[] = [];
  const ids: string[] = [];
  for (const ref of refs) {
    if ("id" in ref) {
      if (!ownedIds.has(ref.id)) return null;
      ids.push(ref.id);
      continue;
    }
    const name = normalizeName(ref.name);
    if (!DEFAULT_CATEGORIES.includes(name)) return null;
    let id = idsByName.get(name);
    if (id === undefined) {
      id = randomUUID();
      idsByName.set(name, id);
      added.push({ id, userId, name });
    }
    ids.push(id);
  }
  if (added.length > 0) await tx.insert(category).values(added);
  return ids as { [K in keyof T]: string };
}
