import type { ExpenseErrorCode } from "@/shared/expense";

export const EXPENSE_ERROR_MESSAGES: Record<ExpenseErrorCode, string> = {
  invalid_input: "입력한 내용을 확인해 주세요.",
  future_date: "오늘까지의 날짜만 고를 수 있어요.",
  not_found: "이미 지운 지출이에요.",
  unauthorized: "다시 로그인해 주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export function generateExpenseId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getYesterdayIso(todayIso: string): string {
  const [y, m, d] = todayIso.split("-").map(Number);
  if (!y || !m || !d) return todayIso;
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function formatExpenseDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const dayName = weekdays[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
  return `${m}월 ${d}일 (${dayName})`;
}
