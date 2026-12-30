import { readAuthConfig } from "@/server/auth/config";

/** `BETTER_AUTH_URL`에서 연 화면이 보낸 요청인지 확인합니다. */
export function isTrustedOrigin(request: Request, scope: string): boolean {
  const { origin } = readAuthConfig(process.env);
  if (request.headers.get("origin") === origin) return true;
  console.error(`[${scope}] 다른 주소에서 온 요청을 거절했습니다. BETTER_AUTH_URL은 ${origin}입니다.`);
  return false;
}

/** 너무 크면 끝까지 읽지 않고 `null`입니다. */
export async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** 너무 크거나 JSON이 아니면 `undefined`입니다. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const body = await readBody(request, maxBytes);
  if (body === null) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
