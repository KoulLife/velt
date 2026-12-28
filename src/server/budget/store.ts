import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/server/db/client";
import { budgetCategory, budgetFixedCost, budgetMonth, category, user } from "@/server/db/schema";
import { logError } from "@/server/log";
import type {
  BudgetInput,
  BudgetMonth,
  BudgetView,
  CategoryBudgetInput,
  SaveBudgetResult,
} from "@/shared/budget";
import { normalizeName, validateBudget } from "@/shared/budget-calc";
import {
  addMonths,
  currentMonthOf,
  findFirstSaved,
  findPreviousSaved,
  isBudgetMonth,
  periodOf,
  startDayOf,
  type SavedMonth,
} from "./period";

const DEFAULT_FIXED_COSTS = ["주거", "통신", "보험", "구독", "교통", "대출 상환"];
export const DEFAULT_CATEGORIES = ["식비", "자기관리", "생활", "여가", "기타"];

/** `month`가 없거나 잘못됐으면 이번 달을 돌려줍니다. */
export async function loadBudgetView(
  { db }: Database,
  userId: string,
  month?: string,
  now: Date = new Date(),
): Promise<BudgetView> {
  const requested = month !== undefined && isBudgetMonth(month) ? month : undefined;
  try {
    // 읽는 도중 다른 저장이 끝나도 앞뒤가 섞이지 않게 한 시점의 내용만 읽습니다.
    return await db.transaction((tx) => readBudgetView(tx, userId, requested, now), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  } catch (error) {
    // 원래 오류를 그대로 던지면 Next.js가 질의 값까지 로그에 남깁니다.
    logError("budget", "조회 실패", error);
    throw new Error("예산을 불러올 수 없습니다.");
  }
}

/** 한 달 전체를 한 번에 저장합니다. 실패하면 아무것도 바뀌지 않습니다. */
export async function saveBudgetMonth(
  { db }: Database,
  userId: string,
  month: BudgetMonth,
  input: BudgetInput,
  now: Date = new Date(),
): Promise<SaveBudgetResult> {
  if (!isBudgetMonth(month)) return { ok: false, code: "invalid_input" };
  const invalid = validateBudget(input);
  if (invalid) return { ok: false, code: invalid };

  return db.transaction(async (tx): Promise<SaveBudgetResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, code: "unauthorized" };

    const currentMonth = currentMonthOf(await readSavedMonths(tx, userId), now);
    if (!isEditable(month, currentMonth)) return { ok: false, code: "not_editable" };

    const categoryIds = await saveCategories(tx, userId, input.categories);
    if (typeof categoryIds === "string") return { ok: false, code: categoryIds };

    const { startDay, income, saving } = input;
    await tx
      .insert(budgetMonth)
      .values({ userId, month, startDay, income, saving })
      .onConflictDoUpdate({
        target: [budgetMonth.userId, budgetMonth.month],
        set: { startDay, income, saving, updatedAt: sql`now()` },
      });

    await tx
      .delete(budgetFixedCost)
      .where(and(eq(budgetFixedCost.userId, userId), eq(budgetFixedCost.month, month)));
    if (input.fixedCosts.length > 0) {
      await tx.insert(budgetFixedCost).values(
        input.fixedCosts.map(({ name, amount }, position) => ({
          userId,
          month,
          position,
          name: normalizeName(name),
          amount,
        })),
      );
    }

    await tx
      .delete(budgetCategory)
      .where(and(eq(budgetCategory.userId, userId), eq(budgetCategory.month, month)));
    if (categoryIds.length > 0) {
      await tx.insert(budgetCategory).values(
        categoryIds.map((categoryId, position) => ({
          userId,
          month,
          categoryId,
          position,
          amount: input.categories[position]!.amount,
        })),
      );
    }

    return { ok: true, view: await readBudgetView(tx, userId, month, now) };
  });
}

/** 같은 사용자의 저장을 한 번에 하나씩 처리하게 합니다. 없는 사용자면 `false`입니다. */
export async function lockUser(tx: Transaction, userId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .for("no key update");
  return rows.length > 0;
}

/**
 * 이름 변경과 새 항목을 저장하고, 입력 순서대로 항목 `id`를 돌려줍니다.
 * 쓰기 전에 모두 확인하므로 오류 코드를 돌려줄 때는 아무것도 바꾸지 않은 상태입니다.
 */
async function saveCategories(
  tx: Transaction,
  userId: string,
  inputs: CategoryBudgetInput[],
): Promise<string[] | "invalid_input" | "duplicate_name"> {
  const owned = await tx
    .select({ id: category.id, name: category.name })
    .from(category)
    .where(eq(category.userId, userId));

  /** 이번 저장이 끝난 뒤의 이름 */
  const names = new Map(owned.map(({ id, name }) => [id, name]));
  for (const { id, name } of inputs) {
    if (id === undefined) continue;
    if (!names.has(id)) return "invalid_input";
    names.set(id, normalizeName(name));
  }
  const idsByName = new Map([...names].map(([id, name]) => [name, id]));
  if (idsByName.size < names.size) return "duplicate_name";

  const renamed = owned.filter(({ id, name }) => names.get(id) !== name);
  // 이름을 서로 맞바꿔도 중간에 겹치지 않도록, 이름으로 쓸 수 없는 임시 값을 거칩니다.
  for (const toName of [(id: string) => `\u0001${id}`, (id: string) => names.get(id)!]) {
    for (const { id } of renamed) {
      await tx
        .update(category)
        .set({ name: toName(id) })
        .where(and(eq(category.userId, userId), eq(category.id, id)));
    }
  }

  const added: { id: string; userId: string; name: string }[] = [];
  const ids = inputs.map((input) => {
    const name = normalizeName(input.name);
    const existing = input.id ?? idsByName.get(name);
    if (existing !== undefined) return existing;
    const id = randomUUID();
    added.push({ id, userId, name });
    return id;
  });
  if (added.length > 0) await tx.insert(category).values(added);
  return ids;
}

/** `requested`가 없으면 이번 달입니다. 달의 형식은 부르는 쪽에서 확인합니다. */
export async function readBudgetView(
  tx: Transaction,
  userId: string,
  requested: BudgetMonth | undefined,
  now: Date,
): Promise<BudgetView> {
  const saved = await readSavedMonths(tx, userId);
  const currentMonth = currentMonthOf(saved, now);
  const month = requested ?? currentMonth;
  const isSaved = saved.some((item) => item.month === month);
  const editable = isEditable(month, currentMonth);
  // 처음 저장하면서 시작일을 바꾸면 이번 달이 저장한 달보다 앞으로 갈 수 있습니다.
  // 방금 저장한 내용이 사라진 것처럼 보이지 않도록 뒤의 달에서도 가져옵니다.
  const copied = findPreviousSaved(saved, month) ?? (editable ? findFirstSaved(saved) : undefined);
  const sourceMonth = isSaved ? month : copied?.month;

  return {
    month,
    currentMonth,
    previousMonth: addMonths(month, -1),
    nextMonth: addMonths(month, 1),
    period: periodOf(saved, month),
    source: isSaved ? "saved" : sourceMonth ? "copied" : "default",
    editable,
    startDay: startDayOf(saved, month),
    ...(sourceMonth ? await readContents(tx, userId, sourceMonth) : await readDefaults(tx, userId)),
  };
}

type Contents = Pick<BudgetView, "income" | "saving" | "fixedCosts" | "categories">;

async function readContents(tx: Transaction, userId: string, month: BudgetMonth): Promise<Contents> {
  const [amounts] = await tx
    .select({ income: budgetMonth.income, saving: budgetMonth.saving })
    .from(budgetMonth)
    .where(and(eq(budgetMonth.userId, userId), eq(budgetMonth.month, month)));
  if (!amounts) throw new Error("저장한 달을 찾을 수 없습니다.");

  const fixedCosts = await tx
    .select({ name: budgetFixedCost.name, amount: budgetFixedCost.amount })
    .from(budgetFixedCost)
    .where(and(eq(budgetFixedCost.userId, userId), eq(budgetFixedCost.month, month)))
    .orderBy(asc(budgetFixedCost.position));

  const categories = await tx
    .select({ id: category.id, name: category.name, amount: budgetCategory.amount })
    .from(budgetCategory)
    .innerJoin(
      category,
      and(eq(category.userId, budgetCategory.userId), eq(category.id, budgetCategory.categoryId)),
    )
    .where(and(eq(budgetCategory.userId, userId), eq(budgetCategory.month, month)))
    .orderBy(asc(budgetCategory.position));

  return { ...amounts, fixedCosts, categories };
}

/** 기본 목록. 같은 이름의 항목을 이미 쓰고 있으면 그 `id`를 함께 돌려줍니다. */
async function readDefaults(tx: Transaction, userId: string): Promise<Contents> {
  const owned = await tx
    .select({ id: category.id, name: category.name })
    .from(category)
    .where(eq(category.userId, userId));
  const ids = new Map(owned.map(({ id, name }) => [name, id]));

  return {
    income: 0,
    saving: 0,
    fixedCosts: DEFAULT_FIXED_COSTS.map((name) => ({ name, amount: 0 })),
    categories: DEFAULT_CATEGORIES.map((name) => ({ id: ids.get(name) ?? null, name, amount: 0 })),
  };
}

export function readSavedMonths(tx: Transaction, userId: string): Promise<SavedMonth[]> {
  return tx
    .select({ month: budgetMonth.month, startDay: budgetMonth.startDay })
    .from(budgetMonth)
    .where(eq(budgetMonth.userId, userId));
}

/** 이번 달과 다음 달만 고칠 수 있습니다. */
function isEditable(month: BudgetMonth, currentMonth: BudgetMonth): boolean {
  return month === currentMonth || month === addMonths(currentMonth, 1);
}
