/**
 * 데이터베이스 오류 원문에는 이메일, 비밀번호 해시, 로그인 토큰이 들어갈 수 있어
 * 오류의 종류와 코드만 남깁니다.
 */
export function logAuthError(message: string, error?: unknown): void {
  const text = message.includes("Failed query") ? "데이터베이스 질의 실패" : message.split("\n")[0];
  console.error(`[auth] ${text}${describe(error)}`);
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return "";
  const cause = error.cause instanceof Error ? error.cause : error;
  const code = "code" in cause && typeof cause.code === "string" ? ` ${cause.code}` : "";
  return ` (${cause.name}${code})`;
}
