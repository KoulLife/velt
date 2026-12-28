import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import {
  bindTestAuthContext,
  createTestDatabase,
  makeAuthRequest,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

describe("전체 요청 횟수 제한 (rate limit)", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("auth_ratelimit");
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

  it("로그인은 1분에 30번까지 허용하고 31번째는 X-Forwarded-For를 바꿔도 429로 막는다", async () => {
    for (let i = 1; i <= 30; i++) {
      const res = await handleAuthRequest(
        makeAuthRequest(
          "sign-in/email",
          { email: `user${i}@example.com`, password: "wrong-password" },
          { headers: { "x-forwarded-for": `203.0.113.${i}` } },
        ),
        "sign-in/email",
      );
      expect(res.status).toBe(401);
    }

    const res31 = await handleAuthRequest(
      makeAuthRequest(
        "sign-in/email",
        { email: "user31@example.com", password: "wrong-password" },
        { headers: { "x-forwarded-for": "198.51.100.99" } },
      ),
      "sign-in/email",
    );
    expect(res31.status).toBe(429);
    expect(await res31.json()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("가입은 10분에 10번까지 허용하고 11번째는 X-Forwarded-For를 바꿔도 429로 막는다", async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await handleAuthRequest(
        makeAuthRequest(
          "sign-up/email",
          { email: `signup${i}@example.com`, password: "password123" },
          { headers: { "x-forwarded-for": `203.0.113.${i}` } },
        ),
        "sign-up/email",
      );
      expect(res.status).toBe(200);
    }

    const res11 = await handleAuthRequest(
      makeAuthRequest(
        "sign-up/email",
        { email: "signup11@example.com", password: "password123" },
        { headers: { "x-forwarded-for": "198.51.100.77" } },
      ),
      "sign-up/email",
    );
    expect(res11.status).toBe(429);
    expect(await res11.json()).toEqual({ ok: false, code: "rate_limited" });
  });
});
