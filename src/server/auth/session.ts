import { isAPIError } from "better-auth/api";
import type { SessionUser } from "@/shared/auth";
import { getAuth } from "./auth";
import { logAuthError } from "./log";

/**
 * 쿠키의 로그인 상태를 데이터베이스에서 확인합니다. 사용 중이면 만료일도 연장됩니다.
 * 데이터베이스에 연결할 수 없으면 로그아웃된 것으로 보지 않고 오류를 냅니다.
 */
export async function findSessionUser(headers: Headers): Promise<SessionUser | null> {
  try {
    const session = await getAuth().api.getSession({ headers });
    return session && { id: session.user.id, email: session.user.email };
  } catch (error) {
    // 만료일을 연장하는 순간 다른 곳에서 로그아웃한 경우입니다.
    if (isAPIError(error) && error.statusCode === 401) return null;
    // 원래 오류에는 로그인 토큰이 들어 있어 그대로 던지면 Next.js가 로그에 남깁니다.
    logAuthError("로그인 상태 확인 실패", error);
    throw new Error("로그인 상태를 확인할 수 없습니다.");
  }
}
