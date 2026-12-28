import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "@/server/db/client";
import { readDatabaseConfig } from "@/server/db/config";
import { checkHealth } from "@/server/health";

type Cleanup = () => Promise<void>;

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

async function startProxy(
  targetHost: string,
  targetPort: number,
  listenPort = 0,
): Promise<{
  port: number;
  freeze: () => void;
  stop: () => Promise<void>;
}> {
  const sockets = new Set<net.Socket>();
  const clientSockets = new Set<net.Socket>();
  let frozen = false;

  const server = net.createServer((clientSocket) => {
    const upstreamSocket = net.connect({ host: targetHost, port: targetPort });
    sockets.add(clientSocket);
    sockets.add(upstreamSocket);
    clientSockets.add(clientSocket);

    const cleanup = () => {
      sockets.delete(clientSocket);
      sockets.delete(upstreamSocket);
      clientSockets.delete(clientSocket);
      clientSocket.destroy();
      upstreamSocket.destroy();
    };

    clientSocket.on("error", cleanup);
    upstreamSocket.on("error", cleanup);
    clientSocket.on("close", cleanup);
    upstreamSocket.on("close", cleanup);

    clientSocket.on("data", (chunk) => {
      if (!frozen) upstreamSocket.write(chunk);
    });
    upstreamSocket.on("data", (chunk) => {
      if (!frozen) clientSocket.write(chunk);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("프록시 포트 확인 실패");
  }

  return {
    port: address.port,
    freeze: () => {
      frozen = true;
    },
    stop: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      clientSockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("checkHealth", () => {
  const cleanups: Cleanup[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  function trackDatabase(database: Database): Database {
    cleanups.push(async () => {
      await database.pool.end().catch(() => {});
    });
    return database;
  }

  it("실제 PostgreSQL에 연결되면 ok 상태를 반환한다", async () => {
    const config = readDatabaseConfig(process.env);
    const database = trackDatabase(createDatabase(config));

    const result = await checkHealth(database.pool);

    expect(result).toEqual({ status: "ok", database: "ok" });
  });

  it("연결할 수 없는 포트일 때 error/unavailable을 반환한다", async () => {
    const config = readDatabaseConfig(process.env);
    const closedPort = await getUnusedPort();
    const database = trackDatabase(
      createDatabase({ ...config, host: "127.0.0.1", port: closedPort }),
    );

    const result = await checkHealth(database.pool);

    expect(result).toEqual({ status: "error", database: "unavailable" });
  });

  it("접속은 되지만 응답하지 않는 서버일 때 5초 안에 unavailable을 반환한다", async () => {
    const config = readDatabaseConfig(process.env);
    const sockets = new Set<net.Socket>();
    const hangingServer = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => sockets.delete(socket));
    });

    await new Promise<void>((resolve, reject) => {
      hangingServer.once("error", reject);
      hangingServer.listen(0, "127.0.0.1", () => resolve());
    });

    cleanups.push(async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    });

    const address = hangingServer.address();
    if (!address || typeof address === "string") {
      throw new Error("임시 TCP 서버 포트 확인 실패");
    }

    const database = trackDatabase(
      createDatabase({ ...config, host: "127.0.0.1", port: address.port }),
    );

    const startedAt = Date.now();
    const result = await checkHealth(database.pool);
    const elapsedMs = Date.now() - startedAt;

    expect(result).toEqual({ status: "error", database: "unavailable" });
    expect(elapsedMs).toBeLessThan(5_000);
  });

  it("데이터베이스 연결이 끊겼다가 복구되면 같은 연결 풀로 다시 ok가 된다", async () => {
    const config = readDatabaseConfig(process.env);
    let proxy = await startProxy(config.host, config.port);
    const proxyPort = proxy.port;

    let proxyRunning = true;
    cleanups.push(async () => {
      if (proxyRunning) {
        await proxy.stop();
        proxyRunning = false;
      }
    });

    const database = trackDatabase(
      createDatabase({ ...config, host: "127.0.0.1", port: proxyPort }),
    );

    // 1. 정상 연결 확인
    expect(await checkHealth(database.pool)).toEqual({
      status: "ok",
      database: "ok",
    });

    // 2. 연결 끊김
    await proxy.stop();
    proxyRunning = false;

    const downResult = await checkHealth(database.pool);
    expect(downResult).toEqual({ status: "error", database: "unavailable" });

    // 3. 같은 포트로 복구 후 같은 연결 풀로 재확인
    proxy = await startProxy(config.host, config.port, proxyPort);
    proxyRunning = true;

    const recoveredResult = await checkHealth(database.pool);
    expect(recoveredResult).toEqual({ status: "ok", database: "ok" });
  });

  it("이미 연결된 상태에서 서버가 응답을 멈춰도 5초 안에 unavailable을 반환하고 미처리 거부가 발생하지 않는다", async () => {
    const config = readDatabaseConfig(process.env);
    const proxy = await startProxy(config.host, config.port);
    cleanups.push(() => proxy.stop());

    const database = trackDatabase(
      createDatabase({ ...config, host: "127.0.0.1", port: proxy.port }),
    );

    // 1. 연결을 먼저 수립해 유휴 연결을 풀에 확보
    expect(await checkHealth(database.pool)).toEqual({
      status: "ok",
      database: "ok",
    });

    // 2. 연결은 유지한 채 응답만 중단 (네트워크 블랙홀 시뮬레이션)
    proxy.freeze();

    const startedAt = Date.now();
    const result = await checkHealth(database.pool);
    const elapsedMs = Date.now() - startedAt;

    expect(result).toEqual({ status: "error", database: "unavailable" });
    expect(elapsedMs).toBeLessThan(5_000);

    // deadline이 먼저 끝난 뒤 query_timeout이나 소켓 종료로 뒤늦게 거부되더라도 미처리 거부가 없어야 함
    await proxy.stop();
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
});
