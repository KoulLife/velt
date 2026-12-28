import { randomUUID } from "node:crypto";
import net from "node:net";
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import { saveBudgetMonth } from "@/server/budget/store";
import { createDatabase } from "@/server/db/client";
import {
  handleCreateExpense,
  handleDeleteExpense,
  handleUpdateExpense,
} from "@/server/expense/handler";
import { loadExpensesView, loadHomeView } from "@/server/expense/view";
import {
  bindTestAuthContext,
  createTestDatabase,
  extractCookieHeader,
  makeAuthRequest,
  TEST_AUTH_ORIGIN,
  TEST_AUTH_SECRET,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

const DEC_28_KST = new Date("2026-12-28T03:00:00Z");

async function getUnusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("포트 할당 실패")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function makeExpenseRequest(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  options: { origin?: string | null; cookie?: string; rawBody?: string } = {},
): Request {
  const origin = options.origin === undefined ? TEST_AUTH_ORIGIN : options.origin;
  const headers = new Headers();
  if (method !== "DELETE") headers.set("content-type", "application/json");
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie) headers.set("cookie", options.cookie);

  return new Request(`${TEST_AUTH_ORIGIN}${path}`, {
    method,
    headers,
    body: method === "DELETE" ? undefined : (options.rawBody ?? JSON.stringify(body)),
  });
}

describe("지출 API 보안, 타 사용자 격리, 오류 로그 보호 및 DB 제약", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("expense_security");
    restoreEnv = bindTestAuthContext(dbHandle.database);
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user", "rate_limit", "login_lock" CASCADE',
    );
  });

  afterAll(async () => {
    restoreEnv?.();
    await dbHandle?.cleanup();
  });

  async function signUpUser(email: string): Promise<{ cookie: string; userId: string }> {
    const res = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email, password: "password1234" }),
      "sign-up/email",
    );
    expect(res.status).toBe(200);
    const cookie = extractCookieHeader(res);
    const { rows } = await dbHandle.database.pool.query<{ id: string }>(
      `SELECT id FROM "user" WHERE email = $1`,
      [email],
    );
    return { cookie, userId: rows[0]!.id };
  }

  it("비로그인 401, 다른 사이트/Origin 누락 403, 잘못된 JSON 400을 반환한다", async () => {
    const id = randomUUID();
    const body = { id, amount: 5_000, category: { name: "식비" }, date: "2026-12-28", memo: "" };

    expect((await handleCreateExpense(makeExpenseRequest("POST", "/api/expenses", body), DEC_28_KST)).status).toBe(401);
    expect((await handleUpdateExpense(makeExpenseRequest("PUT", `/api/expenses/${id}`, body), id, DEC_28_KST)).status).toBe(401);
    expect((await handleDeleteExpense(makeExpenseRequest("DELETE", `/api/expenses/${id}`), id)).status).toBe(401);

    const alice = await signUpUser("sec-origin@example.com");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const evil = await handleCreateExpense(
        makeExpenseRequest("POST", "/api/expenses", body, {
          cookie: alice.cookie,
          origin: "https://evil.example.com",
        }),
        DEC_28_KST,
      );
      expect(evil.status).toBe(403);
      expect(await evil.json()).toEqual({ ok: false, code: "unavailable" });

      const noOrigin = await handleCreateExpense(
        makeExpenseRequest("POST", "/api/expenses", body, { cookie: alice.cookie, origin: null }),
        DEC_28_KST,
      );
      expect(noOrigin.status).toBe(403);
    } finally {
      errorSpy.mockRestore();
    }

    const badJson = await handleCreateExpense(
      makeExpenseRequest("POST", "/api/expenses", null, {
        cookie: alice.cookie,
        rawBody: "{broken-json",
      }),
      DEC_28_KST,
    );
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ ok: false, code: "invalid_input" });
  });

  it("다른 사용자의 지출 조회/수정/삭제/항목 사용/항목 거르기가 모두 막히고 없는 것과 응답이 같으며, 같은 id를 써도 서로 영향 없고 계정 삭제 시 함께 삭제된다", async () => {
    const alice = await signUpUser("alice-exp@example.com");
    const bob = await signUpUser("bob-exp@example.com");

    const aliceBudget = await saveBudgetMonth(
      dbHandle.database,
      alice.userId,
      "2026-12",
      {
        startDay: 1,
        income: 2_000_000,
        fixedCosts: [],
        saving: 0,
        categories: [{ name: "앨리스전용항목", amount: 500_000 }],
      },
      DEC_28_KST,
    );
    expect(aliceBudget.ok).toBe(true);
    if (!aliceBudget.ok) return;
    const aliceCatId = aliceBudget.view.categories[0]!.id!;

    const sharedExpenseId = randomUUID();
    const createAlice = await handleCreateExpense(
      makeExpenseRequest(
        "POST",
        "/api/expenses",
        {
          id: sharedExpenseId,
          amount: 33_000,
          category: { id: aliceCatId },
          date: "2026-12-28",
          memo: "앨리스비밀지출",
        },
        { cookie: alice.cookie },
      ),
      DEC_28_KST,
    );
    expect(createAlice.status).toBe(200);

    // 1. Bob 조회 시 Alice 지출이 보이지 않음
    const bobHome = await loadHomeView(dbHandle.database, bob.userId, DEC_28_KST);
    expect(bobHome.usage.spentTotal).toBe(0);
    expect(bobHome.recent).toEqual([]);
    expect(JSON.stringify(bobHome)).not.toContain("앨리스비밀지출");

    // 2. Bob이 Alice 항목 id로 지출 생성 -> 없는 항목 id와 완전히 같은 400 invalid_input
    const bobWithAliceCat = await handleCreateExpense(
      makeExpenseRequest(
        "POST",
        "/api/expenses",
        {
          id: randomUUID(),
          amount: 10_000,
          category: { id: aliceCatId },
          date: "2026-12-28",
          memo: "남의항목",
        },
        { cookie: bob.cookie },
      ),
      DEC_28_KST,
    );
    const bobWithMissingCat = await handleCreateExpense(
      makeExpenseRequest(
        "POST",
        "/api/expenses",
        {
          id: randomUUID(),
          amount: 10_000,
          category: { id: "00000000-0000-0000-0000-000000000000" },
          date: "2026-12-28",
          memo: "없는항목",
        },
        { cookie: bob.cookie },
      ),
      DEC_28_KST,
    );
    expect(bobWithAliceCat.status).toBe(400);
    expect(bobWithMissingCat.status).toBe(400);
    expect(await bobWithAliceCat.text()).toBe(await bobWithMissingCat.text());

    // 3. Bob이 Alice 지출 id를 수정/삭제 -> 없는 지출 id와 완전히 같은 404 not_found
    const missingId = randomUUID();
    const bobUpdateAlice = await handleUpdateExpense(
      makeExpenseRequest(
        "PUT",
        `/api/expenses/${sharedExpenseId}`,
        { amount: 999, category: { name: "식비" }, date: "2026-12-28", memo: "변조" },
        { cookie: bob.cookie },
      ),
      sharedExpenseId,
      DEC_28_KST,
    );
    const bobUpdateMissing = await handleUpdateExpense(
      makeExpenseRequest(
        "PUT",
        `/api/expenses/${missingId}`,
        { amount: 999, category: { name: "식비" }, date: "2026-12-28", memo: "변조" },
        { cookie: bob.cookie },
      ),
      missingId,
      DEC_28_KST,
    );
    expect(bobUpdateAlice.status).toBe(404);
    expect(bobUpdateMissing.status).toBe(404);
    expect(await bobUpdateAlice.text()).toBe(await bobUpdateMissing.text());

    const bobDeleteAlice = await handleDeleteExpense(
      makeExpenseRequest("DELETE", `/api/expenses/${sharedExpenseId}`, undefined, {
        cookie: bob.cookie,
      }),
      sharedExpenseId,
    );
    const bobDeleteMissing = await handleDeleteExpense(
      makeExpenseRequest("DELETE", `/api/expenses/${missingId}`, undefined, {
        cookie: bob.cookie,
      }),
      missingId,
    );
    expect(bobDeleteAlice.status).toBe(404);
    expect(bobDeleteMissing.status).toBe(404);
    expect(await bobDeleteAlice.text()).toBe(await bobDeleteMissing.text());

    // 4. Bob이 Alice와 같은 지출 id로 본인 지출 생성·수정·삭제해도 Alice 지출은 그대로
    const bobSameId = await handleCreateExpense(
      makeExpenseRequest(
        "POST",
        "/api/expenses",
        {
          id: sharedExpenseId,
          amount: 7_000,
          category: { name: "식비" },
          date: "2026-12-28",
          memo: "밥지출",
        },
        { cookie: bob.cookie },
      ),
      DEC_28_KST,
    );
    expect(bobSameId.status).toBe(200);

    // 5. Bob이 Alice 항목 id로 거르기 -> categoryId: null로 무시되고 Bob 본인 지출만 반환
    const bobFiltered = await loadExpensesView(
      dbHandle.database,
      bob.userId,
      { month: "2026-12", categoryId: aliceCatId },
      DEC_28_KST,
    );
    expect(bobFiltered.categoryId).toBeNull();
    expect(bobFiltered.expenses.map((e) => e.memo)).toEqual(["밥지출"]);

    // Bob이 같은 id 삭제해도 Alice 지출은 그대로
    expect(
      (
        await handleDeleteExpense(
          makeExpenseRequest("DELETE", `/api/expenses/${sharedExpenseId}`, undefined, {
            cookie: bob.cookie,
          }),
          sharedExpenseId,
        )
      ).status,
    ).toBe(200);

    const aliceAfter = await loadExpensesView(
      dbHandle.database,
      alice.userId,
      { month: "2026-12" },
      DEC_28_KST,
    );
    expect(aliceAfter.expenses).toHaveLength(1);
    expect(aliceAfter.expenses[0]?.amount).toBe(33_000);
    expect(aliceAfter.expenses[0]?.memo).toBe("앨리스비밀지출");

    // 6. 계정 삭제 시 해당 사용자의 지출·삭제 기록이 함께 삭제됨 (FK 충돌 없이 성공)
    await dbHandle.database.pool.query(`DELETE FROM "user" WHERE id = $1`, [alice.userId]);
    const { rows: aliceLeft } = await dbHandle.database.pool.query(
      `SELECT id FROM expense WHERE user_id = $1`,
      [alice.userId],
    );
    expect(aliceLeft).toHaveLength(0);
  });

  it("데이터베이스 중단/질의 실패 시 503이며 로그와 예외에 금액, 내용, 항목 이름, 사용자 id, 토큰이 남지 않는다", async () => {
    const alice = await signUpUser("dbdown-exp@example.com");
    const { rows: sessionRows } = await dbHandle.database.pool.query<{ token: string }>(
      `SELECT token FROM "session" WHERE user_id = $1 LIMIT 1`,
      [alice.userId],
    );
    const sessionToken = sessionRows[0]!.token;

    const secretAmount = 76_543_210;
    const secretMemo = "비밀지출메모9876";
    const secretCatName = "비밀항목이름9876";

    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(args.map((a) => inspect(a, { depth: 5, showHidden: true })).join(" "));
    });

    // 1. 실제 저장 쿼리 실패 시 503 + 로그에 금액/내용/사용자 id/토큰 미노출
    await dbHandle.database.pool.query(`
      CREATE OR REPLACE FUNCTION fail_expense_insert_log_test() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated_expense_failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_expense_insert_log_test
        BEFORE INSERT ON expense
        FOR EACH ROW EXECUTE FUNCTION fail_expense_insert_log_test();
    `);

    try {
      const saveRes = await handleCreateExpense(
        makeExpenseRequest(
          "POST",
          "/api/expenses",
          {
            id: randomUUID(),
            amount: secretAmount,
            category: { name: "식비" },
            date: "2026-12-28",
            memo: secretMemo,
          },
          { cookie: alice.cookie },
        ),
        DEC_28_KST,
      );
      expect(saveRes.status).toBe(503);
      expect(await saveRes.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      await dbHandle.database.pool.query(`
        DROP TRIGGER IF EXISTS trg_fail_expense_insert_log_test ON expense;
        DROP FUNCTION IF EXISTS fail_expense_insert_log_test();
      `);
    }

    // 2. DB 중단 시 503 + 토큰 미노출
    const closedPort = await getUnusedPort();
    const brokenDb = createDatabase({ ...dbHandle.config, host: "127.0.0.1", port: closedPort });
    const restoreBroken = bindTestAuthContext(brokenDb, {
      secret: TEST_AUTH_SECRET,
      url: TEST_AUTH_ORIGIN,
    });
    try {
      const downRes = await handleCreateExpense(
        makeExpenseRequest(
          "POST",
          "/api/expenses",
          {
            id: randomUUID(),
            amount: secretAmount,
            category: { name: secretCatName },
            date: "2026-12-28",
            memo: secretMemo,
          },
          { cookie: alice.cookie },
        ),
        DEC_28_KST,
      );
      expect(downRes.status).toBe(503);
    } finally {
      restoreBroken();
      await brokenDb.pool.end().catch(() => {});
    }

    // 3. loadHomeView / loadExpensesView 실제 질의 실패 시 예외와 로그에 사용자 id, 질의문 미노출
    const emptyDb = await createTestDatabase("expense_load_fail", { migrate: false });
    try {
      const sentinelUserId = "user-expense-sentinel-88888";
      for (const loadFn of [
        () => loadHomeView(emptyDb.database, sentinelUserId, DEC_28_KST),
        () => loadExpensesView(emptyDb.database, sentinelUserId, { month: "2026-12" }, DEC_28_KST),
      ]) {
        let caught: unknown;
        try {
          await loadFn();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        const err = caught as Error;
        expect(err.message).toBe("지출을 불러올 수 없습니다.");
        expect(err.cause).toBeUndefined();
        const inspected = inspect(err, { depth: 5, showHidden: true });
        expect(inspected).not.toContain(sentinelUserId);
        expect(inspected).not.toContain("Failed query");
        expect(inspected).not.toMatch(/\bselect\b/i);
      }

      const allLogs = logs.join("\n");
      for (const secret of [
        String(secretAmount),
        secretMemo,
        secretCatName,
        alice.userId,
        sentinelUserId,
        sessionToken,
      ]) {
        expect(allLogs).not.toContain(secret);
      }
    } finally {
      errorSpy.mockRestore();
      await emptyDb.cleanup();
    }
  });

  it("데이터베이스 제약이 직접 INSERT한 0원 지출과 남의 항목 참조를 막는다", async () => {
    const alice = await signUpUser("dbcheck-a@example.com");
    const bob = await signUpUser("dbcheck-b@example.com");

    const aliceCatId = randomUUID();
    await dbHandle.database.pool.query(
      `INSERT INTO category (id, user_id, name) VALUES ($1, $2, '식비')`,
      [aliceCatId, alice.userId],
    );

    // 0원 직접 INSERT -> CHECK 제약 위반
    await expect(
      dbHandle.database.pool.query(
        `INSERT INTO expense (user_id, id, category_id, amount, spent_on, memo)
         VALUES ($1, $2, $3, 0, '2026-12-28', '')`,
        [alice.userId, randomUUID(), aliceCatId],
      ),
    ).rejects.toThrow(/expense_amount_check/);

    // Bob이 Alice의 category_id를 직접 INSERT -> 복합 FK 제약 위반
    await expect(
      dbHandle.database.pool.query(
        `INSERT INTO expense (user_id, id, category_id, amount, spent_on, memo)
         VALUES ($1, $2, $3, 1000, '2026-12-28', '')`,
        [bob.userId, randomUUID(), aliceCatId],
      ),
    ).rejects.toThrow(/expense_category_fk/);
  });
});
