import { randomUUID } from "node:crypto";
import net from "node:net";
import { inspect } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCreateAsset,
  handleDeleteAsset,
  handleDeleteRecord,
  handleRenameAsset,
  handleSaveRecord,
} from "@/server/asset/handler";
import { loadAssetsView, loadAssetSummaryView } from "@/server/asset/view";
import { handleAuthRequest } from "@/server/auth/handler";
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

function makeAssetRequest(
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

describe("자산 API 보안, 타 사용자 격리, 오류 로그 보호 및 DB 제약", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("asset_security");
    restoreEnv = bindTestAuthContext(dbHandle.database);
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_asset", "asset_record", "asset", "session", "account", "user", "rate_limit", "login_lock" CASCADE',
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
    const body = {
      id,
      name: "비상금",
      type: "cash",
      record: { date: "2026-12-30", value: 100_000, principal: null },
    };

    expect(
      (await handleCreateAsset(makeAssetRequest("POST", "/api/assets", body), DEC_30_KST)).status,
    ).toBe(401);
    expect(
      (await handleRenameAsset(makeAssetRequest("PUT", `/api/assets/${id}`, { name: "변경" }), id))
        .status,
    ).toBe(401);
    expect(
      (await handleDeleteAsset(makeAssetRequest("DELETE", `/api/assets/${id}`), id)).status,
    ).toBe(401);
    expect(
      (
        await handleSaveRecord(
          makeAssetRequest("PUT", `/api/assets/${id}/records/2026-12-30`, {
            value: 100,
            principal: null,
          }),
          id,
          "2026-12-30",
          DEC_30_KST,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handleDeleteRecord(
          makeAssetRequest("DELETE", `/api/assets/${id}/records/2026-12-30`),
          id,
          "2026-12-30",
        )
      ).status,
    ).toBe(401);

    const alice = await signUpUser("asset-origin@example.com");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const evil = await handleCreateAsset(
        makeAssetRequest("POST", "/api/assets", body, {
          cookie: alice.cookie,
          origin: "https://evil.example.com",
        }),
        DEC_30_KST,
      );
      expect(evil.status).toBe(403);
      expect(await evil.json()).toEqual({ ok: false, code: "unavailable" });

      const noOrigin = await handleCreateAsset(
        makeAssetRequest("POST", "/api/assets", body, { cookie: alice.cookie, origin: null }),
        DEC_30_KST,
      );
      expect(noOrigin.status).toBe(403);
    } finally {
      errorSpy.mockRestore();
    }

    const badJson = await handleCreateAsset(
      makeAssetRequest("POST", "/api/assets", null, {
        cookie: alice.cookie,
        rawBody: "{broken-json",
      }),
      DEC_30_KST,
    );
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ ok: false, code: "invalid_input" });
  });

  it("다른 사용자의 조회·이름 변경·기록 추가/삭제·자산 삭제가 모두 막히고 없는 것과 응답이 같으며, 계정 삭제 시 함께 삭제된다", async () => {
    const alice = await signUpUser("alice-asset@example.com");
    const bob = await signUpUser("bob-asset@example.com");

    const aliceAssetId = randomUUID();
    const createRes = await handleCreateAsset(
      makeAssetRequest(
        "POST",
        "/api/assets",
        {
          id: aliceAssetId,
          name: "앨리스비밀계좌",
          type: "invest",
          record: { date: "2026-12-20", value: 9_000_000, principal: 8_000_000 },
        },
        { cookie: alice.cookie },
      ),
      DEC_30_KST,
    );
    expect(createRes.status).toBe(200);

    // 1. Bob 조회 시 Alice 자산이 전혀 보이지 않음
    const bobView = await loadAssetsView(dbHandle.database, bob.userId, "month", DEC_30_KST);
    const bobSummary = await loadAssetSummaryView(dbHandle.database, bob.userId, DEC_30_KST);
    expect(bobView.netWorth).toBeNull();
    expect(bobView.assets).toEqual([]);
    expect(bobSummary).toEqual({ netWorth: null, change: null });
    expect(JSON.stringify(bobView)).not.toContain("앨리스비밀계좌");

    // 2. Bob이 Alice 자산에 이름 변경·기록 추가·기록 삭제·자산 삭제 시도 -> 없는 id와 완전히 같은 404 not_found
    const missingId = randomUUID();

    const bobRenameAlice = await handleRenameAsset(
      makeAssetRequest("PUT", `/api/assets/${aliceAssetId}`, { name: "탈취" }, { cookie: bob.cookie }),
      aliceAssetId,
    );
    const bobRenameMissing = await handleRenameAsset(
      makeAssetRequest("PUT", `/api/assets/${missingId}`, { name: "탈취" }, { cookie: bob.cookie }),
      missingId,
    );
    expect(bobRenameAlice.status).toBe(404);
    expect(bobRenameMissing.status).toBe(404);
    expect(await bobRenameAlice.text()).toBe(await bobRenameMissing.text());

    const bobSaveRecAlice = await handleSaveRecord(
      makeAssetRequest(
        "PUT",
        `/api/assets/${aliceAssetId}/records/2026-12-30`,
        { value: 1, principal: 1 },
        { cookie: bob.cookie },
      ),
      aliceAssetId,
      "2026-12-30",
      DEC_30_KST,
    );
    const bobSaveRecMissing = await handleSaveRecord(
      makeAssetRequest(
        "PUT",
        `/api/assets/${missingId}/records/2026-12-30`,
        { value: 1, principal: 1 },
        { cookie: bob.cookie },
      ),
      missingId,
      "2026-12-30",
      DEC_30_KST,
    );
    expect(bobSaveRecAlice.status).toBe(404);
    expect(bobSaveRecMissing.status).toBe(404);
    expect(await bobSaveRecAlice.text()).toBe(await bobSaveRecMissing.text());

    const bobDelRecAlice = await handleDeleteRecord(
      makeAssetRequest("DELETE", `/api/assets/${aliceAssetId}/records/2026-12-20`, undefined, {
        cookie: bob.cookie,
      }),
      aliceAssetId,
      "2026-12-20",
    );
    const bobDelRecMissing = await handleDeleteRecord(
      makeAssetRequest("DELETE", `/api/assets/${missingId}/records/2026-12-20`, undefined, {
        cookie: bob.cookie,
      }),
      missingId,
      "2026-12-20",
    );
    expect(bobDelRecAlice.status).toBe(404);
    expect(bobDelRecMissing.status).toBe(404);
    expect(await bobDelRecAlice.text()).toBe(await bobDelRecMissing.text());

    const bobDelAssetAlice = await handleDeleteAsset(
      makeAssetRequest("DELETE", `/api/assets/${aliceAssetId}`, undefined, { cookie: bob.cookie }),
      aliceAssetId,
    );
    const bobDelAssetMissing = await handleDeleteAsset(
      makeAssetRequest("DELETE", `/api/assets/${missingId}`, undefined, { cookie: bob.cookie }),
      missingId,
    );
    expect(bobDelAssetAlice.status).toBe(404);
    expect(bobDelAssetMissing.status).toBe(404);
    expect(await bobDelAssetAlice.text()).toBe(await bobDelAssetMissing.text());

    // Alice 데이터는 그대로
    const aliceView = await loadAssetsView(dbHandle.database, alice.userId, "month", DEC_30_KST);
    expect(aliceView.assets).toHaveLength(1);
    expect(aliceView.assets[0]?.name).toBe("앨리스비밀계좌");

    // 3. 계정 삭제 시 asset, asset_record, deleted_asset 함께 삭제
    await dbHandle.database.pool.query(`DELETE FROM "user" WHERE id = $1`, [alice.userId]);
    for (const table of ["asset", "asset_record", "deleted_asset"]) {
      const { rows } = await dbHandle.database.pool.query(
        `SELECT 1 FROM "${table}" WHERE user_id = $1`,
        [alice.userId],
      );
      expect(rows).toHaveLength(0);
    }
  });

  it("데이터베이스 중단·질의 실패 시 503이며 로그와 예외에 금액, 이름, 사용자 id, 토큰이 남지 않는다", async () => {
    const alice = await signUpUser("asset-dbdown@example.com");
    const { rows: sessionRows } = await dbHandle.database.pool.query<{ token: string }>(
      `SELECT token FROM "session" WHERE user_id = $1 LIMIT 1`,
      [alice.userId],
    );
    const sessionToken = sessionRows[0]!.token;

    const secretName = "비밀주식계좌9999";
    const secretValue = 87_654_321;
    const secretPrincipal = 76_543_210;

    const logs: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logs.push(args.map((a) => inspect(a, { depth: 5, showHidden: true })).join(" "));
    });

    // 1. 실제 INSERT 질의 실패 시 503
    await dbHandle.database.pool.query(`
      CREATE OR REPLACE FUNCTION fail_asset_insert_log_test() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated_asset_failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_asset_insert_log_test
        BEFORE INSERT ON asset
        FOR EACH ROW EXECUTE FUNCTION fail_asset_insert_log_test();
    `);
    try {
      const saveRes = await handleCreateAsset(
        makeAssetRequest(
          "POST",
          "/api/assets",
          {
            id: randomUUID(),
            name: secretName,
            type: "invest",
            record: { date: "2026-12-30", value: secretValue, principal: secretPrincipal },
          },
          { cookie: alice.cookie },
        ),
        DEC_30_KST,
      );
      expect(saveRes.status).toBe(503);
      expect(await saveRes.json()).toEqual({ ok: false, code: "unavailable" });
    } finally {
      await dbHandle.database.pool.query(`
        DROP TRIGGER IF EXISTS trg_fail_asset_insert_log_test ON asset;
        DROP FUNCTION IF EXISTS fail_asset_insert_log_test();
      `);
    }

    // 2. DB 중단 시 503
    const closedPort = await getUnusedPort();
    const brokenDb = createDatabase({ ...dbHandle.config, host: "127.0.0.1", port: closedPort });
    const restoreBroken = bindTestAuthContext(brokenDb, {
      secret: TEST_AUTH_SECRET,
      url: TEST_AUTH_ORIGIN,
    });
    try {
      const downRes = await handleCreateAsset(
        makeAssetRequest(
          "POST",
          "/api/assets",
          {
            id: randomUUID(),
            name: secretName,
            type: "invest",
            record: { date: "2026-12-30", value: secretValue, principal: secretPrincipal },
          },
          { cookie: alice.cookie },
        ),
        DEC_30_KST,
      );
      expect(downRes.status).toBe(503);
    } finally {
      restoreBroken();
      await brokenDb.pool.end().catch(() => {});
    }

    // 3. loadAssetsView / loadAssetSummaryView 질의 실패 시 예외와 로그에 사용자 id·질의문 미노출
    const emptyDb = await createTestDatabase("asset_load_fail", { migrate: false });
    try {
      const sentinelUserId = "user-asset-sentinel-77777";
      for (const loadFn of [
        () => loadAssetsView(emptyDb.database, sentinelUserId, "month", DEC_30_KST),
        () => loadAssetSummaryView(emptyDb.database, sentinelUserId, DEC_30_KST),
      ]) {
        let caught: unknown;
        try {
          await loadFn();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        const err = caught as Error;
        expect(err.message).toBe("자산을 불러올 수 없습니다.");
        expect(err.cause).toBeUndefined();
        const inspected = inspect(err, { depth: 5, showHidden: true });
        expect(inspected).not.toContain(sentinelUserId);
        expect(inspected).not.toContain("Failed query");
        expect(inspected).not.toMatch(/\bselect\b/i);
      }

      const allLogs = logs.join("\n");
      for (const secret of [
        secretName,
        String(secretValue),
        String(secretPrincipal),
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

  it("데이터베이스 제약이 현금 원금, 음수 금액, 타 사용자 자산 참조를 직접 막는다", async () => {
    const alice = await signUpUser("asset-dbcheck-a@example.com");
    const bob = await signUpUser("asset-dbcheck-b@example.com");

    const cashId = randomUUID();
    await dbHandle.database.pool.query(
      `INSERT INTO asset (user_id, id, name, type) VALUES ($1, $2, '현금', 'cash')`,
      [alice.userId, cashId],
    );

    // 현금에 원금 직접 INSERT -> CHECK 제약 위반
    await expect(
      dbHandle.database.pool.query(
        `INSERT INTO asset_record (user_id, asset_id, asset_type, recorded_on, value, principal)
         VALUES ($1, $2, 'cash', '2026-12-30', 1000, 0)`,
        [alice.userId, cashId],
      ),
    ).rejects.toThrow(/asset_record_principal_type_check/);

    // 음수 금액 직접 INSERT -> CHECK 제약 위반
    await expect(
      dbHandle.database.pool.query(
        `INSERT INTO asset_record (user_id, asset_id, asset_type, recorded_on, value, principal)
         VALUES ($1, $2, 'cash', '2026-12-30', -1, null)`,
        [alice.userId, cashId],
      ),
    ).rejects.toThrow(/asset_record_value_check/);

    // Bob이 Alice의 asset_id에 직접 INSERT -> 복합 FK 제약 위반
    await expect(
      dbHandle.database.pool.query(
        `INSERT INTO asset_record (user_id, asset_id, asset_type, recorded_on, value, principal)
         VALUES ($1, $2, 'cash', '2026-12-30', 1000, null)`,
        [bob.userId, cashId],
      ),
    ).rejects.toThrow(/asset_record_asset_fk/);
  });
});
