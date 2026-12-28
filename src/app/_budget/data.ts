import { requireUser } from "@/app/_auth/session";
import { loadBudgetView } from "@/server/budget/store";
import { getDatabase } from "@/server/db/client";
import type { BudgetView } from "@/shared/budget";

/**
 * 로그인한 사용자의 한 달 예산입니다. `month`가 없거나 잘못됐으면 이번 달입니다.
 * 로그인하지 않았으면 `/login`으로 이동하고, 데이터베이스에 연결할 수 없으면 오류를 냅니다.
 */
export async function loadBudget(month?: string): Promise<BudgetView> {
  const { id } = await requireUser();
  return loadBudgetView(getDatabase(), id, month);
}
