import type { AssetErrorCode, AssetInput, AssetRecordInput, AssetResult } from "@/shared/asset";
import { isAssetName, validateAsset, validateRecord } from "@/shared/asset-calc";

const ERROR_CODES: Record<AssetErrorCode, true> = {
  invalid_input: true,
  future_date: true,
  name_taken: true,
  too_many: true,
  already_saved: true,
  last_record: true,
  not_found: true,
  unauthorized: true,
  unavailable: true,
};

/** 기기 시계가 틀릴 수 있어 미래 날짜인지는 서버가 판단합니다. */
const ANY_DAY = "9999-12-31";

/**
 * 새 자산과 첫 기록을 저장합니다. `id`는 `crypto.randomUUID()`로 자산마다 한 번 만듭니다.
 * 실패해서 다시 보낼 때는 같은 `id`를 써야 두 번 저장되지 않습니다.
 */
export function createAsset(id: string, input: AssetInput): Promise<AssetResult> {
  return send("POST", "", { ...input, id }, () => validateAsset(input, ANY_DAY));
}

export function renameAsset(id: string, name: string): Promise<AssetResult> {
  return send("PUT", assetPath(id), { name }, () => (isAssetName(name) ? null : "invalid_input"));
}

export function deleteAsset(id: string): Promise<AssetResult> {
  return send("DELETE", assetPath(id));
}

/** 그 날짜의 기록이 없으면 만들고 있으면 덮어씁니다. */
export function saveRecord(id: string, date: string, input: AssetRecordInput): Promise<AssetResult> {
  return send("PUT", recordPath(id, date), input, () => validateRecord({ ...input, date }, ANY_DAY));
}

export function deleteRecord(id: string, date: string): Promise<AssetResult> {
  return send("DELETE", recordPath(id, date));
}

const assetPath = (id: string) => `/${encodeURIComponent(id)}`;
const recordPath = (id: string, date: string) =>
  `${assetPath(id)}/records/${encodeURIComponent(date)}`;

async function send(
  method: string,
  path: string,
  body?: object,
  validate?: () => AssetErrorCode | null,
): Promise<AssetResult> {
  try {
    const code = validate?.();
    if (code) return { ok: false, code };

    const response = await fetch(`/api/assets${path}`, {
      method,
      headers: body && { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as AssetResult | null;
    if (response.ok && result?.ok === true) return { ok: true };
    if (result?.ok === false && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code };
    }
  } catch {
    // 연결이 끊겼거나 응답이 JSON이 아닌 경우
  }
  return { ok: false, code: "unavailable" };
}
