import type { AuthErrorCode } from "@/shared/auth";

export const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  invalid_email: "이메일 형식을 확인해 주세요.",
  password_too_short: "비밀번호는 8자 이상으로 입력해 주세요.",
  password_too_long: "비밀번호는 128자 이하로 입력해 주세요.",
  email_taken: "이미 가입된 이메일이에요.",
  invalid_credentials: "이메일 또는 비밀번호가 맞지 않아요.",
  rate_limited: "시도가 너무 많아요. 잠시 후 다시 해주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export const PASSWORD_MISMATCH_MESSAGE = "비밀번호가 서로 달라요.";
