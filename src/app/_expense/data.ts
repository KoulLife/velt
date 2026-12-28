import { requireUser } from "@/app/_auth/session";
import { getDatabase } from "@/server/db/client";
import { loadExpensesView, loadHomeView } from "@/server/expense/view";
import type { ExpensesView, HomeView } from "@/shared/expense";

/**
 * 로그인한 사용자의 이번 달 홈입니다.
 * 로그인하지 않았으면 `/login`으로 이동하고, 데이터베이스에 연결할 수 없으면 오류를 냅니다.
 */
export async function loadHome(): Promise<HomeView> {
  const { id } = await requireUser();
  return loadHomeView(getDatabase(), id);
}

/**
 * 한 달의 지출 내역입니다. `month`가 없거나 잘못됐거나 이번 달보다 뒤면 이번 달,
 * `categoryId`가 없거나 잘못됐으면 전체입니다.
 */
export async function loadExpenses(month?: string, categoryId?: string): Promise<ExpensesView> {
  const { id } = await requireUser();
  return loadExpensesView(getDatabase(), id, { month, categoryId });
}
