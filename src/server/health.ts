import type { Pool, QueryConfig } from "pg";
import type { HealthStatus } from "@/shared/health";

const DEADLINE_MS = 3_000;

/** 매번 실제로 질의합니다. 데이터베이스가 응답하지 않아도 3초 안에 끝납니다. */
export async function checkHealth(pool: Pool): Promise<HealthStatus> {
  // query_timeout은 응답 없는 연결을 풀에서 버리게 하고,
  // 아래 타이머는 이름 조회나 연결 대기까지 합친 전체 시간을 제한합니다.
  const query: QueryConfig & { query_timeout: number } = {
    text: "select 1",
    query_timeout: DEADLINE_MS,
  };

  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), DEADLINE_MS);
  });

  try {
    await Promise.race([pool.query(query), deadline]);
    return { status: "ok", database: "ok" };
  } catch {
    return { status: "error", database: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
