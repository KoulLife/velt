import { logError } from "@/server/log";
import type { Database, Transaction } from "./client";

/** 한 화면의 값들이 서로 맞도록 모두 한 시점의 내용에서 읽습니다. */
export async function readSnapshot<T>(
  { db }: Database,
  { scope, message }: { scope: string; message: string },
  read: (tx: Transaction) => Promise<T>,
): Promise<T> {
  try {
    return await db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
  } catch (error) {
    // 원래 오류를 그대로 던지면 Next.js가 질의 값까지 로그에 남깁니다.
    logError(scope, "조회 실패", error);
    throw new Error(message);
  }
}
