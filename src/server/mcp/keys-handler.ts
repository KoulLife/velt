import { findSessionUser } from "@/server/auth/session";
import { getDatabase, type Database } from "@/server/db/client";
import { isTrustedOrigin, readJson } from "@/server/http";
import { logError } from "@/server/log";
import {
  MCP_PERMISSIONS,
  type CreateMcpKeyResult,
  type DeleteMcpKeyResult,
  type McpKeyErrorCode,
  type McpKeyInput,
} from "@/shared/mcp-key";
import { createMcpKey, deleteMcpKey } from "./keys";

const BODY_MAX_BYTES = 8 * 1024;

type Result = CreateMcpKeyResult | DeleteMcpKeyResult;

const STATUS: Record<McpKeyErrorCode, number> = {
  invalid_input: 400,
  too_many: 409,
  not_found: 404,
  unauthorized: 401,
  unavailable: 503,
};

export function handleCreateMcpKey(request: Request, now: Date = new Date()): Promise<Response> {
  return handle(request, async (database, userId) => {
    const input = readInput(await readJson(request, BODY_MAX_BYTES));
    return input
      ? createMcpKey(database, userId, input, now)
      : { ok: false, code: "invalid_input" };
  });
}

export function handleDeleteMcpKey(request: Request, id: string): Promise<Response> {
  return handle(request, (database, userId) => deleteMcpKey(database, userId, id));
}

/** 로그인 쿠키로만 확인하므로 연결 키로는 키를 만들거나 끊을 수 없습니다. */
async function handle(
  request: Request,
  action: (database: Database, userId: string) => Promise<Result>,
): Promise<Response> {
  try {
    if (!isTrustedOrigin(request, "mcp")) return respond({ ok: false, code: "unavailable" }, 403);

    const user = await findSessionUser(request.headers);
    if (!user) return respond({ ok: false, code: "unauthorized" });

    return respond(await action(getDatabase(), user.id));
  } catch (error) {
    logError("mcp", "연결 저장 실패", error);
    return respond({ ok: false, code: "unavailable" });
  }
}

function respond(result: Result, status = result.ok ? 200 : STATUS[result.code]): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

function readInput(body: unknown): McpKeyInput | null {
  if (typeof body !== "object" || body === null || !("name" in body)) return null;
  const permission = MCP_PERMISSIONS.find((item) => "permission" in body && item === body.permission);
  return typeof body.name === "string" && permission ? { name: body.name, permission } : null;
}
