import { requireUser } from "@/app/_auth/session";
import { loadAssetSummaryView, loadAssetsView } from "@/server/asset/view";
import { getDatabase } from "@/server/db/client";
import type { AssetsView, AssetSummary } from "@/shared/asset";

/**
 * 로그인한 사용자의 자산 화면입니다. `unit`이 `week`가 아니면 월입니다.
 * 로그인하지 않았으면 `/login`으로 이동하고, 데이터베이스에 연결할 수 없으면 오류를 냅니다.
 */
export async function loadAssets(unit?: string): Promise<AssetsView> {
  const { id } = await requireUser();
  return loadAssetsView(getDatabase(), id, unit);
}

/** 홈 카드에 쓸 순자산과 지난달 말보다 달라진 금액입니다. */
export async function loadAssetSummary(): Promise<AssetSummary> {
  const { id } = await requireUser();
  return loadAssetSummaryView(getDatabase(), id);
}
