import { randomUUID } from "node:crypto";
import net from "node:net";
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import { createDatabase } from "@/server/db/client";
import { handleCheckImport, handleImportExpenses } from "@/server/expense/handler";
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

const DEC_30_KST = new Date("2026-12-30T03:00:00Z");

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

function makePost(
  path: string,
  body: unknown,
  options: { origin?: string | null; cookie?: string; rawBody?: string } = {},
): Request {
  const origin = options.origin === undefined ? TEST_AUTH_ORIGIN : options.origin;
  const headers = new Headers({ "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie) headers.set("cookie", options.cookie);

  return new Request(`${TEST_AUTH_ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

describe("CSV 올리기 API 보안 (401/403/400/503 및 로그 보호)", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("expense_import_api");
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
    const checkBody = { rows: [{ date: "2026-12-30", amount: 5_000, memo: "커피" }] };
    const importBody = {
      items: [
        {
          id: randomUUID(),
          date: "2026-12-30",
          amount: 5_000,
          memo: "커피",
          category: { name: "식비" },
        },
      ],
    };

    expect((await handleCheckImport(makePost("/api/expenses/check", checkBody), DEC_30_KST)).status).toBe(401);
    expect((await handleImportExpenses(makePost("/api/expenses/import", importBody), DEC_30_KST)).status).toBe(401);

    const alice = await signUpUser("csv-api@example.com");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(
        (
          await handleCheckImport(
            makePost("/api/expenses/check", checkBody, {
              cookie: alice.cookie,
              origin: "https://evil.example.com",
            }),
            DEC_30_KST,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await handleImportExpenses(
            makePost("/api/expenses/import", importBody, { cookie: alice.cookie, origin: null }),
            DEC_30_KST,
          )
        ).status,
      ).toBe(403);
    } finally {
      errorSpy.mockRestore();
    }

    const badJsonCheck = await handleCheckImport(
      makePost("/api/expenses/check", null, { cookie: alice.cookie, rawBody: "{bad-json" }),
      DEC_30_KST,
    );
    expect(badJsonCheck.status).toBe(400);
    expect(await badJsonCheck.json()).toEqual({ ok: false, code: "invalid_input" });

    const badJsonImport = await handleImportExpenses(
      makePost("/api/expenses/import", null, { cookie: alice.cookie, rawBody: "{bad-json" }),
      DEC_30_KST,
    );
    expect(badJsonImport.status).toBe(400);
    expect(await badJsonImport.json()).toEqual({ ok: false, code: "invalid_input" });
  });

  it("DB 중단 및 실제 질의 실패 시 503이며 로그에 금액, 내용, 사용자 id, 토큰이 남지 않는다", async () => {
    const alice = await signUpUser("csv-dbdown@example.com");
    const { rows: sessionRows } = await dbHandle.database.pool.query<{ token: string }>(
      `SELECT token FROM "session" WHERE user_id = $1 LIMIT 1`,
      [alice.userId],
    );
    const sessionToken = sessionRows[0]!.token;

    const secretAmount = 65_432_109;
    const secretMemo = "비밀CSV가맹점8888";

    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(args.map((a) => inspect(a, { depth: 5, showHidden: true })).join(" "));
    });

    // 1. 실제 INSERT 질의 실패 시 503
    await dbHandle.database.pool.query(`
      CREATE OR REPLACE FUNCTION fail_csv_import_log_test() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated_csv_failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_csv_import_log_test
        BEFORE INSERT ON expense
        FOR EACH ROW EXECUTE FUNCTION fail_csv_import_log_test();
    `);
    try {
      const saveRes = await handleImportExpenses(
        makePost(
          "/api/expenses/import",
          {
            items: [
              {
                id: randomUUID(),
                amount: secretAmount,
                category: { name: "식비" },
                date: "2026-12-30",
                memo: secretMemo,
              },
            ],
          },
          { cookie: alice.cookie },
        ),
        DEC_30_KST,
      );
      expect(saveRes.status).toBe(503);
      expect(await saveRes.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      await dbHandle.database.pool.query(`
        DROP TRIGGER IF EXISTS trg_fail_csv_import_log_test ON expense;
        DROP FUNCTION IF EXISTS fail_csv_import_log_test();
      `);
    }

    // 2. DB 중단 시 check/import 모두 503
    const closedPort = await getUnusedPort();
    const brokenDb = createDatabase({ ...dbHandle.config, host: "127.0.0.1", port: closedPort });
    const restoreBroken = bindTestAuthContext(brokenDb, {
      secret: TEST_AUTH_SECRET,
      url: TEST_AUTH_ORIGIN,
    });
    try {
      const checkRes = await handleCheckImport(
        makePost(
          "/api/expenses/check",
          { rows: [{ amount: secretAmount, date: "2026-12-30", memo: secretMemo }] },
          { cookie: alice.cookie },
        ),
        DEC_30_KST,
      );
      expect(checkRes.status).toBe(503);

      const importRes = await handleImportExpenses(
        makePost(
          "/api/expenses/import",
          {
            items: [
              {
                id: randomUUID(),
                amount: secretAmount,
                category: { name: "식비" },
                date: "2026-12-30",
                memo: secretMemo,
              },
            ],
          },
          { cookie: alice.cookie },
        ),
        DEC_30_KST,
      );
      expect(importRes.status).toBe(503);
    } finally {
      restoreBroken();
      await brokenDb.pool.end().catch(() => {});
      errorSpy.mockRestore();
    }

    const allLogs = logs.join("\n");
    for (const secret of [String(secretAmount), secretMemo, alice.userId, sessionToken]) {
      expect(allLogs).not.toContain(secret);
    }
  });
});
