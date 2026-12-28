import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

async function resetTestRateLimit() {
  const database = process.env.POSTGRES_DB ?? "";
  if (!/^velt_test_[a-z0-9_]+$/.test(database)) {
    throw new Error(`안전장치: 테스트 전용 DB가 아닙니다: ${database}`);
  }
  const client = new Client({
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT),
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database,
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    await client.query('TRUNCATE TABLE "rate_limit"');
  } finally {
    await client.end();
  }
}

async function signUpFreshUser(page: Page, prefix: string) {
  await resetTestRateLimit();
  const email = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}@example.com`;
  const password = "expense-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  return { email, password };
}

async function addExpenseInDialog(
  page: Page,
  { amount, category, memo }: { amount: string; category: string; memo?: string },
) {
  await page.getByRole("button", { name: "지출 적기" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator("#expense-amount").fill(amount);
  await dialog.locator(`label[for="expense-cat-${category}"]`).click();
  if (memo !== undefined) {
    await dialog.locator("#expense-memo").fill(memo);
  }
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("지출 입력과 홈 대시보드", () => {
  test("예산 저장 → 지출 두 건(12,000원, 20,000원) → 홈 1,368,000원·항목별 사용량 및 내역 날짜별 합계", async ({
    page,
  }) => {
    await signUpFreshUser(page, "exp-flow");

    // 예산 저장: 식비 60만, 자기관리 40만, 생활 20만, 여가 20만, 기타 0원 (합계 140만)
    await page.goto("/budget");
    await page.getByRole("textbox", { name: "수입" }).fill("3500000");
    await page.getByLabel("주거 금액").fill("1100000");
    await page.getByRole("textbox", { name: "저축" }).fill("800000");
    await page.getByLabel("식비 예산").fill("600000");
    await page.getByLabel("자기관리 예산").fill("400000");
    await page.getByLabel("생활 예산").fill("200000");
    await page.getByLabel("여가 예산").fill("200000");
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    await page.goto("/");
    await addExpenseInDialog(page, { amount: "12000", category: "식비", memo: "점심 김치찌개" });
    await addExpenseInDialog(page, { amount: "20000", category: "생활", memo: "세제 구매" });

    // 홈: 더 쓸 수 있는 돈 1,368,000원 및 항목별 사용량
    await expect(page.getByText("1,368,000원", { exact: true })).toBeVisible();
    await expect(page.getByText("588,000원 남음", { exact: true })).toBeVisible();
    await expect(page.getByText("180,000원 남음", { exact: true })).toBeVisible();

    // 내역: 날짜별 합계 32,000원 및 두 건 모두 표시
    await page.getByRole("link", { name: "전체 내역" }).click();
    await expect(page).toHaveURL("/expenses");
    await expect(page.getByText("총 지출 (2건)")).toBeVisible();
    await expect(page.getByText("32,000원", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("점심 김치찌개")).toBeVisible();
    await expect(page.getByText("세제 구매")).toBeVisible();
  });

  test("예산 없는 새 계정에서 '저장하고 하나 더' 후 기본 항목 유지 및 중복 없음", async ({
    page,
  }) => {
    await signUpFreshUser(page, "exp-addmore");

    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.locator("#expense-amount").fill("5000");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.locator("#expense-memo").fill("첫번째");
    await dialog.getByRole("button", { name: "저장하고 하나 더" }).click();

    await expect(dialog.getByText("저장했어요. 다음 지출을 바로 적어 보세요.")).toBeVisible();
    // 서버에서 새 값이 내려온 뒤(홈의 쓴 돈이 5,000원으로 바뀐 뒤)에도 고른 항목이 유지됨
    await expect(page.getByText("5,000원", { exact: true }).first()).toBeVisible();
    await expect(dialog.locator("#expense-cat-식비")).toBeChecked();
    await expect(dialog.locator("#expense-amount")).toHaveValue("0");
    await expect(dialog.locator("#expense-memo")).toHaveValue("");

    // 항목을 다시 고르지 않고 두 번째 지출 저장
    await dialog.locator("#expense-amount").fill("7000");
    await dialog.locator("#expense-memo").fill("두번째");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByText("12,000원", { exact: true }).first()).toBeVisible();

    // 내역 화면에서 '식비' 필터 칩이 중복 없이 1개만 존재
    await page.goto("/expenses");
    const foodChips = page
      .getByRole("navigation", { name: "항목 거르기" })
      .getByRole("link", { name: "식비", exact: true });
    await expect(foodChips).toHaveCount(1);
    await expect(page.getByText("총 지출 (2건)")).toBeVisible();
  });

  test("초과 표시: 예산과 같을 때는 초과 아님, 1원 더 쓰면 초과", async ({ page }) => {
    await signUpFreshUser(page, "exp-over");

    await page.goto("/budget");
    await page.getByRole("textbox", { name: "수입" }).fill("100000");
    await page.getByLabel("식비 예산").fill("10000");
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    await page.goto("/");
    await addExpenseInDialog(page, { amount: "10000", category: "식비", memo: "딱 예산만큼" });

    // 예산과 같을 때는 초과 아님
    await expect(page.getByText("0원 남음", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("초과", { exact: true })).toHaveCount(0);

    // 1원 더 쓰면 초과 표시
    await addExpenseInDialog(page, { amount: "1", category: "식비", memo: "추가 1원" });
    await expect(page.getByText("초과", { exact: true })).toBeVisible();
    await expect(page.getByText("1원 초과", { exact: true })).toBeVisible();
    await expect(page.getByText(/식비 예산을 1원 넘겼어요/)).toBeVisible();
  });

  test("금액과 항목을 안 넣었을 때 안내와 포커스", async ({ page }) => {
    await signUpFreshUser(page, "exp-validate");

    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // 금액 0원 제출 -> 안내 + 금액 입력칸 포커스
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("금액을 입력해 주세요.")).toBeVisible();
    await expect(dialog.locator("#expense-amount")).toBeFocused();

    // 금액만 입력하고 항목 미선택 -> 안내 + 항목 라디오 포커스
    await dialog.locator("#expense-amount").fill("5000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("항목을 골라 주세요.")).toBeVisible();
    const focusedName = await page.evaluate(() =>
      document.activeElement?.getAttribute("name"),
    );
    expect(focusedName).toBe("expense-category");
  });

  test("수정, 삭제(확인 창 취소와 확인) 후 홈과 내역이 바로 바뀜", async ({ page }) => {
    await signUpFreshUser(page, "exp-editdel");

    await addExpenseInDialog(page, { amount: "15000", category: "식비", memo: "초기메모" });
    await expect(page.getByText("15,000원", { exact: true }).first()).toBeVisible();

    // 최근 지출에서 수정
    await page.getByRole("button", { name: /초기메모/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator("#expense-amount").fill("25000");
    await dialog.locator("#expense-memo").fill("수정메모");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByText("25,000원", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("수정메모")).toBeVisible();

    // 내역에서 삭제 취소 -> 그대로 남음, 삭제 확인 -> 홈과 내역 모두 즉시 반영
    await page.goto("/expenses");
    await page.getByRole("button", { name: /수정메모/ }).click();
    await expect(dialog).toBeVisible();

    page.once("dialog", (d) => d.dismiss());
    await dialog.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(dialog).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("총 지출 (0건)")).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("0원", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("아직 이번 달에 적은 지출이 없어요.")).toBeVisible();
  });

  test("첫 POST가 서버에 저장된 뒤 응답만 끊긴 상황: 고쳐서 재저장 시 1건, 닫으면 저장된 내용 표시", async ({
    page,
  }) => {
    await signUpFreshUser(page, "exp-abort");

    // 1. 첫 POST 응답만 끊긴 뒤 금액을 고쳐 재저장 -> 고친 금액 1건만 남음
    let interceptedFirst = false;
    await page.route("**/api/expenses", async (route) => {
      if (route.request().method() === "POST" && !interceptedFirst) {
        interceptedFirst = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#expense-amount").fill("10000");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.locator("#expense-memo").fill("응답끊김수정");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();

    await expect(dialog.getByText("지금은 연결할 수 없어요. 잠시 후 다시 해주세요.")).toBeVisible();

    // 금액을 15,000원으로 고쳐 다시 저장
    await dialog.locator("#expense-amount").fill("15000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto("/expenses");
    await expect(page.getByText("총 지출 (1건)")).toBeVisible();
    await expect(page.getByText("15,000원", { exact: true }).first()).toBeVisible();

    // 2. 다시 저장하지 않고 닫으면 서버에 저장된 내용이 화면에 나타남
    let interceptedSecond = false;
    await page.unroute("**/api/expenses");
    await page.route("**/api/expenses", async (route) => {
      if (route.request().method() === "POST" && !interceptedSecond) {
        interceptedSecond = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "지출 적기" }).first().click();
    await dialog.locator("#expense-amount").fill("22000");
    await dialog.locator('label[for="expense-cat-여가"]').click();
    await dialog.locator("#expense-memo").fill("닫기후표시");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();

    await expect(dialog.getByText("지금은 연결할 수 없어요. 잠시 후 다시 해주세요.")).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "닫기" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByText("총 지출 (2건)")).toBeVisible();
    await expect(page.getByText("닫기후표시")).toBeVisible();
    await expect(page.getByText("22,000원", { exact: true })).toBeVisible();
  });

  test("다른 탭에서 지운 지출을 고치려 하면 '이미 지운 지출이에요.'를 보여준다", async ({
    page,
    context,
  }) => {
    await signUpFreshUser(page, "exp-twotab");
    await addExpenseInDialog(page, { amount: "9000", category: "식비", memo: "다른탭삭제" });

    // 탭 1에서 수정 창 열기
    await page.getByRole("button", { name: /다른탭삭제/ }).click();
    const dialog1 = page.getByRole("dialog");
    await expect(dialog1).toBeVisible();

    // 탭 2에서 같은 지출 삭제
    const page2 = await context.newPage();
    try {
      await page2.goto("/expenses");
      await page2.getByRole("button", { name: /다른탭삭제/ }).click();
      page2.once("dialog", (d) => d.accept());
      await page2.getByRole("dialog").getByRole("button", { name: "삭제", exact: true }).click();
      await expect(page2.getByRole("dialog")).toHaveCount(0);
    } finally {
      await page2.close();
    }

    // 탭 1에서 수정 저장 시도 -> '이미 지운 지출이에요.'
    await dialog1.locator("#expense-amount").fill("11000");
    await dialog1.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog1.getByText("이미 지운 지출이에요.")).toBeVisible();
  });

  test("저장 버튼을 빠르게 두 번 눌러도 한 건만 저장된다", async ({ page }) => {
    await signUpFreshUser(page, "exp-dblclick");

    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#expense-amount").fill("8000");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.locator("#expense-memo").fill("더블클릭방지");

    const saveBtn = dialog.getByRole("button", { name: "저장", exact: true });
    await saveBtn.dblclick();
    await expect(dialog).toHaveCount(0);

    await page.goto("/expenses");
    await expect(page.getByText("총 지출 (1건)")).toBeVisible();
    await expect(page.getByText("더블클릭방지")).toBeVisible();
  });

  test("항목으로 거른 채 그 항목이 없는 달로 옮겨도 이름이 그 항목으로 표시된다", async ({
    page,
  }) => {
    await signUpFreshUser(page, "exp-filtermonth");

    // 이번 달 예산에 커스텀 항목 '반려동물' 추가 후 저장
    await page.goto("/budget");
    await page.getByRole("button", { name: /항목 추가/ }).click();
    await page.getByLabel("지출 항목 6 이름").fill("반려동물");
    await page.getByLabel("반려동물 예산").fill("100000");
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    await page.goto("/expenses");
    await page
      .getByRole("navigation", { name: "항목 거르기" })
      .getByRole("link", { name: "반려동물", exact: true })
      .click();
    await expect(page).toHaveURL(/category=/);
    await expect(page.getByText("반려동물 합계 (0건)")).toBeVisible();

    // 이전 달로 이동 (이전 달에는 반려동물 예산/지출이 없음) -> 이름이 여전히 '반려동물'로 표시
    await page.getByRole("button", { name: "이전 달" }).click();
    await expect(page.getByText("반려동물 합계 (0건)")).toBeVisible();
    await expect(page.getByText("반려동물에 기록한 지출이 없어요")).toBeVisible();
    await expect(page.getByText("선택한 항목")).toHaveCount(0);
  });

  test("다른 계정으로 로그인하면 앞 계정의 지출이 보이지 않는다", async ({ page }) => {
    await signUpFreshUser(page, "exp-usera");
    await addExpenseInDialog(page, { amount: "44000", category: "식비", memo: "A전용비밀지출" });
    await expect(page.getByText("A전용비밀지출")).toBeVisible();

    // 로그아웃 후 다른 계정 가입
    await page.goto("/settings");
    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL("/login");

    await signUpFreshUser(page, "exp-userb");
    await expect(page.getByText("A전용비밀지출")).toHaveCount(0);
    await expect(page.getByText("아직 이번 달에 적은 지출이 없어요.")).toBeVisible();

    await page.goto("/expenses");
    await expect(page.getByText("총 지출 (0건)")).toBeVisible();
    await expect(page.getByText("A전용비밀지출")).toHaveCount(0);
  });

  test("390px에서 지출 적기와 저장이 되고 가로로 넘치지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpFreshUser(page, "exp-mobile");

    const hasHorizontalOverflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

    expect(await hasHorizontalOverflow()).toBe(false);

    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.width).toBeLessThanOrEqual(390);

    await dialog.locator("#expense-amount").fill("13500");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.locator("#expense-memo").fill("모바일지출");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByText("13,500원", { exact: true }).first()).toBeVisible();
    expect(await hasHorizontalOverflow()).toBe(false);

    await page.goto("/expenses");
    await expect(page.getByText("모바일지출")).toBeVisible();
    expect(await hasHorizontalOverflow()).toBe(false);
  });
});
