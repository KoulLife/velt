import type { BudgetErrorCode } from "@/shared/budget";

export const BUDGET_ERROR_MESSAGES: Record<BudgetErrorCode, string> = {
  invalid_input: "입력한 내용을 확인해 주세요.",
  duplicate_name: "이미 있는 이름이에요. 예전에 쓴 이름이라면 새로 추가해 주세요.",
  not_editable: "이번 달과 다음 달만 고칠 수 있어요.",
  unauthorized: "다시 로그인해 주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export function formatWon(amount: number): string {
  return `${amount.toLocaleString("ko-KR")}원`;
}

export function formatMonthLabel(month: string): string {
  const [year, m] = month.split("-");
  if (!year || !m) return month;
  return `${year}년 ${Number(m)}월`;
}

export function formatPeriodLabel(period: { start: string; end: string }): string {
  const fmt = (iso: string) => iso.replaceAll("-", ".");
  return `${fmt(period.start)} ~ ${fmt(period.end)}`;
}
