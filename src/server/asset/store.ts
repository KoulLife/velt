import { and, eq, ne } from "drizzle-orm";
import { seoulToday } from "@/server/budget/period";
import { lockUser } from "@/server/budget/store";
import type { Database, Transaction } from "@/server/db/client";
import { asset, assetRecord, deletedAsset } from "@/server/db/schema";
import { UUID } from "@/server/expense/store";
import {
  hasPrincipal,
  MAX_ASSETS,
  type AssetErrorCode,
  type AssetInput,
  type AssetRecord,
  type AssetRecordInput,
  type AssetResult,
} from "@/shared/asset";
import { isAssetName, validateAsset, validateRecord } from "@/shared/asset-calc";
import { normalizeName } from "@/shared/budget-calc";
import { isRealDate } from "@/shared/expense-calc";

const fail = (code: AssetErrorCode): AssetResult => ({ ok: false, code });
const done: AssetResult = { ok: true };

export async function createAsset(
  database: Database,
  userId: string,
  id: string,
  input: AssetInput,
  now: Date = new Date(),
): Promise<AssetResult> {
  if (!UUID.test(id)) return fail("invalid_input");
  const invalid = validateAsset(input, seoulToday(now));
  if (invalid) return fail(invalid);

  return write(database, userId, (tx) => insertAsset(tx, userId, id, input));
}

/** 값을 확인하고 사용자를 잠근 뒤에 부릅니다. 저장하지 못하면 아무것도 바꾸지 않습니다. */
export async function insertAsset(
  tx: Transaction,
  userId: string,
  id: string,
  input: AssetInput,
): Promise<AssetResult> {
  const name = normalizeName(input.name);
  const { type, record } = input;

  // 응답이 끊겨 다시 보낸 요청인지 먼저 확인해야 이름 중복으로 잘못 알리지 않습니다.
  const [deleted] = await tx
    .select({ id: deletedAsset.id })
    .from(deletedAsset)
    .where(and(eq(deletedAsset.userId, userId), eq(deletedAsset.id, id)));
  if (deleted) return fail("already_saved");

  const existing = await findAsset(tx, userId, id);
  if (existing) {
    const saved = await findRecord(tx, userId, id, record.date);
    const same =
      existing.name === name &&
      existing.type === type &&
      saved?.value === record.value &&
      saved.principal === record.principal;
    return same ? done : fail("already_saved");
  }

  if (await isNameTaken(tx, userId, id, name)) return fail("name_taken");
  if ((await tx.$count(asset, eq(asset.userId, userId))) >= MAX_ASSETS) return fail("too_many");

  await tx.insert(asset).values({ userId, id, name, type });
  return upsertRecord(tx, userId, id, record);
}

export async function renameAsset(
  database: Database,
  userId: string,
  id: string,
  newName: string,
): Promise<AssetResult> {
  if (!isAssetName(newName)) return fail("invalid_input");
  if (!UUID.test(id)) return fail("not_found");

  return write(database, userId, async (tx) => {
    const name = normalizeName(newName);
    if (!(await findAsset(tx, userId, id))) return fail("not_found");
    if (await isNameTaken(tx, userId, id, name)) return fail("name_taken");
    await tx.update(asset).set({ name }).where(isAsset(userId, id));
    return done;
  });
}

export async function deleteAsset(
  database: Database,
  userId: string,
  id: string,
): Promise<AssetResult> {
  if (!UUID.test(id)) return fail("not_found");

  return write(database, userId, async (tx) => {
    if (!(await findAsset(tx, userId, id))) return fail("not_found");
    await tx.delete(asset).where(isAsset(userId, id));
    await tx.insert(deletedAsset).values({ userId, id });
    return done;
  });
}

/** 그 날짜의 기록이 없으면 만들고 있으면 덮어씁니다. */
export async function saveRecord(
  database: Database,
  userId: string,
  id: string,
  date: string,
  { value, principal }: AssetRecordInput,
  now: Date = new Date(),
): Promise<AssetResult> {
  const record = { date, value, principal };
  const invalid = validateRecord(record, seoulToday(now));
  if (invalid) return fail(invalid);
  if (!UUID.test(id)) return fail("not_found");

  return write(database, userId, (tx) => upsertRecord(tx, userId, id, record));
}

/** 값을 확인하고 사용자를 잠근 뒤에 부릅니다. 저장하지 못하면 아무것도 바꾸지 않습니다. */
export async function upsertRecord(
  tx: Transaction,
  userId: string,
  id: string,
  { date, value, principal }: AssetRecord,
): Promise<AssetResult> {
  const found = await findAsset(tx, userId, id);
  if (!found) return fail("not_found");
  if (principal !== null && !hasPrincipal(found.type)) return fail("invalid_input");

  await tx
    .insert(assetRecord)
    .values({ userId, assetId: id, assetType: found.type, recordedOn: date, value, principal })
    .onConflictDoUpdate({
      target: [assetRecord.userId, assetRecord.assetId, assetRecord.recordedOn],
      set: { value, principal },
    });
  return done;
}

export async function deleteRecord(
  database: Database,
  userId: string,
  id: string,
  date: string,
): Promise<AssetResult> {
  if (!UUID.test(id) || !isRealDate(date)) return fail("not_found");

  return write(database, userId, async (tx) => {
    const target = isRecordOf(userId, id, date);
    if ((await tx.$count(assetRecord, target)) === 0) return fail("not_found");
    const count = await tx.$count(
      assetRecord,
      and(eq(assetRecord.userId, userId), eq(assetRecord.assetId, id)),
    );
    if (count === 1) return fail("last_record");
    await tx.delete(assetRecord).where(target);
    return done;
  });
}

/** 같은 사용자의 저장을 한 번에 하나씩 처리해, 확인한 뒤 저장하기 전에 내용이 바뀌지 않습니다. */
function write(
  { db }: Database,
  userId: string,
  action: (tx: Transaction) => Promise<AssetResult>,
): Promise<AssetResult> {
  return db.transaction(async (tx) =>
    (await lockUser(tx, userId)) ? action(tx) : fail("unauthorized"),
  );
}

export async function findAsset(tx: Transaction, userId: string, id: string) {
  const [found] = await tx
    .select({ name: asset.name, type: asset.type })
    .from(asset)
    .where(isAsset(userId, id));
  return found;
}

export async function findRecord(tx: Transaction, userId: string, id: string, date: string) {
  const [found] = await tx
    .select({ value: assetRecord.value, principal: assetRecord.principal })
    .from(assetRecord)
    .where(isRecordOf(userId, id, date));
  return found;
}

/** 다른 자산이 이미 쓰는 이름인지 확인합니다. */
async function isNameTaken(tx: Transaction, userId: string, id: string, name: string) {
  const others = and(eq(asset.userId, userId), eq(asset.name, name), ne(asset.id, id));
  return (await tx.$count(asset, others)) > 0;
}

const isAsset = (userId: string, id: string) => and(eq(asset.userId, userId), eq(asset.id, id));

const isRecordOf = (userId: string, id: string, date: string) =>
  and(
    eq(assetRecord.userId, userId),
    eq(assetRecord.assetId, id),
    eq(assetRecord.recordedOn, date),
  );
