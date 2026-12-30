import { requireUser } from "@/app/_auth/session";
import { readAuthConfig } from "@/server/auth/config";
import { getDatabase } from "@/server/db/client";
import { loadMcpKeys } from "@/server/mcp/keys";
import type { McpKey } from "@/shared/mcp-key";

/**
 * 설정의 "AI 연결"에 필요한 값입니다. 연결은 최근에 만든 것부터이고, `url`은 AI 앱에 넣을 MCP 주소입니다.
 * 로그인하지 않았으면 `/login`으로 이동하고, 데이터베이스에 연결할 수 없으면 오류를 냅니다.
 */
export async function loadMcpSettings(): Promise<{ keys: McpKey[]; url: string }> {
  const { id } = await requireUser();
  const { origin } = readAuthConfig(process.env);
  return { keys: await loadMcpKeys(getDatabase(), id), url: `${origin}/api/mcp` };
}
