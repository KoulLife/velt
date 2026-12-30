import { and, desc, eq, lte, sql } from "drizzle-orm";
import { seoulToday } from "@/server/budget/period";
import type { Database, Transaction } from "@/server/db/client";
import { asset, assetRecord } from "@/server/db/schema";
import { readSnapshot } from "@/server/db/snapshot";
import type { AssetRecord, AssetsView, AssetSummary } from "@/shared/asset";
import { compareDate, summarizeAssets, summarizeNetWorth, type Holding } from "@/shared/asset-calc";

const SCOPE = { scope: "asset", message: "자산을 불러올 수 없습니다." };

export function loadAssetsView(
  database: Database,
  userId: string,
  unit?: string,
  now: Date = new Date(),
): Promise<AssetsView> {
  return readSnapshot(database, SCOPE, async (tx) => {
    const assets = await tx
      .select({ id: asset.id, name: asset.name, type: asset.type })
      .from(asset)
      .where(eq(asset.userId, userId));
    const rows = await tx
      .select({
        assetId: assetRecord.assetId,
        date: assetRecord.recordedOn,
        value: assetRecord.value,
        principal: assetRecord.principal,
      })
      .from(assetRecord)
      .where(eq(assetRecord.userId, userId))
      .orderBy(desc(assetRecord.assetId), desc(assetRecord.recordedOn));

    const records = new Map<string, AssetRecord[]>(assets.map(({ id }) => [id, []]));
    for (const { assetId, ...record } of rows) records.get(assetId)!.push(record);

    return summarizeAssets(
      assets.map((item) => ({ ...item, records: records.get(item.id)! })),
      seoulToday(now),
      unit === "week" ? "week" : "month",
    );
  });
}

/** 홈에서 쓰므로 기록을 모두 읽지 않고 자산마다 두 시점의 기록만 읽습니다. */
export function loadAssetSummaryView(
  database: Database,
  userId: string,
  now: Date = new Date(),
): Promise<AssetSummary> {
  return readSnapshot(database, SCOPE, async (tx) => {
    const since = compareDate(seoulToday(now), "month");
    return summarizeNetWorth(
      since,
      await readHoldings(tx, userId, since),
      await readHoldings(tx, userId),
    );
  });
}

/** `until`까지의 마지막 기록. 없으면 가장 최근 기록입니다. */
function readHoldings(tx: Transaction, userId: string, until?: string): Promise<Holding[]> {
  const last = tx
    .select({ value: assetRecord.value, principal: assetRecord.principal })
    .from(assetRecord)
    .where(
      and(
        eq(assetRecord.userId, asset.userId),
        eq(assetRecord.assetId, asset.id),
        until === undefined ? undefined : lte(assetRecord.recordedOn, until),
      ),
    )
    .orderBy(desc(assetRecord.recordedOn))
    .limit(1)
    .as("last");
  return tx
    .select({ id: asset.id, type: asset.type, value: last.value, principal: last.principal })
    .from(asset)
    .innerJoinLateral(last, sql`true`)
    .where(eq(asset.userId, userId));
}
