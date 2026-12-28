import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import { findSessionUser } from "@/server/auth/session";
import { createDatabase } from "@/server/db/client";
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

describe("세션, 쿠키, Origin, 경로 제한 및 비밀 값 보호", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("auth_security");
    restoreEnv = bindTestAuthContext(dbHandle.database);
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "session", "account", "user", "verification", "rate_limit", "login_lock" CASCADE',
    );
  });

  afterAll(async () => {
    restoreEnv?.();
    await dbHandle?.cleanup();
  });

  it("로그아웃한 쿠키를 다시 보내면 거절된다", async () => {
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "logout@example.com", password: "password123" }),
      "sign-up/email",
    );
    expect(signUpRes.status).toBe(200);
    const cookie = extractCookieHeader(signUpRes);

    const before = await findSessionUser(new Headers({ cookie }));
    expect(before?.email).toBe("logout@example.com");

    const signOutRes = await handleAuthRequest(
      makeAuthRequest("sign-out", {}, { cookie }),
      "sign-out",
    );
    expect(signOutRes.status).toBe(200);

    const after = await findSessionUser(new Headers({ cookie }));
    expect(after).toBeNull();
  });

  it("30일 만료 경계 전에는 유효하고 만료 후에는 거절된다", async () => {
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "expiry@example.com", password: "password123" }),
      "sign-up/email",
    );
    expect(signUpRes.status).toBe(200);
    const cookie = extractCookieHeader(signUpRes);

    // 기본 만료일이 약 30일 뒤인지 확인
    const { rows } = await dbHandle.database.pool.query<{ days: number }>(
      `SELECT (EXTRACT(EPOCH FROM (expires_at - now())) / 86400.0)::double precision AS days FROM "session"`,
    );
    expect(rows[0]?.days).toBeGreaterThan(29.9);
    expect(rows[0]?.days).toBeLessThanOrEqual(30.1);

    // 만료 직전(1분 남음): 유효
    await dbHandle.database.pool.query(`UPDATE "session" SET expires_at = $1`, [
      new Date(Date.now() + 60_000),
    ]);
    const validUser = await findSessionUser(new Headers({ cookie }));
    expect(validUser?.email).toBe("expiry@example.com");

    // 만료 직후(1초 지남): 거절
    await dbHandle.database.pool.query(`UPDATE "session" SET expires_at = $1`, [
      new Date(Date.now() - 1_000),
    ]);
    const expiredUser = await findSessionUser(new Headers({ cookie }));
    expect(expiredUser).toBeNull();
  });

  it("위조하거나 서명이 틀린 쿠키를 거절한다", async () => {
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "tamper@example.com", password: "password123" }),
      "sign-up/email",
    );
    const cookie = extractCookieHeader(signUpRes);

    expect(await findSessionUser(new Headers({ cookie: "better-auth.session_token=forged.invalidsig" }))).toBeNull();

    const tamperedSig = `${cookie.slice(0, -4)}XXXX`;
    expect(await findSessionUser(new Headers({ cookie: tamperedSig }))).toBeNull();

    const [nameValue] = cookie.split("=");
    expect(await findSessionUser(new Headers({ cookie: `${nameValue}=` }))).toBeNull();
  });

  it("각 사용자의 쿠키는 본인 정보만 반환하고 다른 사용자의 정보를 노출하지 않는다", async () => {
    const resA = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "alice@example.com", password: "password123" }),
      "sign-up/email",
    );
    const resB = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "bob@example.com", password: "password123" }),
      "sign-up/email",
    );

    const userA = await findSessionUser(new Headers({ cookie: extractCookieHeader(resA) }));
    const userB = await findSessionUser(new Headers({ cookie: extractCookieHeader(resB) }));

    expect(userA?.email).toBe("alice@example.com");
    expect(userB?.email).toBe("bob@example.com");
    expect(userA?.id).not.toBe(userB?.id);
  });

  it("Origin이 다르거나 없으면 403으로 거절하고, 허용한 세 경로 외에는 404를 반환한다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const noOrigin = await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email: "a@example.com", password: "password123" }, { origin: null }),
        "sign-in/email",
      );
      expect(noOrigin.status).toBe(403);
      expect(await noOrigin.json()).toEqual({ ok: false, code: "unavailable" });

      const evilOrigin = await handleAuthRequest(
        makeAuthRequest(
          "sign-in/email",
          { email: "a@example.com", password: "password123" },
          { origin: "https://evil.example.com" },
        ),
        "sign-in/email",
      );
      expect(evilOrigin.status).toBe(403);
      expect(await evilOrigin.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      errorSpy.mockRestore();
    }

    for (const disallowed of ["get-session", "list-sessions", "ok", "error", "sign-up", ""]) {
      const res = await handleAuthRequest(
        makeAuthRequest(disallowed, {}),
        disallowed,
      );
      expect(res.status).toBe(404);
    }
  });

  it("쿠키 속성은 HttpOnly, SameSite=Lax이며 https 주소일 때만 Secure를 붙인다", async () => {
    // http 주소: HttpOnly, SameSite=Lax, Secure 없음
    const httpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "httpcookie@example.com", password: "password123" }),
      "sign-up/email",
    );
    expect(httpRes.status).toBe(200);
    const httpCookies = httpRes.headers.getSetCookie();
    expect(httpCookies.length).toBeGreaterThan(0);
    for (const cookie of httpCookies) {
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).not.toMatch(/;\s*Secure\b/i);
    }

    // https 주소: 별도 Database 인스턴스로 새 Auth 생성해 Secure 속성 확인
    const httpsDb = createDatabase(dbHandle.config);
    const restoreHttps = bindTestAuthContext(httpsDb, {
      secret: TEST_AUTH_SECRET,
      url: "https://velt.example.com",
    });
    try {
      const httpsReq = new Request("https://velt.example.com/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://velt.example.com",
        },
        body: JSON.stringify({ email: "httpscookie@example.com", password: "password123" }),
      });
      const httpsRes = await handleAuthRequest(httpsReq, "sign-up/email");
      expect(httpsRes.status).toBe(200);
      const httpsCookies = httpsRes.headers.getSetCookie();
      expect(httpsCookies.length).toBeGreaterThan(0);
      for (const cookie of httpsCookies) {
        expect(cookie).toMatch(/HttpOnly/i);
        expect(cookie).toMatch(/SameSite=Lax/i);
        expect(cookie).toMatch(/;\s*Secure\b/i);
      }
    } finally {
      restoreHttps();
      await httpsDb.pool.end().catch(() => {});
    }
  });

  it("비밀번호 원문이 DB, 응답, 로그 어디에도 남지 않는다", async () => {
    const plainPassword = "VeryUniquePlainPassword#987654";
    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });

    try {
      const signUpRes = await handleAuthRequest(
        makeAuthRequest("sign-up/email", { email: "plain@example.com", password: plainPassword }),
        "sign-up/email",
      );
      const signUpBody = await signUpRes.text();
      expect(signUpRes.status).toBe(200);
      expect(signUpBody).not.toContain(plainPassword);
      expect(signUpRes.headers.getSetCookie().join(" ")).not.toContain(plainPassword);

      for (const table of ["user", "account", "session", "verification", "rate_limit", "login_lock"]) {
        const { rows } = await dbHandle.database.pool.query(`SELECT * FROM "${table}"`);
        expect(JSON.stringify(rows)).not.toContain(plainPassword);
      }

      // 틀린 로그인 시도 후에도 로그에 원문 없음
      await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email: "plain@example.com", password: `${plainPassword}_wrong` }),
        "sign-in/email",
      );
      expect(logs.join("\n")).not.toContain(plainPassword);
    } finally {
      errorSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("DB 장애 때 로그인 토큰이 로그와 예외 메시지에 남지 않는다 (회귀 테스트)", async () => {
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "dbdown@example.com", password: "password123" }),
      "sign-up/email",
    );
    expect(signUpRes.status).toBe(200);
    const cookie = extractCookieHeader(signUpRes);

    // 실제 발급된 세션 토큰 값 추출
    const { rows } = await dbHandle.database.pool.query<{ token: string }>(
      `SELECT token FROM "session" LIMIT 1`,
    );
    const sessionToken = rows[0]?.token;
    expect(sessionToken).toBeTruthy();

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

    const loggedOutput: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      loggedOutput.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(" "));
    });

    try {
      let caughtError: unknown;
      try {
        await findSessionUser(new Headers({ cookie }));
      } catch (error) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(Error);
      const errText =
        caughtError instanceof Error
          ? `${caughtError.message}\n${caughtError.stack ?? ""}\n${String(caughtError.cause ?? "")}`
          : String(caughtError);
      const allLogs = loggedOutput.join("\n");

      expect(errText).not.toContain(sessionToken!);
      expect(allLogs).not.toContain(sessionToken!);
      expect(errText).not.toContain(TEST_AUTH_SECRET);
      expect(allLogs).not.toContain(TEST_AUTH_SECRET);
    } finally {
      errorSpy.mockRestore();
      restoreBroken();
      await brokenDb.pool.end().catch(() => {});
    }
  });
});
