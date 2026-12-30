import { findSessionUser } from "@/server/auth/session";
import { getDatabase, type Database } from "@/server/db/client";
import { isTrustedOrigin, readJson } from "@/server/http";
import { logError } from "@/server/log";
import {
  ASSET_TYPES,
  type AssetErrorCode,
  type AssetInput,
  type AssetRecordInput,
  type AssetResult,
} from "@/shared/asset";
import { createAsset, deleteAsset, deleteRecord, renameAsset, saveRecord } from "./store";

const BODY_MAX_BYTES = 8 * 1024;

const STATUS: Record<AssetErrorCode, number> = {
  invalid_input: 400,
  future_date: 400,
  name_taken: 409,
  too_many: 409,
  already_saved: 409,
  last_record: 409,
  not_found: 404,
  unauthorized: 401,
  unavailable: 503,
};

const invalidInput: AssetResult = { ok: false, code: "invalid_input" };

export function handleCreateAsset(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const body = await readJson(request, BODY_MAX_BYTES);
    const input = readAssetInput(body);
    if (!input || !isRecord(body) || typeof body.id !== "string") return invalidInput;
    return createAsset(database, userId, body.id, input, now);
  });
}

export function handleRenameAsset(request: Request, id: string): Promise<Response> {
  return handle(request, async (database, userId) => {
    const body = await readJson(request, BODY_MAX_BYTES);
    if (!isRecord(body) || typeof body.name !== "string") return invalidInput;
    return renameAsset(database, userId, id, body.name);
  });
}

export function handleDeleteAsset(request: Request, id: string): Promise<Response> {
  return handle(request, (database, userId) => deleteAsset(database, userId, id));
}

export function handleSaveRecord(
  request: Request,
  id: string,
  date: string,
  now: Date = new Date(),
): Promise<Response> {
  return handle(request, async (database, userId) => {
    const input = readRecordInput(await readJson(request, BODY_MAX_BYTES));
    return input ? saveRecord(database, userId, id, date, input, now) : invalidInput;
  });
}

export function handleDeleteRecord(request: Request, id: string, date: string): Promise<Response> {
  return handle(request, (database, userId) => deleteRecord(database, userId, id, date));
}

async function handle(
  request: Request,
  action: (database: Database, userId: string) => Promise<AssetResult>,
): Promise<Response> {
  try {
    if (!isTrustedOrigin(request, "asset")) return respond({ ok: false, code: "unavailable" }, 403);

    const user = await findSessionUser(request.headers);
    if (!user) return respond({ ok: false, code: "unauthorized" });

    return respond(await action(getDatabase(), user.id));
  } catch (error) {
    logError("asset", "저장 실패", error);
    return respond({ ok: false, code: "unavailable" });
  }
}

function respond(result: AssetResult, status = result.ok ? 200 : STATUS[result.code]): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

/** 형식만 확인합니다. 값의 범위는 `validateAsset`과 `validateRecord`가 확인합니다. */
function readAssetInput(body: unknown): AssetInput | null {
  if (!isRecord(body) || !isRecord(body.record)) return null;
  const { name } = body;
  const { date } = body.record;
  const type = ASSET_TYPES.find((item) => item === body.type);
  const record = readRecordInput(body.record);
  if (typeof name !== "string" || typeof date !== "string" || !type || !record) return null;
  return { name, type, record: { ...record, date } };
}

function readRecordInput(body: unknown): AssetRecordInput | null {
  if (!isRecord(body)) return null;
  const { value, principal } = body;
  if (typeof value !== "number") return null;
  if (typeof principal !== "number" && principal !== null) return null;
  return { value, principal };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
