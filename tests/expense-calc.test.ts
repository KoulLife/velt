import { describe, expect, it } from "vitest";
import { MAX_AMOUNT } from "@/shared/budget";
import { MAX_MEMO_LENGTH, type ExpenseInput } from "@/shared/expense";
import { summarizeUsage, validateExpense } from "@/shared/expense-calc";

const TODAY = "2026-12-28";

function validExpense(overrides: Partial<ExpenseInput> = {}): ExpenseInput {
  return {
    amount: 12_000,
    category: { id: "cat-food" },
    date: TODAY,
    memo: "점심",
    ...overrides,
  };
}

describe("summarizeUsage (지출 사용량 계산)", () => {
  it("문서 예시(식비 12,000 + 생활 20,000)의 더 쓸 수 있는 돈과 항목별 남은 돈을 정확히 계산한다", () => {
    const summary = summarizeUsage(
      [
        { id: "c1", name: "식비", amount: 600_000 },
        { id: "c2", name: "자기관리", amount: 400_000 },
        { id: "c3", name: "생활", amount: 200_000 },
        { id: "c4", name: "여가", amount: 200_000 },
        { id: "c5", name: "기타", amount: 0 },
      ],
      [
        { id: "c1", name: "식비", amount: 12_000 },
        { id: "c3", name: "생활", amount: 20_000 },
      ],
    );

    expect(summary.budgetTotal).toBe(1_400_000);
    expect(summary.spentTotal).toBe(32_000);
    expect(summary.remaining).toBe(1_368_000);
    expect(summary.categories).toEqual([
      { id: "c1", name: "식비", budget: 600_000, spent: 12_000, remaining: 588_000 },
      { id: "c2", name: "자기관리", budget: 400_000, spent: 0, remaining: 400_000 },
      { id: "c3", name: "생활", budget: 200_000, spent: 20_000, remaining: 180_000 },
      { id: "c4", name: "여가", budget: 200_000, spent: 0, remaining: 200_000 },
      { id: "c5", name: "기타", budget: 0, spent: 0, remaining: 0 },
    ]);
  });

  it("예산과 같은 금액은 남은 돈 0원(초과 아님), 1원 초과는 -1원이다", () => {
    const exact = summarizeUsage(
      [{ id: "c1", name: "식비", amount: 100_000 }],
      [{ id: "c1", name: "식비", amount: 100_000 }],
    );
    expect(exact.remaining).toBe(0);
    expect(exact.categories[0]?.remaining).toBe(0);

    const overByOne = summarizeUsage(
      [{ id: "c1", name: "식비", amount: 100_000 }],
      [{ id: "c1", name: "식비", amount: 100_001 }],
    );
    expect(overByOne.remaining).toBe(-1);
    expect(overByOne.categories[0]?.remaining).toBe(-1);
  });

  it("예산 0원 항목에 0원은 초과가 아니고, 1원이라도 쓰면 -1원(초과)이다", () => {
    const zeroSpent = summarizeUsage([{ id: "c1", name: "기타", amount: 0 }], []);
    expect(zeroSpent.categories[0]).toEqual({
      id: "c1",
      name: "기타",
      budget: 0,
      spent: 0,
      remaining: 0,
    });

    const oneSpent = summarizeUsage(
      [{ id: "c1", name: "기타", amount: 0 }],
      [{ id: "c1", name: "기타", amount: 1 }],
    );
    expect(oneSpent.categories[0]).toEqual({
      id: "c1",
      name: "기타",
      budget: 0,
      spent: 1,
      remaining: -1,
    });
    expect(oneSpent.remaining).toBe(-1);
  });

  it("예산 없는 항목에 쓴 돈은 budget: null로 뒤에 붙고 전체 합계에 반영된다", () => {
    const summary = summarizeUsage(
      [{ id: "c1", name: "식비", amount: 300_000 }],
      [
        { id: "c1", name: "식비", amount: 100_000 },
        { id: "c-extra", name: "경조사", amount: 50_000 },
      ],
    );

    expect(summary.budgetTotal).toBe(300_000);
    expect(summary.spentTotal).toBe(150_000);
    expect(summary.remaining).toBe(150_000);
    expect(summary.categories).toEqual([
      { id: "c1", name: "식비", budget: 300_000, spent: 100_000, remaining: 200_000 },
      { id: "c-extra", name: "경조사", budget: null, spent: 50_000, remaining: -50_000 },
    ]);
  });

  it("지출이 없는 달은 spentTotal 0, remaining === budgetTotal이다", () => {
    const summary = summarizeUsage(
      [
        { id: "c1", name: "식비", amount: 500_000 },
        { id: null, name: "여가", amount: 100_000 },
      ],
      [],
    );

    expect(summary.budgetTotal).toBe(600_000);
    expect(summary.spentTotal).toBe(0);
    expect(summary.remaining).toBe(600_000);
  });

  it("합계가 안전한 정수 범위(Number.MAX_SAFE_INTEGER)를 넘으면 RangeError를 던진다", () => {
    expect(() =>
      summarizeUsage(
        [
          { id: "c1", name: "항목1", amount: Number.MAX_SAFE_INTEGER },
          { id: "c2", name: "항목2", amount: 1 },
        ],
        [],
      ),
    ).toThrow(RangeError);

    expect(() =>
      summarizeUsage(
        [],
        [
          { id: "c1", name: "항목1", amount: Number.MAX_SAFE_INTEGER },
          { id: "c2", name: "항목2", amount: 1 },
        ],
      ),
    ).toThrow(RangeError);
  });
});

describe("validateExpense (지출 입력 확인)", () => {
  it("금액 경계값(0원, 음수, 소수, 최대, 최대+1, 문자열)을 정확히 검사한다", () => {
    expect(validateExpense(validExpense({ amount: 0 }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ amount: -1 }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ amount: 100.5 }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ amount: 1 }), TODAY)).toBeNull();
    expect(validateExpense(validExpense({ amount: MAX_AMOUNT }), TODAY)).toBeNull();
    expect(validateExpense(validExpense({ amount: MAX_AMOUNT + 1 }), TODAY)).toBe("invalid_input");
    expect(
      validateExpense(validExpense({ amount: "1000" as unknown as number }), TODAY),
    ).toBe("invalid_input");
  });

  it("날짜 경계값(없는 날짜, 윤년 2월 29일, 1999-12-31, 2000-01-01, 오늘, 내일)을 정확히 검사한다", () => {
    // 없는 날짜
    expect(validateExpense(validExpense({ date: "2026-02-30" }), "2026-12-28")).toBe(
      "invalid_input",
    );
    expect(validateExpense(validExpense({ date: "2027-02-29" }), "2027-12-28")).toBe(
      "invalid_input",
    );

    // 윤년 2월 29일
    expect(validateExpense(validExpense({ date: "2028-02-29" }), "2028-03-01")).toBeNull();

    // 최소 날짜 경계
    expect(validateExpense(validExpense({ date: "1999-12-31" }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ date: "2000-01-01" }), TODAY)).toBeNull();

    // 오늘과 내일
    expect(validateExpense(validExpense({ date: "2026-12-28" }), "2026-12-28")).toBeNull();
    expect(validateExpense(validExpense({ date: "2026-12-29" }), "2026-12-28")).toBe("future_date");
  });

  it("내용 길이 경계값(100자, 101자), 공백, 제어 문자를 정확히 검사한다", () => {
    expect(validateExpense(validExpense({ memo: "" }), TODAY)).toBeNull();
    expect(validateExpense(validExpense({ memo: "   " }), TODAY)).toBeNull();
    expect(validateExpense(validExpense({ memo: "가".repeat(MAX_MEMO_LENGTH) }), TODAY)).toBeNull();
    expect(
      validateExpense(validExpense({ memo: `  ${"가".repeat(MAX_MEMO_LENGTH)}  ` }), TODAY),
    ).toBeNull();
    expect(
      validateExpense(validExpense({ memo: "가".repeat(MAX_MEMO_LENGTH + 1) }), TODAY),
    ).toBe("invalid_input");
    expect(validateExpense(validExpense({ memo: "점심\n저녁" }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ memo: "메모\u0000" }), TODAY)).toBe("invalid_input");
    expect(validateExpense(validExpense({ memo: "메모\u0007" }), TODAY)).toBe("invalid_input");
  });
});
