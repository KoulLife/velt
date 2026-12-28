import type { BudgetMonth } from "@/shared/budget";

/** 저장한 달과 그 달의 시작일 */
export type SavedMonth = { month: BudgetMonth; startDay: number };

const DAY_MS = 24 * 60 * 60 * 1000;
/** 한국은 서머타임이 없어 항상 9시간 빠릅니다. */
const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000;
export const DEFAULT_START_DAY = 1;

// 날짜는 모두 UTC로만 계산해 PC의 시간대에 영향받지 않습니다.
const toDate = (time: number) => new Date(time).toISOString().slice(0, 10);

export function seoulToday(now: Date): string {
  return toDate(now.getTime() + SEOUL_OFFSET_MS);
}

/** 2000년부터 2099년까지의 `YYYY-MM`만 받습니다. */
export function isBudgetMonth(value: string): boolean {
  return /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
}

export function addMonths(month: BudgetMonth, count: number): BudgetMonth {
  const [year, number] = split(month);
  return toDate(Date.UTC(year, number - 1 + count, 1)).slice(0, 7);
}

/** 그보다 앞서 저장한 가장 가까운 달 */
export function findPreviousSaved(saved: SavedMonth[], month: BudgetMonth): SavedMonth | undefined {
  return saved
    .filter((item) => item.month < month)
    .reduce<SavedMonth | undefined>((a, b) => (a && a.month > b.month ? a : b), undefined);
}

/** 처음 저장한 달 */
export function findFirstSaved(saved: SavedMonth[]): SavedMonth | undefined {
  return saved.reduce<SavedMonth | undefined>((a, b) => (a && a.month < b.month ? a : b), undefined);
}

/** 저장한 달이면 그 시작일, 아니면 앞서 저장한 가장 가까운 달, 그것도 없으면 처음 저장한 달의 시작일 */
export function startDayOf(saved: SavedMonth[], month: BudgetMonth): number {
  const own = saved.find((item) => item.month === month);
  return (own ?? findPreviousSaved(saved, month) ?? findFirstSaved(saved))?.startDay ?? DEFAULT_START_DAY;
}

export function periodOf(saved: SavedMonth[], month: BudgetMonth): { start: string; end: string } {
  return {
    start: toDate(startTime(saved, month)),
    end: toDate(startTime(saved, addMonths(month, 1)) - DAY_MS),
  };
}

/** 오늘(한국 시간)이 속한 달 */
export function currentMonthOf(saved: SavedMonth[], now: Date): BudgetMonth {
  const today = seoulToday(now);
  const month = today.slice(0, 7);
  return today >= periodOf(saved, month).start ? month : addMonths(month, -1);
}

function startTime(saved: SavedMonth[], month: BudgetMonth): number {
  const [year, number] = split(month);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Date.UTC(year, number - 1, Math.min(startDayOf(saved, month), lastDay));
}

function split(month: BudgetMonth): [number, number] {
  return [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
}
