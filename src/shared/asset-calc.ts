import {
  ASSET_TYPES,
  hasPrincipal,
  MAX_ASSET_NAME_LENGTH,
  type Asset,
  type AssetInput,
  type AssetRecord,
  type AssetsView,
  type AssetSummary,
  type AssetType,
  type CompareUnit,
  type NetWorthChange,
} from "./asset";
import { MAX_AMOUNT } from "./budget";
import { isName, normalizeName } from "./budget-calc";
import { MIN_EXPENSE_DATE } from "./expense";
import { assertSafe, countDays, isRealDate } from "./expense-calc";

const DAY_MS = 24 * 60 * 60 * 1000;
const POINT_COUNT = 12;

/** 어느 날 자산 하나의 상태 */
export type Holding = { id: string; type: AssetType; value: number; principal: number | null };

/** 화면에서 바로 알려주기 위한 확인입니다. 서버에서도 같은 확인을 합니다. */
export function validateAsset(
  { name, type, record }: AssetInput,
  today: string,
): "invalid_input" | "future_date" | null {
  if (!isAssetName(name) || !ASSET_TYPES.includes(type)) return "invalid_input";
  return validateRecord(record, today, type);
}

/**
 * `today`는 한국 시간의 오늘입니다. 화면에서는 `AssetsView.today`를 넣습니다.
 * `type`을 넣으면 원금을 적을 수 있는 종류인지도 확인합니다.
 */
export function validateRecord(
  { date, value, principal }: AssetRecord,
  today: string,
  type?: AssetType,
): "invalid_input" | "future_date" | null {
  if (!isAmount(value) || (principal !== null && !isAmount(principal))) return "invalid_input";
  if (type && principal !== null && !hasPrincipal(type)) return "invalid_input";
  if (!isRealDate(date) || date < MIN_EXPENSE_DATE) return "invalid_input";
  return date > today ? "future_date" : null;
}

export const isAssetName = (name: string) => isName(normalizeName(name), MAX_ASSET_NAME_LENGTH);

const isAmount = (value: number) => Number.isInteger(value) && value >= 0 && value <= MAX_AMOUNT;

/** 최근 12개 기간의 마지막 날. 오래된 것부터이고, 지금 기간은 오늘입니다. */
export function periodEnds(today: string, unit: CompareUnit): string[] {
  // 날짜는 UTC로만 계산해 PC의 시간대에 영향받지 않습니다.
  const now = new Date(today);
  /** 지금 기간보다 `count`번 앞선 기간의 마지막 날 */
  const endOf = (count: number) => {
    if (unit === "month") return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1 - count, 0);
    const daysSinceSunday = now.getUTCDay() || 7;
    return now.getTime() - (daysSinceSunday + (count - 1) * 7) * DAY_MS;
  };

  const ends: string[] = [];
  for (let count = POINT_COUNT - 1; count > 0; count--) {
    ends.push(new Date(endOf(count)).toISOString().slice(0, 10));
  }
  return [...ends, today];
}

/** 직전 기간의 마지막 날 */
export function compareDate(today: string, unit: CompareUnit): string {
  return periodEnds(today, unit).at(-2)!;
}

/** `before`는 비교 시점, `now`는 지금의 상태입니다. */
export function summarizeNetWorth(since: string, before: Holding[], now: Holding[]): AssetSummary {
  return {
    netWorth: now.length === 0 ? null : totals(now).netWorth,
    change: before.length === 0 ? null : explainChange(since, before, now),
  };
}

/** 자산 화면에 필요한 모든 값. `assets`의 기록은 최근 날짜부터여야 합니다. */
export function summarizeAssets(
  assets: Omit<Asset, "daysSinceUpdate">[],
  today: string,
  unit: CompareUnit,
): AssetsView {
  // 자정 무렵에는 화면의 오늘보다 하루 뒤 기록이 이미 저장돼 있을 수 있습니다.
  // 목록과 합계가 어긋나지 않게 지금 금액은 항상 마지막 기록으로 봅니다.
  const now = assets.map((asset) => holding(asset, asset.records[0]!));
  const { assetTotal, debtTotal, netWorth } = totals(now);
  const since = compareDate(today, unit);

  return {
    today,
    unit,
    assetTotal,
    debtTotal,
    ...summarizeNetWorth(since, holdingsAt(assets, since), now),
    points: periodEnds(today, unit).map((date) => {
      const holdings = date === today ? now : holdingsAt(assets, date);
      const value = date === today ? netWorth : totals(holdings).netWorth;
      return { date, value: holdings.length === 0 ? null : value };
    }),
    assets: assets
      .map((asset) => ({
        ...asset,
        daysSinceUpdate: Math.max(0, countDays(asset.records[0]!.date, today) - 1),
      }))
      .sort(compareAssets),
  };
}

const holding = (
  { id, type }: Pick<Asset, "id" | "type">,
  { value, principal }: AssetRecord,
): Holding => ({ id, type, value, principal });

/** 그날까지의 마지막 기록. 첫 기록 전인 자산은 뺍니다. */
function holdingsAt(assets: Pick<Asset, "id" | "type" | "records">[], date: string): Holding[] {
  return assets.flatMap((asset) => {
    const record = asset.records.find((item) => item.date <= date);
    return record ? [holding(asset, record)] : [];
  });
}

function totals(holdings: Holding[]) {
  let assetTotal = 0;
  let debtTotal = 0;
  for (const { type, value } of holdings) {
    if (type === "debt") debtTotal += value;
    else assetTotal += value;
  }
  assertSafe(assetTotal);
  assertSafe(debtTotal);
  return { assetTotal, debtTotal, netWorth: assetTotal - debtTotal };
}

function explainChange(since: string, before: Holding[], now: Holding[]): NetWorthChange {
  const beforeById = new Map(before.map((item) => [item.id, item]));
  let contributed = 0;
  let grown = 0;
  let added = 0;
  let rest = 0;

  for (const { id, type, value, principal } of now) {
    const sign = type === "debt" ? -1 : 1;
    const past = beforeById.get(id);
    if (!past) {
      added += sign * value;
    } else if (principal !== null && past.principal !== null) {
      contributed += principal - past.principal;
      grown += value - principal - (past.value - past.principal);
    } else {
      rest += sign * (value - past.value);
    }
  }

  const total = totals(now).netWorth - totals(before).netWorth;
  [contributed, grown, added, rest, total].forEach(assertSafe);
  return { since, total, contributed, grown, added, rest };
}

type Sortable = Pick<Asset, "name" | "type" | "records">;

/** 종류 순서, 금액이 큰 순서, 이름순 */
function compareAssets(a: Sortable, b: Sortable): number {
  return (
    ASSET_TYPES.indexOf(a.type) - ASSET_TYPES.indexOf(b.type) ||
    b.records[0]!.value - a.records[0]!.value ||
    // localeCompare는 실행 환경의 언어 설정에 따라 순서가 달라집니다.
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}
