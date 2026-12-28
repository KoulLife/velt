export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type AuthErrorCode =
  | "invalid_email"
  | "password_too_short"
  | "password_too_long"
  | "email_taken"
  | "invalid_credentials"
  | "rate_limited"
  | "unavailable";

export type AuthResult = { ok: true } | { ok: false; code: AuthErrorCode };

export type Credentials = { email: string; password: string };

export type SessionUser = { id: string; email: string };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 화면에서 바로 알려주기 위한 확인입니다. 서버에서도 다시 확인합니다. */
export function validateSignUp({ email, password }: Credentials): AuthErrorCode | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))) return "invalid_email";
  if (password.length < PASSWORD_MIN_LENGTH) return "password_too_short";
  if (password.length > PASSWORD_MAX_LENGTH) return "password_too_long";
  return null;
}
