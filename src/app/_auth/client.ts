import {
  normalizeEmail,
  validateSignUp,
  type AuthErrorCode,
  type AuthResult,
  type Credentials,
} from "@/shared/auth";

const ERROR_CODES: Record<AuthErrorCode, true> = {
  invalid_email: true,
  password_too_short: true,
  password_too_long: true,
  email_taken: true,
  invalid_credentials: true,
  rate_limited: true,
  unavailable: true,
};

const unavailable: AuthResult = { ok: false, code: "unavailable" };

async function post(path: string, body: object): Promise<AuthResult> {
  try {
    const response = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result: unknown = await response.json();
    if (typeof result !== "object" || result === null) return unavailable;
    if (response.ok && "ok" in result && result.ok === true) return { ok: true };
    if ("code" in result && typeof result.code === "string" && Object.hasOwn(ERROR_CODES, result.code)) {
      return { ok: false, code: result.code as AuthErrorCode };
    }
    return unavailable;
  } catch {
    return unavailable;
  }
}

/** 가입하고 바로 로그인합니다. 성공하면 화면에서 `/`로 이동합니다. */
export async function signUp(credentials: Credentials): Promise<AuthResult> {
  const code = validateSignUp(credentials);
  if (code) return { ok: false, code };
  return post("sign-up/email", {
    email: normalizeEmail(credentials.email),
    password: credentials.password,
  });
}

/** 로그인합니다. 성공하면 화면에서 `/`로 이동합니다. */
export async function signIn(credentials: Credentials): Promise<AuthResult> {
  return post("sign-in/email", {
    email: normalizeEmail(credentials.email),
    password: credentials.password,
  });
}

/** 로그아웃합니다. 성공하면 화면에서 `/login`으로 이동합니다. */
export async function signOut(): Promise<AuthResult> {
  return post("sign-out", {});
}
