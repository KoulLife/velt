import { createMcpHandler } from "@modelcontextprotocol/server";
import { readAuthConfig } from "@/server/auth/config";
import { readBody } from "@/server/http";
import { logError } from "@/server/log";
import { resolveMcpUser } from "./keys";
import { buildServer, toAuthInfo } from "./server";

const BODY_MAX_BYTES = 256 * 1024;
const METHOD_NOT_FOUND = -32601;

const mcp = createMcpHandler(({ authInfo }) => buildServer(authInfo), {
  // 알림 신청은 아래에서 먼저 거절합니다. 빠져나온 신청이 있어도 연결을 열어 두지 않습니다.
  maxSubscriptions: 0,
  // SDK의 기록에는 요청 내용이 들어갈 수 있어 오류의 종류만 남깁니다.
  logger: {},
  onerror: (error) => logError("mcp", "요청 처리 실패", error),
});

export async function handleMcp(request: Request, now: Date = new Date()): Promise<Response> {
  try {
    if (!isExpectedAddress(request)) {
      return refuse(403, "이 주소로는 연결할 수 없습니다. Velt 설정에 보이는 MCP 주소를 그대로 쓰세요.");
    }

    const user = await resolveMcpUser(request, now);
    if (!user) {
      return refuse(401, "연결 키를 확인할 수 없습니다. Velt 설정에서 새 연결을 만드세요.", {
        "WWW-Authenticate": "Bearer",
      });
    }
    if (user === "rate_limited") {
      return refuse(429, "요청이 너무 많습니다. 1분 뒤에 다시 하세요.", { "Retry-After": "60" });
    }

    const body = await readBody(request, BODY_MAX_BYTES);
    if (body === null) return refuse(413, "요청이 256KB보다 큽니다. 나눠서 보내세요.");
    const parsedBody = parse(body);
    if (parsedBody === undefined) return refuse(400, "요청이 JSON이 아닙니다.", {}, -32700);
    // 여러 요청을 한 번에 묶어 보내면 1분 횟수 제한을 피할 수 있습니다.
    if (Array.isArray(parsedBody)) return refuse(400, "요청은 하나씩 보내야 합니다.", {}, -32600);

    // 보낼 알림이 없고, 열어 두면 키를 끊어도 연결이 남습니다. 정상 요청이라 오류로 기록하지 않습니다.
    const listenId = readListenId(parsedBody);
    if (listenId !== undefined) {
      return refuse(200, "Velt는 변경 알림을 보내지 않습니다.", {}, METHOD_NOT_FOUND, listenId);
    }

    return await mcp.fetch(request, { authInfo: toAuthInfo(user, now), parsedBody });
  } catch (error) {
    logError("mcp", "요청 처리 실패", error);
    return refuse(503, "지금은 Velt에 연결할 수 없습니다. 잠시 후 다시 하세요.");
  }
}

/** 다른 사이트가 이 PC의 Velt를 부르지 못하게 합니다. 브라우저가 아닌 앱은 `Origin`을 보내지 않습니다. */
function isExpectedAddress(request: Request): boolean {
  const { origin } = readAuthConfig(process.env);
  const requestOrigin = request.headers.get("origin");
  return (
    request.headers.get("host") === new URL(origin).host &&
    (requestOrigin === null || requestOrigin === origin)
  );
}

function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** 알림 신청이면 요청 번호, 아니면 `undefined`입니다. */
function readListenId(body: unknown): string | number | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("method" in body) || body.method !== "subscriptions/listen" || !("id" in body)) return undefined;
  return typeof body.id === "string" || typeof body.id === "number" ? body.id : undefined;
}

function refuse(
  status: number,
  message: string,
  headers: Record<string, string> = {},
  code = -32000,
  id: string | number | null = null,
): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}
