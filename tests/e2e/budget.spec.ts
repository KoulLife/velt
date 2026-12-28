import { expect, test, type Page } from "@playwright/test";

async function signUpFreshUser(page: Page, prefix: string) {
  const email = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}@example.com`;
  const password = "budget-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  return { email, password };
}

test.describe("수입과 예산 설정 핵심 흐름", () => {
  test("예산 만들기부터 저장, 홈 표시, 새로고침 후 유지", async ({ page }) => {
    await signUpFreshUser(page, "budget-create");

    // 저장한 적이 없으면 홈에서 예산 만들기 안내
    await expect(page.getByText("아직 이번 달 예산을 만들지 않았어요")).toBeVisible();
    await page.getByRole("link", { name: "예산 만들기" }).click();
    await expect(page).toHaveURL("/budget");

    // 문서 예시 값 입력: 수입 350만, 고정지출 110만(주거 80만 + 통신 30만), 저축 80만 -> 생활비 160만
    await page.getByRole("textbox", { name: "수입" }).fill("3500000");
    await page.getByLabel("주거 금액").fill("800000");
    await page.getByLabel("통신 금액").fill("300000");
    await page.getByRole("textbox", { name: "저축" }).fill("800000");

    // 식비 60만, 자기관리 40만, 생활 20만, 여가 20만 -> 아직 배정하지 않은 돈 20만
    await page.getByLabel("식비 예산").fill("600000");
    await page.getByLabel("자기관리 예산").fill("400000");
    await page.getByLabel("생활 예산").fill("200000");
    await page.getByLabel("여가 예산").fill("200000");

    // 즉시 재계산 확인
    await expect(page.locator("section", { hasText: "생활비" }).first()).toContainText(
      "1,600,000원",
    );
    await expect(
      page.locator("section", { hasText: "아직 배정하지 않은 돈" }).first(),
    ).toContainText("200,000원");

    // 저장
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    // 새로고침 후 값 유지
    await page.reload();
    await expect(page.getByRole("textbox", { name: "수입" })).toHaveValue("3,500,000");
    await expect(page.getByLabel("식비 예산")).toHaveValue("600,000");

    // 홈 이동 후 더 쓸 수 있는 돈(항목별 예산 합계 140만), 항목별 예산, 아직 배정하지 않은 돈(20만) 표시 확인
    await page.getByRole("link", { name: "홈", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
    await expect(page.getByText("1,400,000원", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("600,000원 남음", { exact: true })).toBeVisible();
    await expect(page.getByText("200,000원", { exact: true }).first()).toBeVisible();
  });

  test("금액 입력(쉼표, 중간 고치기, 붙여넣기 '1,200,000원')이 정확히 동작한다", async ({
    page,
  }) => {
    await signUpFreshUser(page, "budget-woninput");
    await page.goto("/budget");

    const incomeInput = page.getByRole("textbox", { name: "수입" });

    // 1. 숫자 입력 시 천 단위 쉼표 표시
    await incomeInput.click();
    await incomeInput.fill("1000000");
    await expect(incomeInput).toHaveValue("1,000,000");

    // 2. 중간 고치기: '1,000,000'에서 두 번째 자리(인덱스 2, 첫 번째 '0')를 '5'로 바꾸어 '1,500,000'
    await incomeInput.evaluate((el: HTMLInputElement) => {
      el.focus();
      el.setSelectionRange(2, 3);
    });
    await page.keyboard.type("5");
    await expect(incomeInput).toHaveValue("1,500,000");

    // 3. '1,200,000원' 붙여넣기 -> 숫자만 남아 '1,200,000'
    await incomeInput.fill("1,200,000원");
    await expect(incomeInput).toHaveValue("1,200,000");
  });

  test("항목 추가와 삭제, 저장 안 하고 나갈 때 확인, 초과 배정 안내와 저장", async ({ page }) => {
    await signUpFreshUser(page, "budget-actions");
    await page.goto("/budget");

    // 수입 50만
    await page.getByRole("textbox", { name: "수입" }).fill("500000");

    // 항목 추가 및 삭제
    await page.getByRole("button", { name: /항목 추가/ }).click();
    const addedName = page.getByLabel("지출 항목 6 이름");
    await addedName.fill("반려동물");
    await page.getByLabel("반려동물 예산").fill("100000");

    // 기본 항목 '기타' 삭제
    await page.getByRole("button", { name: "기타 삭제" }).click();
    await expect(page.getByLabel("기타 예산")).toHaveCount(0);

    // 초과 배정: 식비 60만 + 반려동물 10만 = 70만 (생활비 50만보다 20만 초과)
    await page.getByLabel("식비 예산").fill("600000");
    await expect(
      page.getByText("생활비보다 200,000원 넘게 배정했어요. 이대로도 저장할 수 있어요."),
    ).toBeVisible();

    // 저장 안 하고 홈으로 나가려 할 때 confirm 취소 -> /budget에 그대로 머무름
    let confirmMessage = "";
    page.once("dialog", async (dialog) => {
      confirmMessage = dialog.message();
      await dialog.dismiss();
    });
    await page.getByRole("link", { name: "홈", exact: true }).click();
    expect(confirmMessage).toContain("저장하지 않은");
    await expect(page).toHaveURL("/budget");

    // 초과 배정 상태 그대로 저장 가능
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    // 저장 후 새로고침해도 추가한 항목과 초과 배정 상태가 유지됨
    await page.reload();
    await expect(page.getByLabel("반려동물 예산")).toHaveValue("100,000");
    await expect(page.getByLabel("기타 예산")).toHaveCount(0);
    await expect(
      page.getByText("생활비보다 200,000원 넘게 배정했어요. 이대로도 저장할 수 있어요."),
    ).toBeVisible();
  });
});
