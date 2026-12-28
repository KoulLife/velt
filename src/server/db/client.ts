import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { readDatabaseConfig, type DatabaseConfig } from "./config";
import * as schema from "./schema";

export function createDatabase(config: DatabaseConfig) {
  const pool = new Pool({ ...config, connectionTimeoutMillis: 2_000 });

  // 쉬고 있던 연결이 끊길 때 이 처리가 없으면 Node 프로세스가 종료됩니다.
  // 끊긴 연결은 풀이 버리고, 다음 요청에서 새로 연결합니다.
  pool.on("error", () => {
    console.error("데이터베이스와의 연결이 끊겼습니다.");
  });

  return { pool, db: drizzle({ client: pool, schema }) };
}

export type Database = ReturnType<typeof createDatabase>;
export type Transaction = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

// 개발 중 코드가 다시 로드돼도 연결 풀이 늘어나지 않도록 하나만 둡니다.
const store = globalThis as typeof globalThis & { veltDatabase?: Database };

/** 처음 쓸 때 연결 풀을 만듭니다. 빌드할 때는 접속 정보가 필요 없습니다. */
export function getDatabase(): Database {
  return (store.veltDatabase ??= createDatabase(readDatabaseConfig(process.env)));
}
