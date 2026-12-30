import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { seoulToday } from "@/server/budget/period";
import { lockUser } from "@/server/budget/store";
import type { Database, Transaction } from "@/server/db/client";
import { category, deletedExpense, expense } from "@/server/db/schema";
import { readSnapshot } from "@/server/db/snapshot";
import type { ExpenseErrorCode, ExpenseInput } from "@/shared/expense";
import { normalizeMemo, validateExpense } from "@/shared/expense-calc";
import {
  IMPORT_BATCH_SIZE,
  type ImportCheckResult,
  type ImportCheckRow,
  type ImportItem,
  type ImportSaveResult,
} from "@/shared/expense-import";
import { columns, resolveCategories, UUID } from "./store";

const SCOPE = { scope: "expense", message: "지출을 확인할 수 없습니다." };

/** 저장하지 않고, 이미 저장된 지출과 같은 내용에 가장 최근에 쓴 항목을 찾습니다. */
export async function checkImport(
  database: Database,
  userId: string,
  rows: ImportCheckRow[],
  now: Date = new Date(),
): Promise<ImportCheckResult> {
  const invalid = findInvalid(
    rows.map((row) => ({ ...row, category: { name: "확인" } })),
    now,
  );
  if (invalid) return { ok: false, code: invalid };

  // 배열을 값 하나로 보내 건수와 상관없이 같은 질의를 씁니다.
  const dates = sql.param(rows.map(({ date }) => date));
  const amounts = sql.param(rows.map(({ amount }) => amount));
  const memos = sql.param([...new Set(rows.map(({ memo }) => normalizeMemo(memo)))].filter(Boolean));

  return readSnapshot(database, SCOPE, async (tx) => ({
    ok: true,
    existing: await tx
      .select({
        date: expense.spentOn,
        amount: expense.amount,
        memo: expense.memo,
        count: sql<number>`count(*)::int`,
      })
      .from(expense)
      .where(
        and(
          eq(expense.userId, userId),
          sql`(${expense.spentOn}, ${expense.amount}) in (select * from unnest(${dates}::date[], ${amounts}::bigint[]))`,
        ),
      )
      .groupBy(expense.spentOn, expense.amount, expense.memo),
    hints: await tx
      .selectDistinctOn([expense.memo], {
        memo: expense.memo,
        category: { id: category.id, name: category.name },
      })
      .from(expense)
      .innerJoin(
        category,
        and(eq(category.userId, expense.userId), eq(category.id, expense.categoryId)),
      )
      .where(and(eq(expense.userId, userId), sql`${expense.memo} = any(${memos}::text[])`))
      .orderBy(expense.memo, desc(expense.spentOn), desc(expense.createdAt), desc(expense.id)),
  }));
}

/** 모두 저장하거나 하나도 저장하지 않습니다. 이미 저장했거나 지운 `id`는 그대로 두고 건너뜁니다. */
export async function importExpenses(
  { db }: Database,
  userId: string,
  items: ImportItem[],
  now: Date = new Date(),
): Promise<ImportSaveResult> {
  if (!items.every(({ id }) => UUID.test(id))) return { ok: false, code: "invalid_input" };
  const invalid = findInvalid(items, now);
  if (invalid) return { ok: false, code: invalid };

  return db.transaction(async (tx) =>
    (await lockUser(tx, userId))
      ? insertExpenses(tx, userId, items)
      : { ok: false, code: "unauthorized" },
  );
}

/** 값을 확인하고 사용자를 잠근 뒤에 부릅니다. 저장하지 못하면 아무것도 바꾸지 않습니다. */
export async function insertExpenses(
  tx: Transaction,
  userId: string,
  items: ImportItem[],
): Promise<ImportSaveResult> {
  /** 요청 안에 같은 `id`가 또 있으면 다시 보낸 것으로 보고 처음 것만 남깁니다. */
  const byId = new Map<string, ImportItem>();
  for (const item of items) {
    const id = item.id.toLowerCase();
    if (!byId.has(id)) byId.set(id, item);
  }
  if (byId.size === 0) return { ok: true, saved: 0 };

  const ids = [...byId.keys()];
  for (const table of [expense, deletedExpense]) {
    const handled = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.userId, userId), inArray(table.id, ids)));
    for (const { id } of handled) byId.delete(id);
  }
  if (byId.size === 0) return { ok: true, saved: 0 };

  const added = [...byId];
  const categoryIds = await resolveCategories(
    tx,
    userId,
    added.map(([, item]) => item.category),
  );
  if (!categoryIds) return { ok: false, code: "invalid_input" };

  await tx.insert(expense).values(
    added.map(([id, item], index) => ({
      userId,
      id,
      categoryId: categoryIds[index]!,
      ...columns(item),
    })),
  );
  return { ok: true, saved: added.length };
}

function findInvalid(inputs: ExpenseInput[], now: Date): ExpenseErrorCode | null {
  if (inputs.length > IMPORT_BATCH_SIZE) return "invalid_input";
  const today = seoulToday(now);
  for (const input of inputs) {
    const code = validateExpense(input, today);
    if (code) return code;
  }
  return null;
}
