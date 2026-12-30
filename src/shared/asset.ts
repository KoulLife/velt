export const ASSET_TYPES = ["cash", "saving", "invest", "other", "debt"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const MAX_ASSET_NAME_LENGTH = 30;
export const MAX_ASSETS = 100;

/** 원금을 적을 수 있는 종류 */
export const hasPrincipal = (type: AssetType): boolean =>
  type === "saving" || type === "invest" || type === "other";

export type AssetRecordInput = {
  /** 현재 금액. 빚은 남은 빚을 양수로 적습니다. */
  value: number;
  /** 지금까지 넣은 돈. 적지 않았거나 현금과 빚이면 `null` */
  principal: number | null;
};

export type AssetRecord = AssetRecordInput & {
  /** 예: `2026-12-30` */
  date: string;
};

export type AssetInput = {
  name: string;
  type: AssetType;
  record: AssetRecord;
};

export type Asset = {
  id: string;
  name: string;
  type: AssetType;
  /** 최근 날짜부터. 항상 하나 이상 있습니다. */
  records: AssetRecord[];
  /** 마지막 기록 뒤로 지난 날 수. 오늘 적었으면 0 */
  daysSinceUpdate: number;
};

export type CompareUnit = "month" | "week";

/** 네 가지 이유를 더하면 항상 `total`과 같습니다. 순자산이 줄면 음수입니다. */
export type NetWorthChange = {
  /** 비교 시점. 직전 기간의 마지막 날 */
  since: string;
  total: number;
  /** 넣은 돈 */
  contributed: number;
  /** 불어난 돈 */
  grown: number;
  /** 새로 적은 자산 */
  added: number;
  /** 그 밖의 변화 */
  rest: number;
};

export type NetWorthPoint = {
  /** 기간의 마지막 날. 지금 기간은 오늘 */
  date: string;
  /** 아직 아무 기록도 없으면 `null` */
  value: number | null;
};

export type AssetSummary = {
  /** 자산을 하나도 적지 않았으면 `null` */
  netWorth: number | null;
  /** 지난달 말과 비교. 그때 기록이 없으면 `null` */
  change: NetWorthChange | null;
};

export type AssetsView = AssetSummary & {
  /** 한국 시간의 오늘 */
  today: string;
  unit: CompareUnit;
  /** 빚이 아닌 자산의 합 */
  assetTotal: number;
  debtTotal: number;
  /** 최근 12개 기간. 오래된 것부터 */
  points: NetWorthPoint[];
  /** 종류 순서, 같은 종류에서는 금액이 큰 순서, 같으면 이름순 */
  assets: Asset[];
};

export type AssetErrorCode =
  | "invalid_input"
  | "future_date"
  | "name_taken"
  | "too_many"
  | "already_saved"
  | "last_record"
  | "not_found"
  | "unauthorized"
  | "unavailable";

export type AssetResult = { ok: true } | { ok: false; code: AssetErrorCode };
