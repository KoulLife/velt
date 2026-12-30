import { createHash } from "node:crypto";
import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as mcpRoute from "@/app/api/mcp/route";
import { handleAuthRequest } from "@/server/auth/handler";
import { createDatabase } from "@/server/db/client";
import { handleMcp } from "@/server/mcp/handler";
import { createMcpKey } from "@/server/mcp/keys";
import {
  bindTestAuthContext,
  createTestDatabase,
  makeAuthRequest,
  TEST_AUTH_ORIGIN,
  TEST_AUTH_SECRET,
  type AuthEnvRestore,
  type TestDatabaseHandle,
} from "./_helpers/test-db";

const BASE_NOW = new Date("2026-12-30T03:00:00Z");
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

function makeMcpRequest(
  rawBody: string,
  options: {
    bearer?: string;
    host?: string | null;
    origin?: string | null;
    protocolVersion?: string;
  } = {},
): Request {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  });
  const host = options.host === undefined ? TEST_HOST : options.host;
  if (host !== null) headers.set("host", host);
  if (options.origin !== undefined && options.origin !== null) {
    headers.set("origin", options.origin);
  }
  if (options.bearer) headers.set("authorization", `Bearer ${options.bearer}`);
  if (options.protocolVersion) headers.set("mcp-protocol-version", options.protocolVersion);

  return new Request(`${TEST_AUTH_ORIGIN}/api/mcp`, {
    method: "POST",
    headers,
    body: rawBody,
  });
}

async function parseMcpResponse(response: Response): Promise<Record<string, unknown>> {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (contentType.includes("text/event-stream")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    expect(dataLines.length).toBeGreaterThan(0);
    return JSON.parse(dataLines[dataLines.length - 1]!) as Record<string, unknown>;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

describe("MCP 프로토콜 규격, 보안 헤더, 도구 목록·annotations 및 503 로그 보호", () => {
  let dbHandle: TestDatabaseHandle;
  let restoreEnv: AuthEnvRestore;

  beforeAll(async () => {
    dbHandle = await createTestDatabase("mcp_protocol");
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

  async function createUserWithKeys(email: string) {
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
    return { userId, readSecret: readKey.secret, writeSecret: writeKey.secret };
  }

  it("route 파일은 POST만 export하여 GET/DELETE가 405로 처리된다", () => {
    expect(typeof mcpRoute.POST).toBe("function");
    expect("GET" in mcpRoute).toBe(false);
    expect("DELETE" in mcpRoute).toBe(false);
  });

  it("규격 버전 2025-06-18, 2025-11-25, 2026-07-28로 초기화, 도구 목록, 호출이 동작한다", async () => {
    const { readSecret } = await createUserWithKeys("mcp-ver@example.com");

    for (const version of ["2025-06-18", "2025-11-25", "2026-07-28"]) {
      const initRes = await handleMcp(
        makeMcpRequest(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: version,
              capabilities: {},
              clientInfo: { name: "qa-client", version: "1.0.0" },
            },
          }),
          { bearer: readSecret },
        ),
        BASE_NOW,
      );
      expect(initRes.status).toBe(200);
      const initJson = (await parseMcpResponse(initRes)) as {
        result: { protocolVersion: string; serverInfo: { name: string } };
      };
      expect(initJson.result.serverInfo.name).toBe("velt");
      const negotiated = initJson.result.protocolVersion;
      expect(typeof negotiated).toBe("string");

      const listRes = await handleMcp(
        makeMcpRequest(
          JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
          { bearer: readSecret, protocolVersion: negotiated },
        ),
        BASE_NOW,
      );
      expect(listRes.status).toBe(200);
      const listJson = (await parseMcpResponse(listRes)) as {
        result: { tools: Array<{ name: string }> };
      };
      expect(listJson.result.tools.map((t) => t.name)).toEqual([
        "get_month_status",
        "list_expenses",
        "get_net_worth",
      ]);

      const callRes = await handleMcp(
        makeMcpRequest(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "get_net_worth", arguments: {} },
          }),
          { bearer: readSecret, protocolVersion: negotiated },
        ),
        BASE_NOW,
      );
      expect(callRes.status).toBe(200);
      const callJson = (await parseMcpResponse(callRes)) as {
        result: { isError?: boolean; structuredContent: { netWorth: number | null } };
      };
      expect(callJson.result.isError).not.toBe(true);
      expect(callJson.result.structuredContent.netWorth).toBeNull();
    }
  });

  it("2026-07-28 규격을 그대로 쓰는 앱에서 동작하고, 알림 신청은 오류 기록 없이 거절한다", async () => {
    const { readSecret } = await createUserWithKeys("mcp-modern@example.com");
    const send = async (method: string, params: object = {}) => {
      const request = makeMcpRequest(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 7,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "qa-client", version: "1.0.0" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
        { bearer: readSecret, protocolVersion: "2026-07-28" },
      );
      request.headers.set("mcp-method", method);
      if ("name" in params) request.headers.set("mcp-name", String(params.name));
      return parseMcpResponse(await handleMcp(request, BASE_NOW));
    };
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const discovered = (await send("server/discover")) as {
        result: { supportedVersions: string[]; capabilities: { tools: { listChanged?: boolean } } };
      };
      expect(discovered.result.supportedVersions).toContain("2026-07-28");
      // 알림을 보낼 수 있다고 알리면 앱이 신청하고 거절당하기를 되풀이합니다.
      expect(discovered.result.capabilities.tools.listChanged ?? false).toBe(false);

      const listed = (await send("tools/list")) as { result: { tools: unknown[] } };
      expect(listed.result.tools).toHaveLength(3);

      const called = (await send("tools/call", { name: "get_net_worth", arguments: {} })) as {
        result: { isError?: boolean; structuredContent: { netWorth: number | null } };
      };
      expect(called.result.isError).not.toBe(true);
      expect(called.result.structuredContent.netWorth).toBeNull();

      const refused = await send("subscriptions/listen", { notifications: { toolsListChanged: true } });
      expect(refused).toMatchObject({ id: 7, error: { code: -32601 } });
      expect(errorLog).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
    }
  });

  it("다른 Host/Origin 403, 256KB 초과 413, 잘못된 JSON 400(-32700), 묶음 요청 400(-32600)으로 거절한다", async () => {
    const { readSecret } = await createUserWithKeys("mcp-sec@example.com");
    const validBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

    // 다른 Host -> 403
    const badHost = await handleMcp(
      makeMcpRequest(validBody, { bearer: readSecret, host: "evil.example.com" }),
      BASE_NOW,
    );
    expect(badHost.status).toBe(403);

    // 다른 Origin -> 403
    const badOrigin = await handleMcp(
      makeMcpRequest(validBody, { bearer: readSecret, origin: "https://evil.example.com" }),
      BASE_NOW,
    );
    expect(badOrigin.status).toBe(403);

    // 같은 Origin -> 200
    const sameOrigin = await handleMcp(
      makeMcpRequest(validBody, { bearer: readSecret, origin: TEST_AUTH_ORIGIN }),
      BASE_NOW,
    );
    expect(sameOrigin.status).toBe(200);

    // 256KB 초과 -> 413
    const oversized = "x".repeat(256 * 1024 + 1);
    const overRes = await handleMcp(
      makeMcpRequest(oversized, { bearer: readSecret }),
      BASE_NOW,
    );
    expect(overRes.status).toBe(413);

    // 잘못된 JSON -> 400, -32700
    const badJsonRes = await handleMcp(
      makeMcpRequest("{not-json", { bearer: readSecret }),
      BASE_NOW,
    );
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).error.code).toBe(-32700);

    // 묶음 요청(배열) -> 400, -32600
    const batchRes = await handleMcp(
      makeMcpRequest(
        JSON.stringify([
          { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
          { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        ]),
        { bearer: readSecret },
      ),
      BASE_NOW,
    );
    expect(batchRes.status).toBe(400);
    expect((await batchRes.json()).error.code).toBe(-32600);
  });

  it("보기 키는 3개, 쓰기 키는 6개의 도구를 반환하며 annotations 값이 명세와 정확히 같다", async () => {
    const { readSecret, writeSecret } = await createUserWithKeys("mcp-tools-list@example.com");

    const readListRes = await handleMcp(
      makeMcpRequest(
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        { bearer: readSecret, protocolVersion: "2025-11-25" },
      ),
      BASE_NOW,
    );
    expect(readListRes.status).toBe(200);
    const readTools = (
      (await parseMcpResponse(readListRes)) as {
        result: { tools: Array<{ name: string; annotations?: Record<string, unknown> }> };
      }
    ).result.tools;
    expect(readTools).toHaveLength(3);
    expect(readTools.map((t) => t.name)).toEqual([
      "get_month_status",
      "list_expenses",
      "get_net_worth",
    ]);

    const writeListRes = await handleMcp(
      makeMcpRequest(
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
        { bearer: writeSecret, protocolVersion: "2025-11-25" },
      ),
      BASE_NOW,
    );
    expect(writeListRes.status).toBe(200);
    const writeTools = (
      (await parseMcpResponse(writeListRes)) as {
        result: { tools: Array<{ name: string; annotations?: Record<string, unknown> }> };
      }
    ).result.tools;
    expect(writeTools).toHaveLength(6);
    expect(writeTools.map((t) => t.name)).toEqual([
      "get_month_status",
      "list_expenses",
      "get_net_worth",
      "prepare_expenses",
      "prepare_asset_records",
      "save_prepared",
    ]);

    const byName = new Map(writeTools.map((t) => [t.name, t.annotations]));
    for (const readName of ["get_month_status", "list_expenses", "get_net_worth"]) {
      expect(byName.get(readName)).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    }
    for (const prepName of ["prepare_expenses", "prepare_asset_records"]) {
      expect(byName.get(prepName)).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
    }
    expect(byName.get("save_prepared")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("DB 중단 시 503이며 로그와 응답에 키 원문, 해시, 금액, 내용, 이름, 사용자 id가 남지 않는다", async () => {
    const { userId, writeSecret } = await createUserWithKeys("mcp-503@example.com");
    const keyHash = createHash("sha256").update(writeSecret).digest("hex");
    const secretMemo = "비밀가맹점98765";
    const secretAmount = 777_777;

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
      const res = await handleMcp(
        makeMcpRequest(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "prepare_expenses",
              arguments: {
                expenses: [
                  { date: "2026-12-30", amount: secretAmount, category: "식비", memo: secretMemo },
                ],
              },
            },
          }),
          { bearer: writeSecret, protocolVersion: "2025-11-25" },
        ),
        BASE_NOW,
      );
      expect(res.status).toBe(503);
      const resText = await res.text();
      const allLogs = errorSpy.mock.calls.map((args) => args.map(String).join(" ")).join("\n");

      for (const forbidden of [
        writeSecret,
        keyHash,
        String(secretAmount),
        secretMemo,
        "쓰기키",
        userId,
      ]) {
        expect(resText).not.toContain(forbidden);
        expect(allLogs).not.toContain(forbidden);
      }
    } finally {
      restoreBroken();
      errorSpy.mockRestore();
      await brokenDb.pool.end().catch(() => {});
      bindTestAuthContext(dbHandle.database);
    }
  });
});
