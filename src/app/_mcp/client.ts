import type {
  CreateMcpKeyResult,
  DeleteMcpKeyResult,
  McpKeyErrorCode,
  McpKeyFailure,
  McpKeyInput,
} from "@/shared/mcp-key";

const ERROR_CODES: Record<McpKeyErrorCode, true> = {
  invalid_input: true,
  too_many: true,
  not_found: true,
  unauthorized: true,
  unavailable: true,
};

/** 성공하면 `secret`을 이때 한 번만 받습니다. 예외를 던지지 않습니다. */
export function createMcpKey(input: McpKeyInput): Promise<CreateMcpKeyResult> {
  return send("POST", "/api/mcp-keys", input);
}

/** 연결을 끊습니다. 그 키는 바로 쓸 수 없게 됩니다. 예외를 던지지 않습니다. */
export function deleteMcpKey(id: string): Promise<DeleteMcpKeyResult> {
  return send("DELETE", `/api/mcp-keys/${encodeURIComponent(id)}`);
}

async function send<T extends { ok: true }>(
  method: string,
  url: string,
  body?: object,
): Promise<T | McpKeyFailure> {
  try {
    const response = await fetch(url, {
      method,
      headers: body && { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as T | McpKeyFailure | null;
    if (response.ok && result?.ok === true) return result;
    if (result?.ok === false && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code };
    }
  } catch {
    // 연결이 끊겼거나 응답이 JSON이 아닌 경우
  }
  return { ok: false, code: "unavailable" };
}
