/**
 * 데이터베이스 오류 원문에는 이메일, 토큰, 금액, 이름 같은 질의 값이 들어갈 수 있어
 * 오류의 종류와 코드만 남깁니다.
 */
export function logError(scope: string, message: string, error?: unknown): void {
  const text = message.includes("Failed query") ? "데이터베이스 질의 실패" : message.split("\n")[0];
  console.error(`[${scope}] ${text}${describe(error)}`);
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return "";
  const cause = error.cause instanceof Error ? error.cause : error;
  const code = "code" in cause && typeof cause.code === "string" ? ` ${cause.code}` : "";
  return ` (${cause.name}${code})`;
}
