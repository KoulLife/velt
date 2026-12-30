import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, lte, notInArray, or } from "drizzle-orm";
import { findAsset, findRecord, insertAsset, upsertRecord } from "@/server/asset/store";
import { loadAssetsView } from "@/server/asset/view";
import { seoulToday } from "@/server/budget/period";
import { lockUser } from "@/server/budget/store";
import type { Transaction } from "@/server/db/client";
import { category, mcpPrepared } from "@/server/db/schema";
import { checkImport, insertExpenses } from "@/server/expense/import";
import { loadHomeView } from "@/server/expense/view";
import {
  hasPrincipal,
  MAX_ASSETS,
  type AssetErrorCode,
  type AssetRecord,
  type AssetRecordInput,
  type AssetType,
} from "@/shared/asset";
import { isAssetName, validateRecord } from "@/shared/asset-calc";
import { normalizeName } from "@/shared/budget-calc";
import { validateExpense } from "@/shared/expense-calc";
import type { ImportItem } from "@/shared/expense-import";
import { cleanMemo, findExisting } from "@/shared/expense-import-calc";
import { TYPE_NAMES } from "./read-tools";
import { quote, quoteAll, ToolError, won, type ToolContext, type ToolOutput } from "./tool";

const LIFETIME_MS = 30 * 60 * 1000;
const MAX_PREPARED = 20;

/** 이름은 보여준 뒤에 바뀌지 않았는지 저장할 때 확인하려고 함께 둡니다. */
type PreparedExpense = ImportItem & { categoryName: string };

type PreparedRecord = {
  assetId: string;
  name: string;
  type: AssetType;
  isNew: boolean;
  record: AssetRecord;
  /** 같은 날짜에 이미 있어 덮어쓰는 기록 */
  replaces: AssetRecordInput | null;
};

type Content =
  | { kind: "expenses"; items: PreparedExpense[] }
  | { kind: "assets"; items: PreparedRecord[] };

// ---------------------------------------------------------------- 지출 준비

export type ExpenseLine = { date: string; amount: number; category: string; memo?: string };

export async function prepareExpenses(
  context: ToolContext,
  { expenses }: { expenses: ExpenseLine[] },
): Promise<ToolOutput> {
  requireWrite(context);
  const { database, user, now } = context;
  const { categoryOptions, today } = await loadHomeView(database, user.id, now);
  const options = new Map(categoryOptions.map((option) => [option.name, option]));

  const items = expenses.map((line, index): PreparedExpense => {
    const categoryName = normalizeName(line.category);
    const option = options.get(categoryName);
    if (!option) {
      throw new ToolError(
        `${index + 1}번째 지출의 ${quote(categoryName)} 항목이 없습니다. 쓸 수 있는 항목: ${quoteAll([...options.keys()])}. 어느 항목인지 확실하지 않으면 사용자에게 물어본 뒤 전체를 다시 준비하세요.`,
      );
    }
    const item = {
      id: randomUUID(),
      date: line.date,
      amount: line.amount,
      category: option.id === null ? { name: option.name } : { id: option.id },
      memo: cleanMemo(line.memo ?? ""),
      categoryName,
    };
    const invalid = validateExpense(item, today);
    if (invalid) throw new ToolError(describeInvalid(`${index + 1}번째 지출`, invalid, line.date, today));
    return item;
  });

  const checked = await checkImport(database, user.id, items, now);
  if (!checked.ok) throw new Error("준비한 지출을 확인하지 못했습니다.");
  const saved = findExisting(
    items.map(({ id, date, amount, memo }, index) => ({
      id,
      line: index + 1,
      date,
      amount,
      memo,
      memoShortened: false,
      raw: { date, amount: String(amount) },
      status: "ready",
    })),
    checked.existing,
  );

  const { id, expiresAt } = await store(context, { kind: "expenses", items });
  const total = items.reduce((sum, { amount }) => sum + amount, 0);
  const lines = items.map(({ id: itemId, date, amount, categoryName, memo }) => ({
    date,
    amount,
    category: categoryName,
    memo,
    looksAlreadySaved: saved.has(itemId),
  }));

  return {
    text: [
      `아직 저장하지 않았습니다. 지출 ${items.length}건, 합계 ${won(total)}`,
      ...lines.map(
        (line, index) =>
          `${index + 1}. ${line.date} ${won(line.amount)} ${quote(line.category)}${line.memo && ` ${quote(line.memo)}`}${line.looksAlreadySaved ? " ← 날짜와 금액이 같은 지출이 이미 있음" : ""}`,
      ),
      saved.size > 0
        ? `이미 있어 보이는 지출이 ${saved.size}건입니다. 다시 적을지 사용자에게 물어보고, 빼려면 나머지만 다시 준비하세요.`
        : "",
      nextStep(id, expiresAt),
    ]
      .filter(Boolean)
      .join("\n"),
    data: {
      preparedId: id,
      expiresAt: expiresAt.toISOString(),
      saved: false,
      count: items.length,
      total,
      alreadySavedCount: saved.size,
      expenses: lines,
      similarExpenses: checked.existing,
    },
  };
}

// ---------------------------------------------------------------- 자산 준비

export type AssetLine = {
  name: string;
  date: string;
  value: number;
  principal?: number | null;
  type?: AssetType;
};

export async function prepareAssetRecords(
  context: ToolContext,
  { records }: { records: AssetLine[] },
): Promise<ToolOutput> {
  requireWrite(context);
  const { database, user, now } = context;
  const { assets, today } = await loadAssetsView(database, user.id, undefined, now);
  type Known = { id: string; type: AssetType; records: AssetRecord[] };
  const known = new Map<string, Known>(assets.map((asset) => [asset.name, asset]));
  const names = assets.map(({ name }) => name);
  const seen = new Set<string>();

  const items = records.map((line, index): PreparedRecord => {
    const label = `${index + 1}번째 기록`;
    const name = normalizeName(line.name);
    if (!isAssetName(name)) {
      throw new ToolError(`${label}의 자산 이름이 올바르지 않습니다. 이름은 1~30자입니다.`);
    }
    let found = known.get(name);
    const isNew = !found;
    if (!found) {
      if (!line.type) {
        throw new ToolError(
          `${label}의 ${quote(name)} 자산이 없습니다. 있는 자산: ${quoteAll(names) || "없음"}. 새 자산이 맞으면 사용자에게 종류를 확인해 type을 넣고 전체를 다시 준비하세요.`,
        );
      }
      found = { id: randomUUID(), type: line.type, records: [] };
      known.set(name, found);
      if (known.size > MAX_ASSETS) {
        throw new ToolError(
          `자산은 ${MAX_ASSETS}개까지 적을 수 있어 새 자산을 더할 수 없습니다. 안 쓰는 자산은 Velt 화면에서 지워야 합니다.`,
        );
      }
    }
    if (line.type && line.type !== found.type) {
      throw new ToolError(
        `${label}의 ${quote(name)}은 이미 있는 ${TYPE_NAMES[found.type]}(${found.type}) 자산이라 종류를 바꿀 수 없습니다. 같은 자산이면 type을 빼고, 다른 자산이면 다른 이름을 쓰세요.`,
      );
    }
    if (seen.has(`${line.date} ${name}`)) {
      throw new ToolError(
        `${quote(name)}의 ${line.date} 기록이 두 번 있습니다. 어느 금액이 맞는지 사용자에게 물어본 뒤 하나만 넣어 다시 준비하세요.`,
      );
    }
    seen.add(`${line.date} ${name}`);

    // 원금을 빼먹었다고 적어 둔 원금이 사라지지 않게, 화면처럼 지난 값으로 채웁니다.
    const last = found.records.find(({ date }) => date <= line.date);
    const principal = line.principal === undefined ? (last?.principal ?? null) : line.principal;
    if (principal !== null && !hasPrincipal(found.type)) {
      throw new ToolError(
        `${label}의 ${quote(name)}은 ${TYPE_NAMES[found.type]}이라 원금을 적을 수 없습니다. principal을 빼고 다시 준비하세요.`,
      );
    }
    const record = { date: line.date, value: line.value, principal };
    const invalid = validateRecord(record, today, found.type);
    if (invalid) throw new ToolError(describeInvalid(label, invalid, line.date, today));

    const same = found.records.find(({ date }) => date === line.date);
    return {
      assetId: found.id,
      name,
      type: found.type,
      isNew,
      record,
      replaces: same ? { value: same.value, principal: same.principal } : null,
    };
  });

  const { id, expiresAt } = await store(context, { kind: "assets", items });
  const lines = items.map(({ name, type, isNew, record, replaces }) => ({
    name,
    type,
    ...record,
    isNewAsset: isNew,
    overwrites: replaces,
  }));
  const overwriteCount = lines.filter(({ overwrites }) => overwrites).length;
  const newAssetCount = lines.filter(({ isNewAsset }) => isNewAsset).length;
  const sumOf = (isDebt: boolean) =>
    items.reduce((sum, { type, record }) => sum + ((type === "debt") === isDebt ? record.value : 0), 0);
  const total = { assets: sumOf(false), debts: sumOf(true) };
  const paid = (principal: number | null) => (principal === null ? "" : `, 원금 ${won(principal)}`);

  return {
    text: [
      `아직 저장하지 않았습니다. 자산 기록 ${items.length}건, 적은 금액의 합계: 자산 ${won(total.assets)}, 빚 ${won(total.debts)}`,
      ...lines.map(({ name, type, date, value, principal, isNewAsset, overwrites }, index) =>
        [
          `${index + 1}. ${date} ${quote(name)} (${TYPE_NAMES[type]}) ${won(value)}${paid(principal)}`,
          isNewAsset ? " ← 새 자산" : "",
          overwrites ? ` ← 같은 날 기록 ${won(overwrites.value)}${paid(overwrites.principal)}을 덮어씀` : "",
        ].join(""),
      ),
      nextStep(id, expiresAt),
    ].join("\n"),
    data: {
      preparedId: id,
      expiresAt: expiresAt.toISOString(),
      saved: false,
      count: items.length,
      total,
      newAssetCount,
      overwriteCount,
      records: lines,
    },
  };
}

function describeInvalid(
  label: string,
  code: "invalid_input" | "future_date",
  date: string,
  today: string,
): string {
  return code === "future_date"
    ? `${label}의 날짜(${date})가 오늘(${today})보다 뒤입니다. 사용자에게 날짜를 확인한 뒤 전체를 다시 준비하세요.`
    : `${label}의 값이 올바르지 않습니다. 날짜는 2000-01-01부터 오늘까지 실제로 있는 날, 금액은 한도 안의 원 단위 정수여야 합니다. 확인한 뒤 전체를 다시 준비하세요.`;
}

const nextStep = (id: string, expiresAt: Date) =>
  `위 내용을 사용자에게 모두 보여주고 저장해도 되는지 물어보세요. 동의하면 save_prepared를 prepared_id ${id}로 부르세요. ${seoulTime(expiresAt)}(한국 시간)까지 저장할 수 있습니다.`;

const seoulTime = (date: Date) =>
  `${seoulToday(date)} ${new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(11, 16)}`;

async function store({ database, user, now }: ToolContext, content: Content) {
  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + LIFETIME_MS);
  await database.db.transaction(async (tx) => {
    if (!(await lockUser(tx, user.id))) throw new ToolError(EXPIRED);
    await tx.insert(mcpPrepared).values({ id, userId: user.id, content, expiresAt });
    const recent = tx
      .select({ id: mcpPrepared.id })
      .from(mcpPrepared)
      .where(and(eq(mcpPrepared.userId, user.id), gt(mcpPrepared.expiresAt, now)))
      .orderBy(desc(mcpPrepared.createdAt))
      .limit(MAX_PREPARED);
    await tx
      .delete(mcpPrepared)
      .where(
        and(
          eq(mcpPrepared.userId, user.id),
          or(lte(mcpPrepared.expiresAt, now), notInArray(mcpPrepared.id, recent)),
        ),
      );
  });
  return { id, expiresAt };
}

// ---------------------------------------------------------------- 저장

/** 만료, 다른 사용자의 것, 없는 번호를 구분하지 않습니다. */
const EXPIRED =
  "이 준비 번호로는 저장할 수 없습니다. 준비한 지 30분이 지났거나 없는 번호입니다. 내용을 다시 준비해 사용자에게 보여주고 동의를 받으세요.";

const PREPARE_AGAIN = "아무것도 저장하지 않았습니다. 다시 준비해 사용자에게 보여주고 동의를 받으세요.";

/** 모두 저장하거나 하나도 저장하지 않습니다. 같은 번호로 여러 번, 동시에 불러도 한 번만 저장합니다. */
export async function savePrepared(
  context: ToolContext,
  { prepared_id: id }: { prepared_id: string },
): Promise<ToolOutput> {
  requireWrite(context);
  const { database, user, now } = context;

  return database.db.transaction(async (tx) => {
    if (!(await lockUser(tx, user.id))) throw new ToolError(EXPIRED);
    const isTarget = and(eq(mcpPrepared.id, id), eq(mcpPrepared.userId, user.id));
    const [found] = await tx
      .select({ content: mcpPrepared.content, savedAt: mcpPrepared.savedAt })
      .from(mcpPrepared)
      .where(and(isTarget, gt(mcpPrepared.expiresAt, now)));
    if (!found) throw new ToolError(EXPIRED);

    const content = found.content as Content;
    const count = content.items.length;
    const what = content.kind === "expenses" ? "지출" : "자산 기록";
    // 저장한 뒤 사용자가 화면에서 고치거나 지운 내용을 되돌리지 않도록 다시 저장하지 않습니다.
    if (found.savedAt) {
      return {
        text: `앞서 이미 저장한 준비입니다. ${what} ${count}건은 한 번만 저장됐습니다.`,
        data: { kind: content.kind, count, alreadySaved: true },
      };
    }

    // 여기서 오류를 던지면 앞서 저장한 줄까지 모두 취소됩니다.
    if (content.kind === "expenses") await saveExpenses(tx, user.id, content.items);
    else await saveRecords(tx, user.id, content.items);
    await tx.update(mcpPrepared).set({ savedAt: now }).where(isTarget);
    return {
      text: `${what} ${count}건을 저장했습니다. 고치거나 지우려면 Velt 화면에서 해야 합니다.`,
      data: { kind: content.kind, count, alreadySaved: false },
    };
  });
}

async function saveExpenses(tx: Transaction, userId: string, items: PreparedExpense[]) {
  const ids = items.flatMap((item) => ("id" in item.category ? [item.category.id] : []));
  const rows = await tx
    .select({ id: category.id, name: category.name })
    .from(category)
    .where(and(eq(category.userId, userId), inArray(category.id, ids)));
  const names = new Map(rows.map(({ id, name }) => [id, name]));
  for (const { category: ref, categoryName } of items) {
    if ("id" in ref && names.get(ref.id) !== categoryName) {
      throw new ToolError(`준비한 뒤에 ${quote(categoryName)} 항목이 바뀌었습니다. ${PREPARE_AGAIN}`);
    }
  }
  const result = await insertExpenses(tx, userId, items);
  if (!result.ok) throw new ToolError(`준비한 뒤에 지출 항목이 바뀌었습니다. ${PREPARE_AGAIN}`);
}

const ASSET_REASONS: Partial<Record<AssetErrorCode, string>> = {
  name_taken: "준비한 뒤에 같은 이름의 자산이 생겼습니다.",
  too_many: `자산은 ${MAX_ASSETS}개까지 적을 수 있습니다. 안 쓰는 자산은 Velt 화면에서 지워야 합니다.`,
};

async function saveRecords(tx: Transaction, userId: string, items: PreparedRecord[]) {
  for (const { assetId, name, type, isNew, record, replaces } of items) {
    if (!isNew) {
      const current = await findAsset(tx, userId, assetId);
      const existing = await findRecord(tx, userId, assetId, record.date);
      // 사용자에게 보여주지 않은 기록을 덮어쓰지 않습니다.
      if (
        current?.name !== name ||
        existing?.value !== replaces?.value ||
        existing?.principal !== replaces?.principal
      ) {
        throw new ToolError(`준비한 뒤에 ${quote(name)} 자산이나 그날의 기록이 바뀌었습니다. ${PREPARE_AGAIN}`);
      }
    }
    const result = isNew
      ? await insertAsset(tx, userId, assetId, { name, type, record })
      : await upsertRecord(tx, userId, assetId, record);
    if (!result.ok) {
      const reason = ASSET_REASONS[result.code] ?? "준비한 뒤에 자산이 바뀌었습니다.";
      throw new ToolError(`${quote(name)}: ${reason} ${PREPARE_AGAIN}`);
    }
  }
}

/** 도구 목록에서 빼는 것과 별개로, 저장하는 함수마다 권한을 확인합니다. */
function requireWrite({ user }: ToolContext): void {
  if (user.permission !== "write") {
    throw new ToolError(
      '이 연결은 "보기만" 할 수 있어 저장할 수 없습니다. 적으려면 Velt 설정에서 "보기와 적기" 연결을 새로 만들어야 한다고 사용자에게 알려 주세요.',
    );
  }
}
