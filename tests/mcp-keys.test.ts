import { createHash, randomUUID } from "node:crypto";
import net from "node:net";
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCreateAsset } from "@/server/asset/handler";
import { handleAuthRequest } from "@/server/auth/handler";
import { findSessionUser } from "@/server/auth/session";
import { createDatabase } from "@/server/db/client";
import { handleCreateExpense } from "@/server/expense/handler";
import { handleMcp } from "@/server/mcp/handler";
import { createMcpKey, loadMcpKeys, resolveMcpUser } from "@/server/mcp/keys";
import { handleCreateMcpKey, handleDeleteMcpKey } from "@/server/mcp/keys-handler";
import { prepareExpenses } from "@/server/mcp/prepared";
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

const BASE_NOW = new Date("2026-12-30T03:00:00Z"); // 2026-12-30 12:00 KST
const TEST_HOST = new URL(TEST_AUTH_ORIGIN).host;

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

function makeKeyApiRequest(
  method: "POST" | "DELETE",
  path: string,
  options: { body?: unknown; cookie?: string; bearer?: string; origin?: string | null } = {},
): Request {
  const origin = options.origin === undefined ? TEST_AUTH_ORIGIN : options.origin;
  const headers = new Headers();
  if (method === "POST") headers.set("content-type", "application/json");
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.bearer) headers.set("authorization", `Bearer ${options.bearer}`);
  return new Request(`${TEST_AUTH_ORIGIN}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

function makeMcpPost(
  body: unknown,
  options: { bearer?: string; cookie?: string; protocolVersion?: string } = {},
): Request {
  const headers = new Headers({
    host: TEST_HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  });
  if (options.bearer) headers.set("authorization", `Bearer ${options.bearer}`);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.protocolVersion) headers.set("mcp-protocol-version", options.protocolVersion);
  return new Request(`${TEST_AUTH_ORIGIN}/api/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("MCP 연결 키 관리, 권한 경계, 횟수 제한 및 삭제", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("mcp_keys");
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

  it("키 원문은 DB에 저장되지 않고 SHA-256 해시만 남으며, 이름 길이 0/1/30/31자를 정확히 검사한다", async () => {
    const user = await signUpUser("mcp-name@example.com");

    // 0자(빈 문자열, 공백만), 31자 거절
    for (const badName of ["", "   ", "가".repeat(31)]) {
      const res = await handleCreateMcpKey(
        makeKeyApiRequest("POST", "/api/mcp-keys", {
          cookie: user.cookie,
          body: { name: badName, permission: "read" },
        }),
        BASE_NOW,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, code: "invalid_input" });
    }

    // 1자, 30자 성공
    const res1 = await handleCreateMcpKey(
      makeKeyApiRequest("POST", "/api/mcp-keys", {
        cookie: user.cookie,
        body: { name: "가", permission: "read" },
      }),
      BASE_NOW,
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { ok: true; key: { id: string; name: string }; secret: string };
    expect(body1.ok).toBe(true);
    expect(body1.key.name).toBe("가");
    expect(body1.secret).toMatch(/^velt_[A-Za-z0-9_-]{43}$/);

    const res30 = await handleCreateMcpKey(
      makeKeyApiRequest("POST", "/api/mcp-keys", {
        cookie: user.cookie,
        body: { name: "나".repeat(30), permission: "write" },
      }),
      BASE_NOW,
    );
    expect(res30.status).toBe(200);

    // DB 어디에도 secret 원문이 없고 SHA-256 64자리 hex만 저장됨
    const { rows } = await dbHandle.database.pool.query<{ key_hash: string }>(
      `SELECT * FROM "mcp_key" WHERE id = $1`,
      [body1.key.id],
    );
    expect(rows).toHaveLength(1);
    const expectedHash = createHash("sha256").update(body1.secret).digest("hex");
    expect(rows[0]!.key_hash).toBe(expectedHash);
    expect(JSON.stringify(rows)).not.toContain(body1.secret);
  });

  it("사용자마다 10개까지 만들 수 있고 11번째와 동시 생성 초과는 too_many(409)로 막는다", async () => {
    const userA = await signUpUser("mcp-limit-a@example.com");
    const userB = await signUpUser("mcp-limit-b@example.com");

    // 순차 10개 성공, 11번째 409
    for (let i = 1; i <= 10; i++) {
      const res = await handleCreateMcpKey(
        makeKeyApiRequest("POST", "/api/mcp-keys", {
          cookie: userA.cookie,
          body: { name: `키 ${i}`, permission: "read" },
        }),
        BASE_NOW,
      );
      expect(res.status).toBe(200);
    }
    const res11 = await handleCreateMcpKey(
      makeKeyApiRequest("POST", "/api/mcp-keys", {
        cookie: userA.cookie,
        body: { name: "키 11", permission: "read" },
      }),
      BASE_NOW,
    );
    expect(res11.status).toBe(409);
    expect(await res11.json()).toEqual({ ok: false, code: "too_many" });

    // 동시 15개 생성 요청 -> 정확히 10개만 성공, 5개는 too_many
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, idx) =>
        createMcpKey(
          dbHandle.database,
          userB.userId,
          { name: `동시키 ${idx + 1}`, permission: "read" },
          BASE_NOW,
        ),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.filter((r) => !r.ok && r.code === "too_many")).toHaveLength(5);
    expect(await loadMcpKeys(dbHandle.database, userB.userId, BASE_NOW)).toHaveLength(10);
  });

  it("만료 직전 허용·만료 정각/직후 401, 끊은 뒤 바로 401, 틀린 키 401이며 오류 본문이 같다", async () => {
    const user = await signUpUser("mcp-expire@example.com");
    const created = await createMcpKey(
      dbHandle.database,
      user.userId,
      { name: "만료테스트", permission: "read" },
      BASE_NOW,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const pingReq = (bearer: string, now: Date) =>
      handleMcp(
        makeMcpPost(
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "qa", version: "1.0" },
            },
          },
          { bearer },
        ),
        now,
      );

    // 1년 뒤 만료 시각 계산 (2027-12-30T03:00:00Z)
    const expiresAt = new Date("2027-12-30T03:00:00Z");
    const beforeExpire = new Date(expiresAt.getTime() - 1);
    const afterExpire = new Date(expiresAt.getTime() + 1);

    // 만료 1ms 전 성공
    const okRes = await pingReq(created.secret, beforeExpire);
    expect(okRes.status).toBe(200);

    // 만료 정각 및 1ms 후 401
    const atExpireRes = await pingReq(created.secret, expiresAt);
    expect(atExpireRes.status).toBe(401);
    const atExpireBody = await atExpireRes.json();

    const afterExpireRes = await pingReq(created.secret, afterExpire);
    expect(afterExpireRes.status).toBe(401);
    expect(await afterExpireRes.json()).toEqual(atExpireBody);

    // 목록에서 expired 표시 확인
    const listBefore = await loadMcpKeys(dbHandle.database, user.userId, beforeExpire);
    expect(listBefore[0]!.expired).toBe(false);
    const listAt = await loadMcpKeys(dbHandle.database, user.userId, expiresAt);
    expect(listAt[0]!.expired).toBe(true);

    // 틀린 키(없는 키, 접두어 누락, 길이 틀림)도 동일한 401 본문
    const wrongKey = `velt_${"A".repeat(43)}`;
    const wrongRes = await pingReq(wrongKey, BASE_NOW);
    expect(wrongRes.status).toBe(401);
    expect(await wrongRes.json()).toEqual(atExpireBody);

    const shortRes = await pingReq("velt_short", BASE_NOW);
    expect(shortRes.status).toBe(401);
    expect(await shortRes.json()).toEqual(atExpireBody);

    // 끊은 뒤 바로 401
    const delRes = await handleDeleteMcpKey(
      makeKeyApiRequest("DELETE", `/api/mcp-keys/${created.key.id}`, { cookie: user.cookie }),
      created.key.id,
    );
    expect(delRes.status).toBe(200);

    const revokedRes = await pingReq(created.secret, BASE_NOW);
    expect(revokedRes.status).toBe(401);
    expect(await revokedRes.json()).toEqual(atExpireBody);
  });

  it("다른 사용자의 키를 끊을 수 없고, 쿠키만으로 MCP 불가하며, 키로 화면/다른 API/키 관리 API를 쓸 수 없다", async () => {
    const userA = await signUpUser("mcp-iso-a@example.com");
    const userB = await signUpUser("mcp-iso-b@example.com");

    const createdA = await createMcpKey(
      dbHandle.database,
      userA.userId,
      { name: "A키", permission: "write" },
      BASE_NOW,
    );
    expect(createdA.ok).toBe(true);
    if (!createdA.ok) return;

    // B가 A의 키 삭제 시도 -> 404 not_found, A 키는 그대로 유효
    const crossDel = await handleDeleteMcpKey(
      makeKeyApiRequest("DELETE", `/api/mcp-keys/${createdA.key.id}`, { cookie: userB.cookie }),
      createdA.key.id,
    );
    expect(crossDel.status).toBe(404);
    expect(await crossDel.json()).toEqual({ ok: false, code: "not_found" });
    expect(await loadMcpKeys(dbHandle.database, userA.userId, BASE_NOW)).toHaveLength(1);

    // 로그인 쿠키만으로 /api/mcp 호출 -> 401
    const cookieOnlyMcp = await handleMcp(
      makeMcpPost(
        { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        { cookie: userA.cookie },
      ),
      BASE_NOW,
    );
    expect(cookieOnlyMcp.status).toBe(401);

    // MCP 키만으로 화면 세션 확인(findSessionUser) -> null
    const sessionUser = await findSessionUser(
      new Headers({ authorization: `Bearer ${createdA.secret}` }),
    );
    expect(sessionUser).toBeNull();

    // MCP 키만으로 키 관리 API(POST/DELETE /api/mcp-keys) -> 401
    const keyCreateWithBearer = await handleCreateMcpKey(
      makeKeyApiRequest("POST", "/api/mcp-keys", {
        bearer: createdA.secret,
        body: { name: "우회키", permission: "read" },
      }),
      BASE_NOW,
    );
    expect(keyCreateWithBearer.status).toBe(401);

    const keyDeleteWithBearer = await handleDeleteMcpKey(
      makeKeyApiRequest("DELETE", `/api/mcp-keys/${createdA.key.id}`, {
        bearer: createdA.secret,
      }),
      createdA.key.id,
    );
    expect(keyDeleteWithBearer.status).toBe(401);

    // MCP 키만으로 다른 API(지출 생성, 자산 생성) -> 401
    const expenseWithBearer = await handleCreateExpense(
      makeKeyApiRequest("POST", "/api/expenses", {
        bearer: createdA.secret,
        body: { id: randomUUID(), date: "2026-12-30", amount: 5_000, category: { name: "식비" }, memo: "테스트" },
      }),
      BASE_NOW,
    );
    expect(expenseWithBearer.status).toBe(401);

    const assetWithBearer = await handleCreateAsset(
      makeKeyApiRequest("POST", "/api/assets", {
        bearer: createdA.secret,
        body: { id: randomUUID(), name: "현금", type: "cash", record: { date: "2026-12-30", value: 100_000, principal: null } },
      }),
      BASE_NOW,
    );
    expect(assetWithBearer.status).toBe(401);
  });

  it("키마다 1분에 120번까지 허용하고 121번째는 429, 1분 뒤 다시 허용하며 동시 요청 횟수도 정확히 센다", async () => {
    const user = await signUpUser("mcp-rate@example.com");
    const keySeq = await createMcpKey(
      dbHandle.database,
      user.userId,
      { name: "순차제한", permission: "read" },
      BASE_NOW,
    );
    const keyConc = await createMcpKey(
      dbHandle.database,
      user.userId,
      { name: "동시제한", permission: "read" },
      BASE_NOW,
    );
    expect(keySeq.ok && keyConc.ok).toBe(true);
    if (!keySeq.ok || !keyConc.ok) return;

    const authReq = (secret: string) =>
      new Request(`${TEST_AUTH_ORIGIN}/api/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
      });

    // 1~120번째 허용
    for (let i = 1; i <= 120; i++) {
      const resolved = await resolveMcpUser(authReq(keySeq.secret), BASE_NOW);
      expect(resolved).not.toBeNull();
      expect(resolved).not.toBe("rate_limited");
    }

    // 121번째 429 + Retry-After: 60
    const res121 = await handleMcp(
      makeMcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, { bearer: keySeq.secret }),
      new Date(BASE_NOW.getTime() + 59_999),
    );
    expect(res121.status).toBe(429);
    expect(res121.headers.get("retry-after")).toBe("60");

    // 정확히 1분(60,000ms) 뒤 새 창이 열리며 다시 허용
    const afterMinute = new Date(BASE_NOW.getTime() + 60_000);
    const resolvedAfter = await resolveMcpUser(authReq(keySeq.secret), afterMinute);
    expect(resolvedAfter).not.toBeNull();
    expect(resolvedAfter).not.toBe("rate_limited");

    // 동시 125건 요청 -> 정확히 120건 허용, 5건 rate_limited
    const concurrent = await Promise.all(
      Array.from({ length: 125 }, () => resolveMcpUser(authReq(keyConc.secret), BASE_NOW)),
    );
    expect(concurrent.filter((r) => r !== null && r !== "rate_limited")).toHaveLength(120);
    expect(concurrent.filter((r) => r === "rate_limited")).toHaveLength(5);
  });

  it("계정을 삭제하면 mcp_key와 mcp_prepared가 함께 삭제된다", async () => {
    const user = await signUpUser("mcp-cascade@example.com");
    const created = await createMcpKey(
      dbHandle.database,
      user.userId,
      { name: "삭제될키", permission: "write" },
      BASE_NOW,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await prepareExpenses(
      {
        database: dbHandle.database,
        user: { id: user.userId, keyId: created.key.id, permission: "write" },
        now: BASE_NOW,
      },
      { expenses: [{ date: "2026-12-30", amount: 12_000, category: "식비", memo: "점심" }] },
    );

    const beforeKeys = await dbHandle.database.pool.query(
      `SELECT id FROM "mcp_key" WHERE user_id = $1`,
      [user.userId],
    );
    const beforePrep = await dbHandle.database.pool.query(
      `SELECT id FROM "mcp_prepared" WHERE user_id = $1`,
      [user.userId],
    );
    expect(beforeKeys.rowCount).toBe(1);
    expect(beforePrep.rowCount).toBe(1);

    await dbHandle.database.pool.query(`DELETE FROM "user" WHERE id = $1`, [user.userId]);

    const afterKeys = await dbHandle.database.pool.query(
      `SELECT id FROM "mcp_key" WHERE user_id = $1`,
      [user.userId],
    );
    const afterPrep = await dbHandle.database.pool.query(
      `SELECT id FROM "mcp_prepared" WHERE user_id = $1`,
      [user.userId],
    );
    expect(afterKeys.rowCount).toBe(0);
    expect(afterPrep.rowCount).toBe(0);
  });

  it("DB 장애 시 키 관리 API 503 및 loadMcpKeys 예외와 로그에 키 이름·해시·사용자 id가 남지 않는다", async () => {
    const user = await signUpUser("mcp-err-log@example.com");
    const secretName = "비밀연결이름XYZ";

    const unusedPort = await getUnusedPort();
    const brokenDb = createDatabase({
      ...dbHandle.config,
      port: unusedPort,
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const restoreBroken = bindTestAuthContext(brokenDb, {
      secret: TEST_AUTH_SECRET,
      url: TEST_AUTH_ORIGIN,
    });

    try {
      let thrown: unknown = null;
      try {
        await loadMcpKeys(brokenDb, user.userId, BASE_NOW);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe("AI 연결을 불러올 수 없습니다.");
      const inspected = inspect(thrown, { depth: 5 });
      expect(inspected).not.toContain(user.userId);
      expect(inspected).not.toContain("mcp_key");

      const res = await handleCreateMcpKey(
        makeKeyApiRequest("POST", "/api/mcp-keys", {
          cookie: user.cookie,
          body: { name: secretName, permission: "read" },
        }),
        BASE_NOW,
      );
      expect(res.status).toBe(503);
      const resText = await res.text();
      expect(resText).not.toContain(secretName);
      expect(resText).not.toContain(user.userId);

      const allLogs = errorSpy.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
      expect(allLogs).not.toContain(secretName);
      expect(allLogs).not.toContain(user.userId);
    } finally {
      restoreBroken();
      errorSpy.mockRestore();
      await brokenDb.pool.end().catch(() => {});
      bindTestAuthContext(dbHandle.database);
    }
  });
});
