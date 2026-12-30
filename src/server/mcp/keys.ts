import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { seoulToday } from "@/server/budget/period";
import { lockUser } from "@/server/budget/store";
import { getDatabase, type Database } from "@/server/db/client";
import { mcpKey } from "@/server/db/schema";
import { UUID } from "@/server/expense/store";
import { logError } from "@/server/log";
import { isName, normalizeName } from "@/shared/budget-calc";
import {
  MAX_MCP_KEY_NAME_LENGTH,
  MAX_MCP_KEYS,
  type CreateMcpKeyResult,
  type DeleteMcpKeyResult,
  type McpKey,
  type McpKeyInput,
  type McpPermission,
} from "@/shared/mcp-key";

const PREFIX = "velt_";
const BEARER = /^Bearer +(velt_[A-Za-z0-9_-]{43})$/i;
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 120;

/** MCP 요청을 보낸 사용자. 키 값은 담지 않습니다. */
export type McpUser = { id: string; keyId: string; permission: McpPermission };

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

/**
 * MCP 요청의 사용자를 확인하는 유일한 곳입니다. 로그인 쿠키는 보지 않습니다.
 * 키가 없거나 틀리거나 끊겼거나 만료됐으면 구분하지 않고 `null`입니다.
 */
export async function resolveMcpUser(
  request: Request,
  now: Date = new Date(),
): Promise<McpUser | "rate_limited" | null> {
  const secret = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret) return null;

  // 확인과 횟수 세기를 한 문장으로 해서, 동시에 와도 빠짐없이 세고 끊은 키는 바로 거절합니다.
  // 마지막 사용일은 횟수를 셀 때 함께 적어 따로 쓰지 않습니다.
  const { windowStartedAt, windowCount } = mcpKey;
  const isNewWindow = sql`${windowStartedAt} <= ${new Date(now.getTime() - WINDOW_MS).toISOString()}::timestamptz`;
  const [found] = await getDatabase()
    .db.update(mcpKey)
    .set({
      windowStartedAt: sql`case when ${isNewWindow} then ${now.toISOString()}::timestamptz else ${windowStartedAt} end`,
      windowCount: sql`case when ${isNewWindow} then 1 else ${windowCount} + 1 end`,
      lastUsedOn: seoulToday(now),
    })
    .where(and(eq(mcpKey.keyHash, hash(secret)), gt(mcpKey.expiresAt, now)))
    .returning({
      keyId: mcpKey.id,
      id: mcpKey.userId,
      permission: mcpKey.permission,
      count: windowCount,
    });
  if (!found) return null;
  const { count, ...user } = found;
  return count > MAX_REQUESTS ? "rate_limited" : user;
}

/** 최근에 만든 것부터 */
export async function loadMcpKeys(
  { db }: Database,
  userId: string,
  now: Date = new Date(),
): Promise<McpKey[]> {
  try {
    const rows = await db
      .select()
      .from(mcpKey)
      .where(eq(mcpKey.userId, userId))
      .orderBy(desc(mcpKey.createdAt), desc(mcpKey.id));
    return rows.map((row) => toMcpKey(row, now));
  } catch (error) {
    // 원래 오류를 그대로 던지면 Next.js가 질의 값까지 로그에 남깁니다.
    logError("mcp", "연결 조회 실패", error);
    throw new Error("AI 연결을 불러올 수 없습니다.");
  }
}

export async function createMcpKey(
  { db }: Database,
  userId: string,
  input: McpKeyInput,
  now: Date = new Date(),
): Promise<CreateMcpKeyResult> {
  const name = normalizeName(input.name);
  if (!isName(name, MAX_MCP_KEY_NAME_LENGTH)) return { ok: false, code: "invalid_input" };

  const secret = PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = new Date(now);
  expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + 1);

  return db.transaction(async (tx): Promise<CreateMcpKeyResult> => {
    if (!(await lockUser(tx, userId))) return { ok: false, code: "unauthorized" };
    if ((await tx.$count(mcpKey, eq(mcpKey.userId, userId))) >= MAX_MCP_KEYS) {
      return { ok: false, code: "too_many" };
    }
    const [row] = await tx
      .insert(mcpKey)
      .values({
        id: randomUUID(),
        userId,
        name,
        permission: input.permission,
        keyHash: hash(secret),
        createdAt: now,
        expiresAt,
        windowStartedAt: now,
      })
      .returning();
    return { ok: true, key: toMcpKey(row!, now), secret };
  });
}

export async function deleteMcpKey(
  { db }: Database,
  userId: string,
  id: string,
): Promise<DeleteMcpKeyResult> {
  if (!UUID.test(id)) return { ok: false, code: "not_found" };
  const removed = await db
    .delete(mcpKey)
    .where(and(eq(mcpKey.userId, userId), eq(mcpKey.id, id)))
    .returning({ id: mcpKey.id });
  return removed.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

function toMcpKey(row: typeof mcpKey.$inferSelect, now: Date): McpKey {
  return {
    id: row.id,
    name: row.name,
    permission: row.permission,
    createdOn: seoulToday(row.createdAt),
    expiresOn: seoulToday(row.expiresAt),
    lastUsedOn: row.lastUsedOn,
    expired: row.expiresAt <= now,
  };
}
