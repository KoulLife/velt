export type AuthConfig = { secret: string; origin: string };

const SECRET_MIN_LENGTH = 32;

/** 오류에는 변수 이름만 담고 값은 담지 않습니다. */
export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig {
  const secret = env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (secret.length < SECRET_MIN_LENGTH) {
    throw new Error(
      `BETTER_AUTH_SECRET이 ${secret ? `${SECRET_MIN_LENGTH}자보다 짧습니다` : "없습니다"}. .env.example의 방법으로 만들어 .env에 적어 주세요.`,
    );
  }

  const value = env.BETTER_AUTH_URL?.trim();
  if (!value) {
    throw new Error("BETTER_AUTH_URL이 없습니다. 브라우저에서 여는 주소를 .env에 적어 주세요.");
  }
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error("BETTER_AUTH_URL은 http://127.0.0.1:3000처럼 경로 없는 주소여야 합니다.");
  }

  return { secret, origin: url.origin };
}
