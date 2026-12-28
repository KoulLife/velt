import net from "node:net";
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import { handleSaveBudget } from "@/server/budget/handler";
import { loadBudgetView } from "@/server/budget/store";
import { createDatabase } from "@/server/db/client";
import type { BudgetInput } from "@/shared/budget";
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

const DEC_10_KST = new Date("2026-12-10T03:00:00Z");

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

function makeBudgetRequest(
  month: string,
  body: unknown,
  options: { origin?: string | null; cookie?: string; rawBody?: string } = {},
): Request {
  const origin = options.origin === undefined ? TEST_AUTH_ORIGIN : options.origin;
  const headers = new Headers({ "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie) headers.set("cookie", options.cookie);

  return new Request(`${TEST_AUTH_ORIGIN}/api/budget/${month}`, {
    method: "PUT",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

function sampleInput(overrides: Partial<BudgetInput> = {}): BudgetInput {
  return {
    startDay: 1,
    income: 3_500_000,
    fixedCosts: [{ name: "주거", amount: 700_000 }],
    saving: 800_000,
    categories: [{ name: "식비", amount: 500_000 }],
    ...overrides,
  };
}

describe("예산 API 입력 제한 및 보안", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("budget_security");
    restoreEnv = bindTestAuthContext(dbHandle.database);
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user", "rate_limit", "login_lock" CASCADE',
    );
  });

  afterAll(async () => {
    restoreEnv?.();
    await dbHandle?.cleanup();
  });

  async function createSignedUpUser(email: string): Promise<{ cookie: string; userId: string }> {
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

  it("비로그인 요청은 401, 다른 사이트나 Origin 없는 요청은 403으로 거절한다", async () => {
    const unauth = await handleSaveBudget(
      makeBudgetRequest("2026-12", sampleInput()),
      "2026-12",
      DEC_10_KST,
    );
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toEqual({ ok: false, code: "unauthorized" });

    const { cookie } = await createSignedUpUser("origin@example.com");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const evilOrigin = await handleSaveBudget(
        makeBudgetRequest("2026-12", sampleInput(), {
          cookie,
          origin: "https://evil.example.com",
        }),
        "2026-12",
        DEC_10_KST,
      );
      expect(evilOrigin.status).toBe(403);
      expect(await evilOrigin.json()).toEqual({ ok: false, code: "unavailable" });

      const noOrigin = await handleSaveBudget(
        makeBudgetRequest("2026-12", sampleInput(), { cookie, origin: null }),
        "2026-12",
        DEC_10_KST,
      );
      expect(noOrigin.status).toBe(403);
      expect(await noOrigin.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("잘못된 JSON과 너무 큰 본문(32KB 초과)을 400 invalid_input으로 거절한다", async () => {
    const { cookie } = await createSignedUpUser("json@example.com");

    const badJson = await handleSaveBudget(
      makeBudgetRequest("2026-12", null, { cookie, rawBody: "{broken-json" }),
      "2026-12",
      DEC_10_KST,
    );
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ ok: false, code: "invalid_input" });

    const hugeBody = JSON.stringify({
      ...sampleInput(),
      padding: "x".repeat(33 * 1024),
    });
    const hugeRes = await handleSaveBudget(
      makeBudgetRequest("2026-12", null, { cookie, rawBody: hugeBody }),
      "2026-12",
      DEC_10_KST,
    );
    expect(hugeRes.status).toBe(400);
    expect(await hugeRes.json()).toEqual({ ok: false, code: "invalid_input" });
  });

  it("다른 사용자의 예산이 보이지 않고, 타인 항목 id는 없는 id와 같은 응답이며 타인 이름이 바뀌지 않는다", async () => {
    const alice = await createSignedUpUser("alice@example.com");
    const bob = await createSignedUpUser("bob@example.com");

    const aliceSave = await handleSaveBudget(
      makeBudgetRequest(
        "2026-12",
        sampleInput({
          income: 7_777_000,
          categories: [{ name: "앨리스비밀항목", amount: 555_000 }],
        }),
        { cookie: alice.cookie },
      ),
      "2026-12",
      DEC_10_KST,
    );
    expect(aliceSave.status).toBe(200);
    const aliceJson = (await aliceSave.json()) as { ok: true; view: { categories: { id: string }[] } };
    const aliceCatId = aliceJson.view.categories[0]!.id;

    // Bob 조회 시 Alice 예산이 보이지 않음
    const bobView = await loadBudgetView(dbHandle.database, bob.userId, "2026-12", DEC_10_KST);
    expect(bobView.source).toBe("default");
    expect(bobView.income).toBe(0);
    expect(JSON.stringify(bobView)).not.toContain("앨리스비밀항목");

    // Bob이 Alice의 항목 id를 보내는 경우와 존재하지 않는 id를 보내는 경우 응답이 완전히 동일
    const withAliceId = await handleSaveBudget(
      makeBudgetRequest(
        "2026-12",
        sampleInput({
          categories: [{ id: aliceCatId, name: "변조시도", amount: 100_000 }],
        }),
        { cookie: bob.cookie },
      ),
      "2026-12",
      DEC_10_KST,
    );
    const withMissingId = await handleSaveBudget(
      makeBudgetRequest(
        "2026-12",
        sampleInput({
          categories: [{ id: "00000000-0000-0000-0000-000000000000", name: "변조시도", amount: 100_000 }],
        }),
        { cookie: bob.cookie },
      ),
      "2026-12",
      DEC_10_KST,
    );

    const aliceIdText = await withAliceId.text();
    const missingIdText = await withMissingId.text();

    expect(withAliceId.status).toBe(400);
    expect(withMissingId.status).toBe(400);
    expect(aliceIdText).toBe('{"ok":false,"code":"invalid_input"}');
    expect(aliceIdText).toBe(missingIdText);

    // Alice의 항목 이름은 그대로 유지됨
    const aliceAfter = await loadBudgetView(dbHandle.database, alice.userId, "2026-12", DEC_10_KST);
    expect(aliceAfter.categories[0]?.name).toBe("앨리스비밀항목");
  });

  it("DB 오류 로그와 예외 메시지에 금액과 항목 이름이 남지 않는다", async () => {
    const secretFixed = "비밀월세항목명";
    const secretCat = "비밀식비항목명";
    const secretIncome = 87_654_321;

    const alice = await createSignedUpUser("logcheck@example.com");

    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(
        args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(" "),
      );
    });

    // 1. budget_month 저장 쿼리 자체가 실패할 때(실제 금액/이름이 바인딩된 쿼리 오류) 로그에 값이 남지 않음
    await dbHandle.database.pool.query(`
      CREATE OR REPLACE FUNCTION fail_budget_month_log_test() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated_save_failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_budget_month_log_test
        BEFORE INSERT ON budget_month
        FOR EACH ROW EXECUTE FUNCTION fail_budget_month_log_test();
    `);

    try {
      const saveRes = await handleSaveBudget(
        makeBudgetRequest(
          "2026-12",
          sampleInput({
            income: secretIncome,
            fixedCosts: [{ name: secretFixed, amount: 12_345_678 }],
            categories: [{ name: secretCat, amount: 23_456_789 }],
          }),
          { cookie: alice.cookie },
        ),
        "2026-12",
        DEC_10_KST,
      );
      expect(saveRes.status).toBe(503);
      expect(await saveRes.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      await dbHandle.database.pool.query(`
        DROP TRIGGER IF EXISTS trg_fail_budget_month_log_test ON budget_month;
        DROP FUNCTION IF EXISTS fail_budget_month_log_test();
      `);
    }

    // 2. DB 연결 불가 상태에서 loadBudgetView 호출 시 예외와 로그에 민감 정보 미노출
    const closedPort = await getUnusedPort();
    const brokenDb = createDatabase({
      ...dbHandle.config,
      host: "127.0.0.1",
      port: closedPort,
    });
    const restoreBroken = bindTestAuthContext(brokenDb, {
      secret: TEST_AUTH_SECRET,
      url: TEST_AUTH_ORIGIN,
    });

    try {
      let loadErr = "";
      try {
        await loadBudgetView(brokenDb, alice.userId, "2026-12", DEC_10_KST);
      } catch (error) {
        loadErr = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
      }
      expect(loadErr).not.toBe("");

      const combined = `${loadErr}\n${logs.join("\n")}`;
      expect(combined).not.toContain(secretFixed);
      expect(combined).not.toContain(secretCat);
      expect(combined).not.toContain(String(secretIncome));
      expect(combined).not.toContain("12345678");
      expect(combined).not.toContain("23456789");
    } finally {
      errorSpy.mockRestore();
      restoreBroken();
      await brokenDb.pool.end().catch(() => {});
    }
  });

  it("loadBudgetView 질의가 실제로 실패해도 던져진 오류와 로그에 질의문과 사용자 id가 남지 않는다", async () => {
    const sentinelUserId = "user-sentinel-leak-check-99999";
    // 표가 없는 빈 테스트 DB에서 실제 SELECT 질의를 실패시킴 (Drizzle가 질의문과 params를 포함한 오류를 생성)
    const emptyDb = await createTestDatabase("budget_load_fail", { migrate: false });
    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(args.map((a) => inspect(a, { depth: 5, showHidden: true })).join(" "));
    });

    try {
      let caughtError: unknown;
      try {
        await loadBudgetView(emptyDb.database, sentinelUserId, "2026-12", DEC_10_KST);
      } catch (error) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(Error);
      const err = caughtError as Error;
      expect(err.message).toBe("예산을 불러올 수 없습니다.");
      expect(err.cause).toBeUndefined();

      const inspected = inspect(err, { depth: 5, showHidden: true });
      const allLogs = logs.join("\n");

      for (const output of [err.message, inspected, allLogs]) {
        expect(output).not.toContain(sentinelUserId);
        expect(output).not.toContain("budget_month");
        expect(output).not.toContain("Failed query");
        expect(output).not.toMatch(/\bselect\b/i);
      }
    } finally {
      errorSpy.mockRestore();
      await emptyDb.cleanup();
    }
  });
});
