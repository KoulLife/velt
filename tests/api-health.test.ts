import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { createDatabase, type Database } from "@/server/db/client";
import { readDatabaseConfig } from "@/server/db/config";

type GlobalWithVeltDb = typeof globalThis & { veltDatabase?: Database };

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

describe("GET /api/health", () => {
  const store = globalThis as GlobalWithVeltDb;
  let originalDb: Database | undefined;
  let tempDb: Database | undefined;

  afterEach(async () => {
    if (tempDb) {
      await tempDb.pool.end().catch(() => {});
      tempDb = undefined;
    }
    store.veltDatabase = originalDb;
    originalDb = undefined;
  });

  it("데이터베이스가 정상이면 200, 문서와 동일한 JSON 본문, Cache-Control: no-store를 반환한다", async () => {
    originalDb = store.veltDatabase;
    tempDb = createDatabase(readDatabaseConfig(process.env));
    store.veltDatabase = tempDb;

    const response = await GET();
    const rawBody = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rawBody).toBe('{"status":"ok","database":"ok"}');
    expect(JSON.parse(rawBody)).toEqual({ status: "ok", database: "ok" });
  });

  it("데이터베이스에 연결할 수 없으면 503, 문서와 동일한 본문, Cache-Control: no-store를 반환하고 민감 정보와 오류 원문을 노출하지 않는다", async () => {
    const config = readDatabaseConfig(process.env);
    const closedPort = await getUnusedPort();

    originalDb = store.veltDatabase;
    tempDb = createDatabase({
      ...config,
      host: "127.0.0.1",
      port: closedPort,
      user: "sensitive-user-name",
      password: "sensitive-password-1234",
      database: "sensitive-db-name",
    });
    store.veltDatabase = tempDb;

    const response = await GET();
    const rawBody = await response.text();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rawBody).toBe('{"status":"error","database":"unavailable"}');
    expect(JSON.parse(rawBody)).toEqual({
      status: "error",
      database: "unavailable",
    });

    expect(rawBody).not.toContain("127.0.0.1");
    expect(rawBody).not.toContain(String(closedPort));
    expect(rawBody).not.toContain("sensitive-user-name");
    expect(rawBody).not.toContain("sensitive-password-1234");
    expect(rawBody).not.toContain("sensitive-db-name");
    expect(rawBody).not.toMatch(/ECONNREFUSED|ETIMEDOUT|timeout|Error:|stack/i);
  });
});
