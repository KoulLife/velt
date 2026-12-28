import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleAuthRequest } from "@/server/auth/handler";
import {
  bindTestAuthContext,
  createTestDatabase,
  makeAuthRequest,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

const hashEmail = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

describe("이메일별 로그인 잠금", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("auth_lock");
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

  async function signUpUser(email: string, password: string) {
    const res = await handleAuthRequest(
      makeAuthRequest("sign-up/email", { email, password }),
      "sign-up/email",
    );
    expect(res.status).toBe(200);
  }

  async function clearGlobalRateLimit() {
    await dbHandle.database.pool.query('TRUNCATE TABLE "rate_limit"');
  }

  it("9번 틀린 뒤에는 맞는 비밀번호로 성공하고, 10번 틀리면 맞는 비밀번호도 429로 막힌다", async () => {
    await signUpUser("nine@example.com", "correct-password");

    for (let i = 0; i < 9; i++) {
      const res = await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email: "nine@example.com", password: "wrong-password" }),
        "sign-in/email",
      );
      expect(res.status).toBe(401);
    }

    const okAfter9 = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "nine@example.com", password: "correct-password" }),
      "sign-in/email",
    );
    expect(okAfter9.status).toBe(200);

    // 10번째 실패로 잠금 진입
    const fail10 = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "nine@example.com", password: "wrong-password" }),
      "sign-in/email",
    );
    expect(fail10.status).toBe(401);

    // 잠금 중에는 맞는 비밀번호도 429
    const blocked = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "nine@example.com", password: "correct-password" }),
      "sign-in/email",
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("15분 경계 전에는 막히고 15분이 지나면 다시 로그인할 수 있다", async () => {
    const email = "window@example.com";
    await signUpUser(email, "correct-password");

    for (let i = 0; i < 10; i++) {
      const res = await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email, password: "wrong-password" }),
        "sign-in/email",
      );
      expect(res.status).toBe(401);
    }

    const emailHash = hashEmail(email);

    // 15분 만료 직전(1초 남음): 여전히 429
    await dbHandle.database.pool.query(
      `UPDATE login_lock
       SET locked_until = now() + interval '1 second',
           expires_at = now() + interval '1 second'
       WHERE email_hash = $1`,
      [emailHash],
    );
    const beforeBoundary = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email, password: "correct-password" }),
      "sign-in/email",
    );
    expect(beforeBoundary.status).toBe(429);

    // 15분 만료 직후(1초 지남): 다시 성공
    await dbHandle.database.pool.query(
      `UPDATE login_lock
       SET failed_at = array(select t - interval '16 minutes' from unnest(failed_at) as t),
           locked_until = now() - interval '1 second',
           expires_at = now() - interval '1 second'
       WHERE email_hash = $1`,
      [emailHash],
    );
    const afterBoundary = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email, password: "correct-password" }),
      "sign-in/email",
    );
    expect(afterBoundary.status).toBe(200);
    expect(await afterBoundary.json()).toEqual({ ok: true });
  });

  it("동시에 25건 틀린 로그인을 보내도 최대 10건만 시도되고 나머지는 429로 막힌다", async () => {
    const email = "burst@example.com";
    await signUpUser(email, "correct-password");
    await clearGlobalRateLimit();

    const responses = await Promise.all(
      Array.from({ length: 25 }, () =>
        handleAuthRequest(
          makeAuthRequest("sign-in/email", { email, password: "wrong-password" }),
          "sign-in/email",
        ),
      ),
    );

    const statuses = responses.map((r) => r.status);
    const authFailures = statuses.filter((s) => s === 401);
    const rateLimited = statuses.filter((s) => s === 429);

    expect(authFailures).toHaveLength(10);
    expect(rateLimited).toHaveLength(15);
  });

  it("대소문자를 바꿔도 같은 잠금이 적용되고, 다른 이메일은 영향이 없으며, 없는 이메일도 똑같이 잠긴다", async () => {
    await signUpUser("target@example.com", "correct-password");
    await signUpUser("other@example.com", "correct-password");

    for (let i = 0; i < 10; i++) {
      const variant = i % 2 === 0 ? "Target@Example.COM" : "target@example.com";
      const res = await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email: variant, password: "wrong-password" }),
        "sign-in/email",
      );
      expect(res.status).toBe(401);
    }

    // 대소문자 변형 모두 429
    const upperBlocked = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "TARGET@EXAMPLE.COM", password: "correct-password" }),
      "sign-in/email",
    );
    expect(upperBlocked.status).toBe(429);

    // 다른 이메일은 정상 로그인
    const otherOk = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "other@example.com", password: "correct-password" }),
      "sign-in/email",
    );
    expect(otherOk.status).toBe(200);

    // 가입되지 않은 이메일도 10번 실패 후 429
    await clearGlobalRateLimit();
    for (let i = 0; i < 10; i++) {
      const res = await handleAuthRequest(
        makeAuthRequest("sign-in/email", { email: "ghost@example.com", password: "wrong-password" }),
        "sign-in/email",
      );
      expect(res.status).toBe(401);
    }
    const ghostBlocked = await handleAuthRequest(
      makeAuthRequest("sign-in/email", { email: "GHOST@example.com", password: "wrong-password" }),
      "sign-in/email",
    );
    expect(ghostBlocked.status).toBe(429);
    expect(await ghostBlocked.json()).toEqual({ ok: false, code: "rate_limited" });
  });
});
