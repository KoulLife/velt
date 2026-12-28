import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import { user } from "@/server/db/schema";
import {
  bindTestAuthContext,
  createTestDatabase,
  makeAuthRequest,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

describe("인증 API 입력 경계값, 동시 가입, 오류 일관성", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("auth_api");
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

  it("비밀번호 길이 경계값(7/8/128/129자)을 정확히 검사한다", async () => {
    const res7 = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "p7@example.com", password: "a".repeat(7) }),
      "sign-up/email",
    );
    expect(res7.status).toBe(400);
    expect(await res7.json()).toEqual({ ok: false, code: "password_too_short" });

    const res8 = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "p8@example.com", password: "a".repeat(8) }),
      "sign-up/email",
    );
    expect(res8.status).toBe(200);
    expect(await res8.json()).toEqual({ ok: true });

    const res128 = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "p128@example.com", password: "b".repeat(128) }),
      "sign-up/email",
    );
    expect(res128.status).toBe(200);
    expect(await res128.json()).toEqual({ ok: true });

    const res129 = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "p129@example.com", password: "b".repeat(129) }),
      "sign-up/email",
    );
    expect(res129.status).toBe(400);
    expect(await res129.json()).toEqual({ ok: false, code: "password_too_long" });
  });

  it("앞뒤 공백이 있는 비밀번호를 그대로 유지하고 공백을 제거한 비밀번호는 거절한다", async () => {
    const spacedPassword = "  my pass  ";
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "space@example.com", password: spacedPassword }),
      "sign-up/email",
    );
    expect(signUpRes.status).toBe(200);

    const exactLogin = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "space@example.com", password: spacedPassword }),
      "sign-in/email",
    );
    expect(exactLogin.status).toBe(200);
    expect(await exactLogin.json()).toEqual({ ok: true });

    const trimmedLogin = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "space@example.com", password: spacedPassword.trim() }),
      "sign-in/email",
    );
    expect(trimmedLogin.status).toBe(401);
    expect(await trimmedLogin.json()).toEqual({ ok: false, code: "invalid_credentials" });
  });

  it("이메일의 앞뒤 공백을 제거하고 소문자로 정규화해 저장 및 로그인한다", async () => {
    const signUpRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", {
        email: "  Mixed.Case@Example.COM  ",
        password: "password123",
      }),
      "sign-up/email",
    );
    expect(signUpRes.status).toBe(200);

    const users = await dbHandle.database.db.select({ email: user.email }).from(user);
    expect(users).toEqual([{ email: "mixed.case@example.com" }]);

    const dupRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", {
        email: "mixed.case@example.com",
        password: "password123",
      }),
      "sign-up/email",
    );
    expect(dupRes.status).toBe(409);
    expect(await dupRes.json()).toEqual({ ok: false, code: "email_taken" });

    const loginRes = await handleAuthRequest(
      makeAuthRequest("sign-in/email", {
        email: "  MIXED.CASE@example.com ",
        password: "password123",
      }),
      "sign-in/email",
    );
    expect(loginRes.status).toBe(200);
  });

  it("잘못된 이메일 형식, 빈 값, 잘못된 JSON, 너무 큰 본문을 거절한다", async () => {
    for (const badEmail of ["", "   ", "not-an-email", "a@b", "@example.com", "a @b.com"]) {
      const res = await handleAuthRequest(
        makeAuthRequest("sign-up/email", { email: badEmail, password: "password123" }),
        "sign-up/email",
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, code: "invalid_email" });
    }

    const emptyPasswordRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "empty-pw@example.com", password: "" }),
      "sign-up/email",
    );
    expect(emptyPasswordRes.status).toBe(400);
    expect(await emptyPasswordRes.json()).toEqual({ ok: false, code: "password_too_short" });

    const badJsonRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", null, { rawBody: "{not-json" }),
      "sign-up/email",
    );
    expect(badJsonRes.status).toBe(400);
    expect(await badJsonRes.json()).toEqual({ ok: false, code: "unavailable" });

    const hugeBody = JSON.stringify({
      email: "huge@example.com",
      password: "password123",
      padding: "x".repeat(9 * 1024),
    });
    const hugeRes = await handleAuthRequest(
      makeAuthRequest("sign-up/email", null, { rawBody: hugeBody }),
      "sign-up/email",
    );
    expect(hugeRes.status).toBe(400);
    expect(await hugeRes.json()).toEqual({ ok: false, code: "unavailable" });
  });

  it("같은 이메일로 동시에 가입 요청을 보내면 계정 1개만 생성되고 나머지는 email_taken이다", async () => {
    const emails = [
      "race@example.com",
      "RACE@example.com",
      "  race@Example.com ",
      "race@EXAMPLE.COM",
      "Race@example.com",
    ];

    const responses = await Promise.all(
      emails.map((email) =>
        handleAuthRequest(
          makeAuthRequest("sign-up/email", { email, password: "password123" }),
          "sign-up/email",
        ),
      ),
    );

    const results = await Promise.all(
      responses.map(async (res) => ({ status: res.status, body: await res.json() })),
    );

    const succeeded = results.filter((r) => r.status === 200);
    const taken = results.filter(
      (r) => r.status === 409 && r.body.ok === false && r.body.code === "email_taken",
    );

    expect(succeeded).toHaveLength(1);
    expect(taken).toHaveLength(emails.length - 1);

    const countRows = await dbHandle.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(user);
    expect(countRows[0]?.count).toBe(1);
  });

  it("없는 이메일과 틀린 비밀번호의 상태 코드와 응답 본문이 완전히 같다", async () => {
    await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email: "exists@example.com", password: "correct-password" }),
      "sign-up/email",
    );

    const wrongPwRes = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "exists@example.com", password: "wrong-password" }),
      "sign-in/email",
    );
    const missingUserRes = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "nobody@example.com", password: "wrong-password" }),
      "sign-in/email",
    );

    const wrongPwText = await wrongPwRes.text();
    const missingUserText = await missingUserRes.text();

    expect(wrongPwRes.status).toBe(401);
    expect(missingUserRes.status).toBe(401);
    expect(wrongPwText).toBe('{"ok":false,"code":"invalid_credentials"}');
    expect(missingUserText).toBe(wrongPwText);
  });
});
