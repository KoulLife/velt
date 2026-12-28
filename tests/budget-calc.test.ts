import { describe, expect, it } from "vitest";
import { MAX_AMOUNT, MAX_LINES, MAX_NAME_LENGTH, type BudgetInput } from "@/shared/budget";
import { summarize, validateBudget } from "@/shared/budget-calc";

function makeValidInput(overrides: Partial<BudgetInput> = {}): BudgetInput {
  return {
    startDay: 1,
    income: 3_500_000,
    fixedCosts: [
      { name: "주거", amount: 700_000 },
      { name: "통신", amount: 100_000 },
    ],
    saving: 800_000,
    categories: [
      { name: "식비", amount: 600_000 },
      { name: "생활", amount: 200_000 },
    ],
    ...overrides,
  };
}

describe("summarize (예산 계산)", () => {
  it("문서 예시 금액을 정확히 계산한다", () => {
    const summary = summarize({
      income: 3_500_000,
      fixedCosts: [{ amount: 1_100_000 }],
      saving: 800_000,
      categories: [
        { amount: 600_000 },
        { amount: 400_000 },
        { amount: 200_000 },
        { amount: 200_000 },
        { amount: 0 },
      ],
    });

    expect(summary).toEqual({
      fixedTotal: 1_100_000,
      living: 1_600_000,
      allocated: 1_400_000,
      unallocated: 200_000,
    });
  });

  it("모든 금액이 0원일 때 전부 0을 반환한다", () => {
    expect(
      summarize({
        income: 0,
        fixedCosts: [{ amount: 0 }, { amount: 0 }],
        saving: 0,
        categories: [{ amount: 0 }],
      }),
    ).toEqual({
      fixedTotal: 0,
      living: 0,
      allocated: 0,
      unallocated: 0,
    });
  });

  it("생활비와 배정액이 같을 때, 1원 초과, 1원 부족 경계를 정확히 계산한다", () => {
    // 생활비 = 1_000_000 - 300_000 - 200_000 = 500_000
    const equal = summarize({
      income: 1_000_000,
      fixedCosts: [{ amount: 300_000 }],
      saving: 200_000,
      categories: [{ amount: 500_000 }],
    });
    expect(equal.living).toBe(500_000);
    expect(equal.unallocated).toBe(0);

    const overByOne = summarize({
      income: 1_000_000,
      fixedCosts: [{ amount: 300_000 }],
      saving: 200_000,
      categories: [{ amount: 500_001 }],
    });
    expect(overByOne.unallocated).toBe(-1);

    const underByOne = summarize({
      income: 1_000_000,
      fixedCosts: [{ amount: 300_000 }],
      saving: 200_000,
      categories: [{ amount: 499_999 }],
    });
    expect(underByOne.unallocated).toBe(1);
  });

  it("생활비가 음수일 때도 정확히 음수로 계산한다", () => {
    const summary = summarize({
      income: 1_000_000,
      fixedCosts: [{ amount: 800_000 }],
      saving: 500_000,
      categories: [{ amount: 100_000 }],
    });

    expect(summary).toEqual({
      fixedTotal: 800_000,
      living: -300_000,
      allocated: 100_000,
      unallocated: -400_000,
    });
  });

  it("모든 칸이 최대 금액(999,999,999,999원)이고 30개씩 채워져도 안전 정수로 정확히 계산한다", () => {
    const fixedCosts = Array.from({ length: MAX_LINES }, () => ({ amount: MAX_AMOUNT }));
    const categories = Array.from({ length: MAX_LINES }, () => ({ amount: MAX_AMOUNT }));

    const summary = summarize({
      income: MAX_AMOUNT,
      fixedCosts,
      saving: MAX_AMOUNT,
      categories,
    });

    const expectedFixed = MAX_AMOUNT * MAX_LINES; // 29,999,999,999,970
    const expectedLiving = MAX_AMOUNT - expectedFixed - MAX_AMOUNT; // -29,999,999,999,970
    const expectedAllocated = MAX_AMOUNT * MAX_LINES; // 29,999,999,999,970
    const expectedUnallocated = expectedLiving - expectedAllocated; // -59,999,999,999,940

    expect(Number.isSafeInteger(summary.fixedTotal)).toBe(true);
    expect(Number.isSafeInteger(summary.living)).toBe(true);
    expect(Number.isSafeInteger(summary.allocated)).toBe(true);
    expect(Number.isSafeInteger(summary.unallocated)).toBe(true);

    expect(summary).toEqual({
      fixedTotal: expectedFixed,
      living: expectedLiving,
      allocated: expectedAllocated,
      unallocated: expectedUnallocated,
    });
  });

  it("고정지출과 지출 항목이 모두 빈 목록일 때 정확히 계산한다", () => {
    expect(
      summarize({
        income: 2_000_000,
        fixedCosts: [],
        saving: 500_000,
        categories: [],
      }),
    ).toEqual({
      fixedTotal: 0,
      living: 1_500_000,
      allocated: 0,
      unallocated: 1_500_000,
    });
  });
});

describe("validateBudget (입력 확인)", () => {
  it("정상 입력은 null을 반환한다", () => {
    expect(validateBudget(makeValidInput())).toBeNull();
  });

  it("금액이 음수, 소수, 최대+1, NaN, 문자열이면 invalid_input이다", () => {
    expect(validateBudget(makeValidInput({ income: -1 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ saving: -1 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ fixedCosts: [{ name: "주거", amount: -1 }] }))).toBe(
      "invalid_input",
    );
    expect(validateBudget(makeValidInput({ categories: [{ name: "식비", amount: -1 }] }))).toBe(
      "invalid_input",
    );

    expect(validateBudget(makeValidInput({ income: 100.5 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ saving: 0.1 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ fixedCosts: [{ name: "주거", amount: 1.5 }] }))).toBe(
      "invalid_input",
    );
    expect(validateBudget(makeValidInput({ categories: [{ name: "식비", amount: 9.9 }] }))).toBe(
      "invalid_input",
    );

    expect(validateBudget(makeValidInput({ income: MAX_AMOUNT }))).toBeNull();
    expect(validateBudget(makeValidInput({ income: MAX_AMOUNT + 1 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ saving: MAX_AMOUNT + 1 }))).toBe("invalid_input");
    expect(
      validateBudget(makeValidInput({ fixedCosts: [{ name: "주거", amount: MAX_AMOUNT + 1 }] })),
    ).toBe("invalid_input");
    expect(
      validateBudget(makeValidInput({ categories: [{ name: "식비", amount: MAX_AMOUNT + 1 }] })),
    ).toBe("invalid_input");

    expect(validateBudget(makeValidInput({ income: Number.NaN }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ income: Number.POSITIVE_INFINITY }))).toBe(
      "invalid_input",
    );
    expect(
      validateBudget(makeValidInput({ income: "1000" as unknown as number })),
    ).toBe("invalid_input");
  });

  it("시작일 경계값(0, 1, 31, 32, 소수)을 정확히 검사한다", () => {
    expect(validateBudget(makeValidInput({ startDay: 0 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ startDay: 1 }))).toBeNull();
    expect(validateBudget(makeValidInput({ startDay: 31 }))).toBeNull();
    expect(validateBudget(makeValidInput({ startDay: 32 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ startDay: 15.5 }))).toBe("invalid_input");
  });

  it("고정지출과 지출 항목 개수 경계값(30개 허용, 31개 거절)을 검사한다", () => {
    const fixed30 = Array.from({ length: MAX_LINES }, (_, i) => ({
      name: `고정${i + 1}`,
      amount: 0,
    }));
    const fixed31 = [...fixed30, { name: "고정31", amount: 0 }];
    const cat30 = Array.from({ length: MAX_LINES }, (_, i) => ({
      name: `항목${i + 1}`,
      amount: 0,
    }));
    const cat31 = [...cat30, { name: "항목31", amount: 0 }];

    expect(validateBudget(makeValidInput({ fixedCosts: fixed30, categories: cat30 }))).toBeNull();
    expect(validateBudget(makeValidInput({ fixedCosts: fixed31 }))).toBe("invalid_input");
    expect(validateBudget(makeValidInput({ categories: cat31 }))).toBe("invalid_input");
  });

  it("이름 길이 경계값(0/1/20/21자)과 공백만 있는 이름을 검사한다", () => {
    expect(validateBudget(makeValidInput({ fixedCosts: [{ name: "", amount: 0 }] }))).toBe(
      "invalid_input",
    );
    expect(validateBudget(makeValidInput({ categories: [{ name: "   \t ", amount: 0 }] }))).toBe(
      "invalid_input",
    );
    expect(validateBudget(makeValidInput({ categories: [{ name: "가", amount: 0 }] }))).toBeNull();
    expect(
      validateBudget(makeValidInput({ categories: [{ name: "가".repeat(MAX_NAME_LENGTH), amount: 0 }] })),
    ).toBeNull();
    expect(
      validateBudget(
        makeValidInput({ categories: [{ name: "가".repeat(MAX_NAME_LENGTH + 1), amount: 0 }] }),
      ),
    ).toBe("invalid_input");
  });

  it("앞뒤 공백이 다른 같은 이름은 duplicate_name이고, 같은 id 두 번은 invalid_input이다", () => {
    expect(
      validateBudget(
        makeValidInput({
          fixedCosts: [
            { name: "주거", amount: 100_000 },
            { name: "  주거  ", amount: 200_000 },
          ],
        }),
      ),
    ).toBe("duplicate_name");

    expect(
      validateBudget(
        makeValidInput({
          categories: [
            { name: "식비", amount: 100_000 },
            { name: " 식비 ", amount: 200_000 },
          ],
        }),
      ),
    ).toBe("duplicate_name");

    expect(
      validateBudget(
        makeValidInput({
          categories: [
            { id: "cat-1", name: "식비", amount: 100_000 },
            { id: "cat-1", name: "생활", amount: 200_000 },
          ],
        }),
      ),
    ).toBe("invalid_input");
  });
});
