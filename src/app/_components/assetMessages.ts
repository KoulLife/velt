import type { AssetErrorCode, AssetType } from "@/shared/asset";

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  cash: "현금·입출금",
  saving: "예금·적금",
  invest: "주식·펀드",
  other: "기타 자산",
  debt: "빚",
};

export const ASSET_ERROR_MESSAGES: Record<AssetErrorCode, string> = {
  invalid_input: "입력한 내용을 확인해 주세요.",
  future_date: "오늘까지의 날짜만 고를 수 있어요.",
  name_taken: "같은 이름의 자산이 있어요.",
  too_many: "자산은 100개까지 적을 수 있어요.",
  already_saved: "앞서 누른 저장이 이미 됐어요. 저장된 내용을 확인해 주세요.",
  last_record: "마지막 기록은 지울 수 없어요. 필요 없으면 자산을 지워 주세요.",
  not_found: "이미 지운 자산이나 기록이에요.",
  unauthorized: "다시 로그인해 주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export function formatSignedWon(amount: number): string {
  if (amount > 0) return `+${amount.toLocaleString("ko-KR")}원`;
  if (amount < 0) return `-${Math.abs(amount).toLocaleString("ko-KR")}원`;
  return "0원";
}

export function formatShortPointDate(iso: string, unit: "month" | "week"): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  if (unit === "month") return `${m}월`;
  return `${m}.${d}`;
}

export function formatFullDotDate(iso: string): string {
  return iso.replaceAll("-", ".");
}
