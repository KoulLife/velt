import { describe, expect, it } from "vitest";
import { MAX_ASSET_NAME_LENGTH, type AssetInput } from "@/shared/asset";
import {
  compareDate,
  periodEnds,
  summarizeAssets,
  summarizeNetWorth,
  validateAsset,
  validateRecord,
  type Holding,
} from "@/shared/asset-calc";
import { MAX_AMOUNT } from "@/shared/budget";

const TODAY = "2026-12-30";

function validAssetInput(overrides: Partial<AssetInput> = {}): AssetInput {
  return {
    name: "국내 주식",
    type: "invest",
    record: { date: TODAY, value: 1_000_000, principal: 900_000 },
    ...overrides,
  };
}

describe("순자산 및 달라진 이유 계산 (asset-calc)", () => {
  it("문서 예시(1,200,000 → 1,650,000, 이유 4가지)를 정확히 계산한다", () => {
    const view = summarizeAssets(
      [
        {
          id: "stock",
          name: "주식",
          type: "invest",
          records: [
            { date: "2026-12-30", value: 1_250_000, principal: 1_100_000 },
            { date: "2026-11-30", value: 1_000_000, principal: 900_000 },
          ],
        },
        {
          id: "cash",
          name: "현금",
          type: "cash",
          records: [
            { date: "2026-12-30", value: 450_000, principal: null },
            { date: "2026-11-30", value: 500_000, principal: null },
          ],
        },
        {
          id: "debt",
          name: "빚",
          type: "debt",
          records: [
            { date: "2026-12-30", value: 250_000, principal: null },
            { date: "2026-11-30", value: 300_000, principal: null },
          ],
        },
        {
          id: "saving",
          name: "적금",
          type: "saving",
          records: [{ date: "2026-12-30", value: 200_000, principal: 200_000 }],
        },
      ],
      "2026-12-30",
      "month",
    );

    expect(view.assetTotal).toBe(1_900_000);
    expect(view.debtTotal).toBe(250_000);
    expect(view.netWorth).toBe(1_650_000);
    expect(view.change).toEqual({
      since: "2026-11-30",
      total: 450_000,
      contributed: 200_000,
      grown: 50_000,
      added: 200_000,
      rest: 0,
    });
  });

  it("손실, 빚 증가/감소, 원금 한쪽만 있음, 0원 정리 자산, 새로 적은 빚에서도 이유의 합 === 전체 변화다", () => {
    const before: Holding[] = [
      // 손실 발생: 원금 1,000,000 -> 1,100,000 (+100,000), 평가액 1,200,000 -> 900,000 (손익 +200,000 -> -200,000 = -400,000)
      { id: "loss", type: "invest", value: 1_200_000, principal: 1_000_000 },
      // 빚 증가: 100,000 -> 250,000 (순자산 -150,000 -> rest)
      { id: "debt-up", type: "debt", value: 100_000, principal: null },
      // 빚 감소: 400,000 -> 100,000 (순자산 +300,000 -> rest)
      { id: "debt-down", type: "debt", value: 400_000, principal: null },
      // 원금 한쪽만 있음 (전에는 null, 지금은 500,000): 400,000 -> 550,000 (+150,000 -> rest)
      { id: "one-side-principal", type: "saving", value: 400_000, principal: null },
      // 0원으로 정리한 자산 (원금 둘 다 있음): 원금 500,000 -> 0 (-500,000), 평가 550,000 -> 0 (손익 +50,000 -> 0 = -50,000)
      { id: "closed", type: "invest", value: 550_000, principal: 500_000 },
    ];
    // before 순자산 = (1,200,000 + 400,000 + 550,000) - (100,000 + 400,000) = 1,650,000

    const now: Holding[] = [
      { id: "loss", type: "invest", value: 900_000, principal: 1_100_000 },
      { id: "debt-up", type: "debt", value: 250_000, principal: null },
      { id: "debt-down", type: "debt", value: 100_000, principal: null },
      { id: "one-side-principal", type: "saving", value: 550_000, principal: 500_000 },
      { id: "closed", type: "invest", value: 0, principal: 0 },
      // 새로 적은 빚 80,000 -> added -80,000
      { id: "new-debt", type: "debt", value: 80_000, principal: null },
    ];
    // now 순자산 = (900,000 + 550,000 + 0) - (250,000 + 100,000 + 80,000) = 1,020,000
    // total = 1,020,000 - 1,650,000 = -630,000

    const summary = summarizeNetWorth("2026-11-30", before, now);
    expect(summary.netWorth).toBe(1_020_000);
    expect(summary.change).toEqual({
      since: "2026-11-30",
      total: -630_000,
      contributed: -400_000, // +100,000 - 500,000
      grown: -450_000, // -400,000 - 50,000
      added: -80_000,
      rest: 300_000, // -150,000 + 300,000 + 150,000
    });
    const c = summary.change!;
    expect(c.contributed + c.grown + c.added + c.rest).toBe(c.total);
  });

  it("월말, 연말, 윤년 2월, 일요일/월요일의 비교 시점과 12개 점, 첫 기록 전 null을 정확히 계산한다", () => {
    // 월말·연말·연초
    expect(compareDate("2026-12-31", "month")).toBe("2026-11-30");
    expect(compareDate("2027-01-01", "month")).toBe("2026-12-31");

    // 평년 2월 vs 윤년 2월
    expect(compareDate("2027-03-15", "month")).toBe("2027-02-28");
    expect(compareDate("2028-03-15", "month")).toBe("2028-02-29");

    // 일요일 vs 월요일 (주: 월~일, 비교 시점: 지난주 일요일)
    // 2026-12-27은 일요일 -> 직전 주 일요일은 2026-12-20
    expect(compareDate("2026-12-27", "week")).toBe("2026-12-20");
    // 2026-12-28은 월요일 -> 직전 주 일요일은 2026-12-27
    expect(compareDate("2026-12-28", "week")).toBe("2026-12-27");

    const monthPoints = periodEnds("2028-03-15", "month");
    expect(monthPoints).toHaveLength(12);
    expect(monthPoints[0]).toBe("2027-04-30");
    expect(monthPoints[10]).toBe("2028-02-29");
    expect(monthPoints[11]).toBe("2028-03-15");

    const weekPoints = periodEnds("2026-12-28", "week");
    expect(weekPoints).toHaveLength(12);
    expect(weekPoints[10]).toBe("2026-12-27");
    expect(weekPoints[11]).toBe("2026-12-28");

    // 첫 기록 전 기간은 null, 비교 시점 기록 없으면 change는 null
    const view = summarizeAssets(
      [
        {
          id: "c1",
          name: "현금",
          type: "cash",
          records: [{ date: "2026-12-15", value: 300_000, principal: null }],
        },
      ],
      "2026-12-30",
      "month",
    );
    expect(view.change).toBeNull();
    expect(view.points.slice(0, 11).every((p) => p.value === null)).toBe(true);
    expect(view.points[11]).toEqual({ date: "2026-12-30", value: 300_000 });
  });

  it("안전한 정수 범위를 넘으면 RangeError를 던진다", () => {
    expect(() =>
      summarizeNetWorth(
        "2026-11-30",
        [],
        [
          { id: "a1", type: "cash", value: Number.MAX_SAFE_INTEGER, principal: null },
          { id: "a2", type: "cash", value: 1, principal: null },
        ],
      ),
    ).toThrow(RangeError);
  });
});

describe("자산 및 기록 입력 확인 (validateAsset / validateRecord)", () => {
  it("현금과 빚에는 원금(0원 포함)을 거절하고, 예적금·주식·기타에는 0원과 미입력(null)을 허용한다", () => {
    expect(
      validateAsset(
        validAssetInput({ type: "cash", record: { date: TODAY, value: 100, principal: 0 } }),
        TODAY,
      ),
    ).toBe("invalid_input");
    expect(
      validateAsset(
        validAssetInput({ type: "debt", record: { date: TODAY, value: 100, principal: 100 } }),
        TODAY,
      ),
    ).toBe("invalid_input");
    expect(
      validateAsset(
        validAssetInput({ type: "cash", record: { date: TODAY, value: 100, principal: null } }),
        TODAY,
      ),
    ).toBeNull();
    expect(
      validateAsset(
        validAssetInput({ type: "saving", record: { date: TODAY, value: 0, principal: 0 } }),
        TODAY,
      ),
    ).toBeNull();
    expect(
      validateAsset(
        validAssetInput({ type: "other", record: { date: TODAY, value: 500, principal: null } }),
        TODAY,
      ),
    ).toBeNull();
  });

  it("금액 경계값(0, 음수, 소수, 최대, 최대+1)을 정확히 검사한다", () => {
    expect(validateRecord({ date: TODAY, value: 0, principal: 0 }, TODAY, "invest")).toBeNull();
    expect(validateRecord({ date: TODAY, value: -1, principal: null }, TODAY, "cash")).toBe(
      "invalid_input",
    );
    expect(validateRecord({ date: TODAY, value: 100, principal: -1 }, TODAY, "invest")).toBe(
      "invalid_input",
    );
    expect(validateRecord({ date: TODAY, value: 10.5, principal: null }, TODAY, "cash")).toBe(
      "invalid_input",
    );
    expect(
      validateRecord({ date: TODAY, value: MAX_AMOUNT, principal: MAX_AMOUNT }, TODAY, "invest"),
    ).toBeNull();
    expect(
      validateRecord({ date: TODAY, value: MAX_AMOUNT + 1, principal: null }, TODAY, "cash"),
    ).toBe("invalid_input");
    expect(
      validateRecord({ date: TODAY, value: 100, principal: MAX_AMOUNT + 1 }, TODAY, "invest"),
    ).toBe("invalid_input");
  });

  it("이름 길이 경계값(0/1/30/31자·공백)과 날짜 경계값(없는 날짜·윤년·내일·1999-12-31·2000-01-01)을 검사한다", () => {
    expect(validateAsset(validAssetInput({ name: "" }), TODAY)).toBe("invalid_input");
    expect(validateAsset(validAssetInput({ name: "   \t " }), TODAY)).toBe("invalid_input");
    expect(validateAsset(validAssetInput({ name: "가" }), TODAY)).toBeNull();
    expect(
      validateAsset(validAssetInput({ name: "가".repeat(MAX_ASSET_NAME_LENGTH) }), TODAY),
    ).toBeNull();
    expect(
      validateAsset(validAssetInput({ name: "가".repeat(MAX_ASSET_NAME_LENGTH + 1) }), TODAY),
    ).toBe("invalid_input");

    expect(validateRecord({ date: "2026-02-30", value: 100, principal: null }, TODAY)).toBe(
      "invalid_input",
    );
    expect(validateRecord({ date: "2027-02-29", value: 100, principal: null }, "2027-12-30")).toBe(
      "invalid_input",
    );
    expect(validateRecord({ date: "2028-02-29", value: 100, principal: null }, "2028-03-01")).toBe(
      null,
    );
    expect(validateRecord({ date: "1999-12-31", value: 100, principal: null }, TODAY)).toBe(
      "invalid_input",
    );
    expect(validateRecord({ date: "2000-01-01", value: 100, principal: null }, TODAY)).toBeNull();
    expect(validateRecord({ date: "2026-12-31", value: 100, principal: null }, TODAY)).toBe(
      "future_date",
    );
  });
});
