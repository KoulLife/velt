import { describe, expect, it } from "vitest";
import { currentMonthOf, periodOf, type SavedMonth } from "@/server/budget/period";

function nextDay(dateStr: string): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

describe("예산 기간 계산 (period)", () => {
  it("시작일 1, 25, 29, 30, 31일과 2월·윤년(2028년)·연말 기간을 정확히 계산한다", () => {
    // 시작일 1일 + 연말
    expect(periodOf([{ month: "2026-12", startDay: 1 }], "2026-12")).toEqual({
      start: "2026-12-01",
      end: "2026-12-31",
    });

    // 시작일 25일 + 연말 (문서 예시)
    expect(periodOf([{ month: "2026-12", startDay: 25 }], "2026-12")).toEqual({
      start: "2026-12-25",
      end: "2027-01-24",
    });

    // 시작일 29일: 평년 2월(2027-02)은 28일 시작, 윤년 2월(2028-02)은 29일 시작
    const s29: SavedMonth[] = [{ month: "2027-01", startDay: 29 }];
    expect(periodOf(s29, "2027-01")).toEqual({ start: "2027-01-29", end: "2027-02-27" });
    expect(periodOf(s29, "2027-02")).toEqual({ start: "2027-02-28", end: "2027-03-28" });
    expect(periodOf(s29, "2028-01")).toEqual({ start: "2028-01-29", end: "2028-02-28" });
    expect(periodOf(s29, "2028-02")).toEqual({ start: "2028-02-29", end: "2028-03-28" });

    // 시작일 30일: 평년 2월은 28일, 윤년 2월은 29일 시작
    const s30: SavedMonth[] = [{ month: "2027-01", startDay: 30 }];
    expect(periodOf(s30, "2027-02")).toEqual({ start: "2027-02-28", end: "2027-03-29" });
    expect(periodOf(s30, "2028-02")).toEqual({ start: "2028-02-29", end: "2028-03-29" });

    // 시작일 31일: 30일인 달(4월)은 30일, 평년 2월은 28일, 윤년 2월은 29일 시작
    const s31: SavedMonth[] = [{ month: "2027-01", startDay: 31 }];
    expect(periodOf(s31, "2027-01")).toEqual({ start: "2027-01-31", end: "2027-02-27" });
    expect(periodOf(s31, "2027-02")).toEqual({ start: "2027-02-28", end: "2027-03-30" });
    expect(periodOf(s31, "2027-03")).toEqual({ start: "2027-03-31", end: "2027-04-29" });
    expect(periodOf(s31, "2027-04")).toEqual({ start: "2027-04-30", end: "2027-05-30" });
    expect(periodOf(s31, "2028-01")).toEqual({ start: "2028-01-31", end: "2028-02-28" });
    expect(periodOf(s31, "2028-02")).toEqual({ start: "2028-02-29", end: "2028-03-30" });
  });

  it("한국 시간 자정 1초 전과 정각에 이번 달이 정확히 바뀐다", () => {
    // 시작일 25일: KST 2026-12-24 23:59:59 -> 2026-11, KST 2026-12-25 00:00:00 -> 2026-12
    const s25: SavedMonth[] = [{ month: "2026-11", startDay: 25 }];
    expect(currentMonthOf(s25, new Date("2026-12-24T14:59:59Z"))).toBe("2026-11");
    expect(currentMonthOf(s25, new Date("2026-12-24T15:00:00Z"))).toBe("2026-12");

    // 시작일 1일: KST 2026-12-31 23:59:59 -> 2026-12, KST 2027-01-01 00:00:00 -> 2027-01
    expect(currentMonthOf([], new Date("2026-12-31T14:59:59Z"))).toBe("2026-12");
    expect(currentMonthOf([], new Date("2026-12-31T15:00:00Z"))).toBe("2027-01");
  });

  it("시작일을 바꾼 달의 앞뒤가 비거나 겹치지 않고, 저장한 더 이전 달은 그대로 유지된다", () => {
    const before: SavedMonth[] = [
      { month: "2026-09", startDay: 10 },
      { month: "2026-10", startDay: 10 },
    ];
    const after: SavedMonth[] = [
      ...before,
      { month: "2026-11", startDay: 20 },
    ];

    // 저장한 더 이전 달(2026-09)은 바뀌지 않음
    expect(periodOf(after, "2026-09")).toEqual(periodOf(before, "2026-09"));
    expect(periodOf(after, "2026-09")).toEqual({ start: "2026-09-10", end: "2026-10-09" });

    // 바로 앞 달(2026-10)은 2026-11 새 시작일 전날(11-19)까지 맞춰짐
    const p10 = periodOf(after, "2026-10");
    const p11 = periodOf(after, "2026-11");
    const p12 = periodOf(after, "2026-12");

    expect(p10).toEqual({ start: "2026-10-10", end: "2026-11-19" });
    expect(p11).toEqual({ start: "2026-11-20", end: "2026-12-19" });
    expect(p12).toEqual({ start: "2026-12-20", end: "2027-01-19" });

    // 앞뒤 경계에 빈 날이나 겹치는 날이 없음
    expect(nextDay(periodOf(after, "2026-09").end)).toBe(p10.start);
    expect(nextDay(p10.end)).toBe(p11.start);
    expect(nextDay(p11.end)).toBe(p12.start);
  });
});
