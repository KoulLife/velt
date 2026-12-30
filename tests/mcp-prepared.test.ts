import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAsset, deleteAsset, renameAsset, saveRecord } from "@/server/asset/store";
import { loadAssetsView } from "@/server/asset/view";
import { handleAuthRequest } from "@/server/auth/handler";
import { saveBudgetMonth } from "@/server/budget/store";
import { createExpense, deleteExpense } from "@/server/expense/store";
import { loadExpensesView } from "@/server/expense/view";
import { handleMcp } from "@/server/mcp/handler";
import { createMcpKey } from "@/server/mcp/keys";
import { prepareAssetRecords, prepareExpenses, savePrepared } from "@/server/mcp/prepared";
import { ToolError } from "@/server/mcp/tool";
import {
  bindTestAuthContext,
  createTestDatabase,
  makeAuthRequest,
  TEST_AUTH_ORIGIN,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

const BASE_NOW = new Date("2026-12-30T03:00:00Z"); // 2026-12-30 12:00 KST
const TEST_HOST = new URL(TEST_AUTH_ORIGIN).host;

async function callMcpToolRaw(
  bearer: string,
  name: string,
  args: Record<string, unknown>,
  now: Date = BASE_NOW,
): Promise<{
  status: number;
  rpcError?: { code: number; message: string };
  isError: boolean;
  text: string;
  data?: Record<string, unknown>;
}> {
  const req = new Request(`${TEST_AUTH_ORIGIN}/api/mcp`, {
    method: "POST",
    headers: {
      host: TEST_HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const res = await handleMcp(req, now);
  const contentType = res.headers.get("content-type") ?? "";
  const raw = await res.text();
  const payload = contentType.includes("text/event-stream")
    ? JSON.parse(
        raw
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .pop()!,
      )
    : JSON.parse(raw);

  if (payload.error) {
    return { status: res.status, rpcError: payload.error, isError: true, text: payload.error.message };
  }
  const result = payload.result as {
    isError?: boolean;
    content: Array<{ text: string }>;
    structuredContent?: Record<string, unknown>;
  };
  return {
    status: res.status,
    isError: result.isError === true,
    text: result.content.map((c) => c.text).join("\n"),
    data: result.structuredContent,
  };
}

describe("MCP 두 단계 저장 (prepare_expenses, prepare_asset_records, save_prepared)", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("mcp_prepared");
    restoreEnv = bindTestAuthContext(dbHandle.database);
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "mcp_prepared", "mcp_key", "asset_record", "asset", "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user", "rate_limit", "login_lock" CASCADE',
    );
  });

  afterAll(async () => {
    restoreEnv?.();
    await dbHandle?.cleanup();
  });

  async function createUser(email: string) {
    const res = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email, password: "password1234" }),
      "sign-up/email",
    );
    expect(res.status).toBe(200);
    const { rows } = await dbHandle.database.pool.query<{ id: string }>(
      `SELECT id FROM "user" WHERE email = $1`,
      [email],
    );
    const userId = rows[0]!.id;
    const readKey = await createMcpKey(
      dbHandle.database,
      userId,
      { name: "보기키", permission: "read" },
      BASE_NOW,
    );
    const writeKey = await createMcpKey(
      dbHandle.database,
      userId,
      { name: "쓰기키", permission: "write" },
      BASE_NOW,
    );
    if (!readKey.ok || !writeKey.ok) throw new Error("키 생성 실패");
    return {
      userId,
      readKeyId: readKey.key.id,
      readSecret: readKey.secret,
      writeKeyId: writeKey.key.id,
      writeSecret: writeKey.secret,
    };
  }

  it("준비만으로는 저장되지 않고, 보기 키로는 도구 이름을 직접 불러도 준비와 저장 모두 거절된다", async () => {
    const user = await createUser("mcp-readonly@example.com");

    // 쓰기 키로 준비 -> DB에 지출/자산이 저장되지 않음
    const prepExp = await callMcpToolRaw(user.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 15_000, category: "식비", memo: "점심" }],
    });
    expect(prepExp.isError).toBe(false);
    expect(prepExp.data!.saved).toBe(false);
    const preparedId = prepExp.data!.preparedId as string;

    const expView = await loadExpensesView(dbHandle.database, user.userId, {}, BASE_NOW);
    expect(expView.expenses).toHaveLength(0);

    // 보기 키로 프로토콜에서 도구 이름을 직접 불러도 모두 거절
    const readPrepExp = await callMcpToolRaw(user.readSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 5_000, category: "식비" }],
    });
    expect(readPrepExp.isError).toBe(true);

    const readPrepAsset = await callMcpToolRaw(user.readSecret, "prepare_asset_records", {
      records: [{ name: "현금", type: "cash", date: "2026-12-30", value: 100_000 }],
    });
    expect(readPrepAsset.isError).toBe(true);

    const readSave = await callMcpToolRaw(user.readSecret, "save_prepared", {
      prepared_id: preparedId,
    });
    expect(readSave.isError).toBe(true);

    // 함수 직접 호출에도 requireWrite가 막음
    const readCtx = {
      database: dbHandle.database,
      user: { id: user.userId, keyId: user.readKeyId, permission: "read" as const },
      now: BASE_NOW,
    };
    await expect(
      prepareExpenses(readCtx, { expenses: [{ date: "2026-12-30", amount: 5_000, category: "식비" }] }),
    ).rejects.toThrow(ToolError);
    await expect(
      prepareAssetRecords(readCtx, {
        records: [{ name: "현금", type: "cash", date: "2026-12-30", value: 100_000 }],
      }),
    ).rejects.toThrow(ToolError);
    await expect(savePrepared(readCtx, { prepared_id: preparedId })).rejects.toThrow(ToolError);
  });

  it("지출 준비 입력 경계값(없는 항목, 미래 날짜, 0원, 50/51건)과 이미 있는 지출 표시를 확인한다", async () => {
    const user = await createUser("mcp-exp-prep@example.com");

    // 기존 지출 1건
    await createExpense(
      dbHandle.database,
      user.userId,
      randomUUID(),
      { date: "2026-12-29", amount: 12_000, category: { name: "식비" }, memo: "기존밥" },
      BASE_NOW,
    );

    // 없는 항목
    const badCat = await callMcpToolRaw(user.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 10_000, category: "없는항목" }],
    });
    expect(badCat.isError).toBe(true);

    // 미래 날짜
    const future = await callMcpToolRaw(user.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-31", amount: 10_000, category: "식비" }],
    });
    expect(future.isError).toBe(true);

    // 0원
    const zero = await callMcpToolRaw(user.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 0, category: "식비" }],
    });
    expect(zero.isError).toBe(true);

    // 51건 거절
    const items51 = Array.from({ length: 51 }, () => ({
      date: "2026-12-30",
      amount: 1_000,
      category: "식비",
    }));
    const res51 = await callMcpToolRaw(user.writeSecret, "prepare_expenses", { expenses: items51 });
    expect(res51.isError).toBe(true);

    // 50건 허용 + 이미 있는 지출 표시 확인
    const items50 = [
      { date: "2026-12-29", amount: 12_000, category: "식비", memo: "중복의심" },
      ...Array.from({ length: 49 }, (_, i) => ({
        date: "2026-12-30",
        amount: 1_000 + i,
        category: "식비",
      })),
    ];
    const res50 = await callMcpToolRaw(user.writeSecret, "prepare_expenses", { expenses: items50 });
    expect(res50.isError).toBe(false);
    expect(res50.data!.count).toBe(50);
    expect(res50.data!.alreadySavedCount).toBe(1);
    const lines = res50.data!.expenses as Array<{ looksAlreadySaved: boolean }>;
    expect(lines[0]!.looksAlreadySaved).toBe(true);
    expect(lines[1]!.looksAlreadySaved).toBe(false);
  });

  it("자산 준비: 같은 날 덮어쓰기 표시, 원금 이어 쓰기, 현금·빚 원금 거절, 100개 제한을 확인한다", async () => {
    const user = await createUser("mcp-asset-prep@example.com");

    // 기존 투자 자산 (2026-12-20 원금 1,000,000 / 평가 1,100,000)
    const investId = randomUUID();
    await createAsset(
      dbHandle.database,
      user.userId,
      investId,
      {
        name: "미국주식",
        type: "invest",
        record: { date: "2026-12-20", value: 1_100_000, principal: 1_000_000 },
      },
      BASE_NOW,
    );

    // 현금/빚 원금 거절
    const cashPrincipal = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [{ name: "지갑", type: "cash", date: "2026-12-30", value: 50_000, principal: 50_000 }],
    });
    expect(cashPrincipal.isError).toBe(true);

    const debtPrincipal = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [{ name: "대출", type: "debt", date: "2026-12-30", value: 100_000, principal: 100_000 }],
    });
    expect(debtPrincipal.isError).toBe(true);

    // 같은 날 덮어쓰기 표시 + principal 생략 시 직전 원금 이어 쓰기
    const prepOverwrite = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [
        { name: "미국주식", date: "2026-12-20", value: 1_150_000 },
        { name: "미국주식", date: "2026-12-30", value: 1_200_000 },
      ],
    });
    expect(prepOverwrite.isError).toBe(false);
    expect(prepOverwrite.data!.overwriteCount).toBe(1);
    const records = prepOverwrite.data!.records as Array<{
      date: string;
      principal: number | null;
      overwrites: { value: number; principal: number | null } | null;
    }>;
    expect(records[0]!.overwrites).toEqual({ value: 1_100_000, principal: 1_000_000 });
    expect(records[0]!.principal).toBe(1_000_000);
    expect(records[1]!.overwrites).toBeNull();
    expect(records[1]!.principal).toBe(1_000_000);

    // 자산 100개 제한: 기존 1개 + 99개 직접 추가 = 100개 -> 101번째 새 자산 준비 거절
    for (let i = 1; i <= 99; i++) {
      await createAsset(
        dbHandle.database,
        user.userId,
        randomUUID(),
        {
          name: `자산${i}`,
          type: "cash",
          record: { date: "2026-12-30", value: 10_000, principal: null },
        },
        BASE_NOW,
      );
    }
    const over100 = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [{ name: "101번째자산", type: "cash", date: "2026-12-30", value: 10_000 }],
    });
    expect(over100.isError).toBe(true);
  });

  it("동시 저장 10번에 한 번만 저장되고, 30분 직전 성공·직후 만료, 타인 번호 거절, 20개 초과 준비 삭제를 확인한다", async () => {
    const userA = await createUser("mcp-save-a@example.com");
    const userB = await createUser("mcp-save-b@example.com");

    // 1. 동시 저장 10번 -> DB에 지출 1건만, alreadySaved=false 1번 + true 9번
    const prep1 = await callMcpToolRaw(userA.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 33_000, category: "식비", memo: "동시저장" }],
    });
    const id1 = prep1.data!.preparedId as string;

    const saves = await Promise.all(
      Array.from({ length: 10 }, () =>
        callMcpToolRaw(userA.writeSecret, "save_prepared", { prepared_id: id1 }),
      ),
    );
    expect(saves.every((s) => !s.isError)).toBe(true);
    expect(saves.filter((s) => s.data!.alreadySaved === false)).toHaveLength(1);
    expect(saves.filter((s) => s.data!.alreadySaved === true)).toHaveLength(9);

    const viewAfter = await loadExpensesView(dbHandle.database, userA.userId, {}, BASE_NOW);
    expect(viewAfter.expenses).toHaveLength(1);

    // 2. 저장 뒤 화면에서 지운 지출이 같은 prepared_id로 다시 저장해도 되살아나지 않음
    const delRes = await deleteExpense(dbHandle.database, userA.userId, viewAfter.expenses[0]!.id);
    expect(delRes.ok).toBe(true);

    const reSave = await callMcpToolRaw(userA.writeSecret, "save_prepared", { prepared_id: id1 });
    expect(reSave.isError).toBe(false);
    expect(reSave.data!.alreadySaved).toBe(true);
    expect((await loadExpensesView(dbHandle.database, userA.userId, {}, BASE_NOW)).expenses).toHaveLength(0);

    // 3. 30분 직전 성공 / 직후 만료 / 타인 번호와 없는 번호의 오류 문구가 같음
    const prepExpireOk = await callMcpToolRaw(userA.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 5_000, category: "식비", memo: "직전" }],
    });
    const prepExpireFail = await callMcpToolRaw(userA.writeSecret, "prepare_expenses", {
      expenses: [{ date: "2026-12-30", amount: 6_000, category: "식비", memo: "직후" }],
    });

    const justBefore30m = new Date(BASE_NOW.getTime() + 30 * 60 * 1000 - 1);
    const at30m = new Date(BASE_NOW.getTime() + 30 * 60 * 1000);

    const okBefore = await callMcpToolRaw(
      userA.writeSecret,
      "save_prepared",
      { prepared_id: prepExpireOk.data!.preparedId as string },
      justBefore30m,
    );
    expect(okBefore.isError).toBe(false);

    const failAt = await callMcpToolRaw(
      userA.writeSecret,
      "save_prepared",
      { prepared_id: prepExpireFail.data!.preparedId as string },
      at30m,
    );
    expect(failAt.isError).toBe(true);

    // 타인 번호 & 없는 번호 -> 만료와 정확히 같은 오류 문구
    const crossUser = await callMcpToolRaw(userB.writeSecret, "save_prepared", {
      prepared_id: prepExpireOk.data!.preparedId as string,
    });
    expect(crossUser.isError).toBe(true);
    expect(crossUser.text).toBe(failAt.text);

    const nonexistent = await callMcpToolRaw(userB.writeSecret, "save_prepared", {
      prepared_id: randomUUID(),
    });
    expect(nonexistent.isError).toBe(true);
    expect(nonexistent.text).toBe(failAt.text);

    // 4. 20개 넘는 준비: 21개 만들면 가장 오래된 1번째는 삭제되어 저장 불가, 2~21번째는 유지
    const preparedIds: string[] = [];
    for (let i = 1; i <= 21; i++) {
      const p = await callMcpToolRaw(userB.writeSecret, "prepare_expenses", {
        expenses: [{ date: "2026-12-30", amount: 1_000 + i, category: "식비", memo: `준비${i}` }],
      });
      expect(p.isError).toBe(false);
      preparedIds.push(p.data!.preparedId as string);
    }
    const oldest = await callMcpToolRaw(userB.writeSecret, "save_prepared", {
      prepared_id: preparedIds[0]!,
    });
    expect(oldest.isError).toBe(true);
    expect(oldest.text).toBe(failAt.text);

    const newest = await callMcpToolRaw(userB.writeSecret, "save_prepared", {
      prepared_id: preparedIds[20]!,
    });
    expect(newest.isError).toBe(false);
  });

  it("준비 뒤 항목·자산·기록이 바뀌면 전부 저장되지 않고, 저장 뒤 삭제한 자산도 다시 저장해도 되살아나지 않는다", async () => {
    const user = await createUser("mcp-stale@example.com");

    // 1. 지출: 예산 저장으로 실제 category id 생성 -> 준비 -> 항목 이름 변경 -> 전부 저장 안 됨
    const bRes = await saveBudgetMonth(
      dbHandle.database,
      user.userId,
      "2026-12",
      {
        startDay: 1,
        income: 2_000_000,
        saving: 0,
        fixedCosts: [],
        categories: [
          { name: "식비", amount: 500_000 },
          { name: "여가", amount: 300_000 },
        ],
      },
      BASE_NOW,
    );
    expect(bRes.ok).toBe(true);

    const prepExp = await callMcpToolRaw(user.writeSecret, "prepare_expenses", {
      expenses: [
        { date: "2026-12-30", amount: 10_000, category: "식비", memo: "첫번째" },
        { date: "2026-12-30", amount: 20_000, category: "여가", memo: "두번째" },
      ],
    });
    expect(prepExp.isError).toBe(false);

    // '여가' 항목 이름 변경
    await dbHandle.database.pool.query(
      `UPDATE "category" SET name = '취미' WHERE user_id = $1 AND name = '여가'`,
      [user.userId],
    );

    const saveStaleExp = await callMcpToolRaw(user.writeSecret, "save_prepared", {
      prepared_id: prepExp.data!.preparedId as string,
    });
    expect(saveStaleExp.isError).toBe(true);
    // 첫 번째 지출까지 원자적으로 저장되지 않음
    expect((await loadExpensesView(dbHandle.database, user.userId, {}, BASE_NOW)).expenses).toHaveLength(0);

    // 2. 자산: 준비 뒤 같은 날 기록 변경 또는 자산 이름 변경 -> 전부 저장 안 됨
    const assetA = randomUUID();
    const assetB = randomUUID();
    await createAsset(
      dbHandle.database,
      user.userId,
      assetA,
      {
        name: "통장A",
        type: "cash",
        record: { date: "2026-12-20", value: 100_000, principal: null },
      },
      BASE_NOW,
    );
    await createAsset(
      dbHandle.database,
      user.userId,
      assetB,
      {
        name: "통장B",
        type: "cash",
        record: { date: "2026-12-20", value: 200_000, principal: null },
      },
      BASE_NOW,
    );

    // 2-a: 기록 변경 감지
    const prepRecChange = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [
        { name: "통장A", date: "2026-12-30", value: 150_000 },
        { name: "통장B", date: "2026-12-20", value: 250_000 },
      ],
    });
    await saveRecord(
      dbHandle.database,
      user.userId,
      assetB,
      "2026-12-20",
      { value: 210_000, principal: null },
      BASE_NOW,
    );
    const saveRecChange = await callMcpToolRaw(user.writeSecret, "save_prepared", {
      prepared_id: prepRecChange.data!.preparedId as string,
    });
    expect(saveRecChange.isError).toBe(true);
    // 통장A의 12-30 기록도 저장되지 않았어야 함
    const viewAfterRec = await loadAssetsView(dbHandle.database, user.userId, undefined, BASE_NOW);
    expect(viewAfterRec.assets.find((a) => a.id === assetA)!.records.map((r) => r.date)).toEqual(["2026-12-20"]);

    // 2-b: 자산 이름 변경 감지
    const prepRename = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [
        { name: "새자산", type: "cash", date: "2026-12-30", value: 50_000 },
        { name: "통장A", date: "2026-12-30", value: 160_000 },
      ],
    });
    await renameAsset(dbHandle.database, user.userId, assetA, "통장A변경");
    const saveRename = await callMcpToolRaw(user.writeSecret, "save_prepared", {
      prepared_id: prepRename.data!.preparedId as string,
    });
    expect(saveRename.isError).toBe(true);
    // 첫 번째 "새자산"도 롤백되어 존재하지 않음
    const viewAfterRename = await loadAssetsView(dbHandle.database, user.userId, undefined, BASE_NOW);
    expect(viewAfterRename.assets.some((a) => a.name === "새자산")).toBe(false);

    // 3. 자산 저장 후 화면에서 삭제 -> 같은 prepared_id 재저장해도 되살아나지 않음
    const prepNewAsset = await callMcpToolRaw(user.writeSecret, "prepare_asset_records", {
      records: [{ name: "지울자산", type: "cash", date: "2026-12-30", value: 70_000 }],
    });
    const saveNewAsset = await callMcpToolRaw(user.writeSecret, "save_prepared", {
      prepared_id: prepNewAsset.data!.preparedId as string,
    });
    expect(saveNewAsset.isError).toBe(false);

    const createdView = await loadAssetsView(dbHandle.database, user.userId, undefined, BASE_NOW);
    const toDelete = createdView.assets.find((a) => a.name === "지울자산")!;
    expect(toDelete).toBeTruthy();
    await deleteAsset(dbHandle.database, user.userId, toDelete.id);

    const reSaveAsset = await callMcpToolRaw(user.writeSecret, "save_prepared", {
      prepared_id: prepNewAsset.data!.preparedId as string,
    });
    expect(reSaveAsset.isError).toBe(false);
    expect(reSaveAsset.data!.alreadySaved).toBe(true);
    const finalView = await loadAssetsView(dbHandle.database, user.userId, undefined, BASE_NOW);
    expect(finalView.assets.some((a) => a.name === "지울자산")).toBe(false);
  });
});
