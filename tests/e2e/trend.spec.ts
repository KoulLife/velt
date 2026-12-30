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
  const password = "trend-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  return { email, password };
}

async function addCurrentExpense(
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

/** 지난달 내역에서 지난달 첫날(1일)로 지출을 기록해 실행 날짜(1일/31일/2월)와 무관하게 비교에 포함되도록 함 */
async function addPreviousMonthFirstDayExpense(
  page: Page,
  { amount, category, memo }: { amount: string; category: string; memo: string },
) {
  await page.goto("/expenses");
  await page.getByRole("button", { name: "이전 달" }).click();
  await expect(page).toHaveURL(/month=/);

  await page.getByRole("button", { name: "지출 적기" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const dateInput = dialog.locator("#expense-date");
  const prevStart = await dateInput.getAttribute("min");
  expect(prevStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await dialog.locator("#expense-amount").fill(amount);
  await dialog.locator(`label[for="expense-cat-${category}"]`).click();
  await dateInput.fill(prevStart!);
  await dialog.locator("#expense-memo").fill(memo);
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("지난달 비교 지출 그래프", () => {
  test("지난달 기록 없음 안내 → 지난달 내역 입력 규칙(빈 날짜·범위 검증·하나 더 날짜 유지) → 홈 비교 문구", async ({
    page,
  }) => {
    await signUpFreshUser(page, "trend-empty");

    // 1. 홈에서 지출 적기 시 날짜 기본값이 오늘인지 확인
    await page.getByRole("button", { name: "지출 적기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const todayValue = await dialog.locator("#expense-date").inputValue();
    expect(todayValue).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await dialog.locator("#expense-amount").fill("30000");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.locator("#expense-memo").fill("이번달지출");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 이번 달 내역에서도 기본 날짜가 오늘
    await page.goto("/expenses");
    await page.getByRole("button", { name: "지출 적기" }).first().click();
    await expect(dialog.locator("#expense-date")).toHaveValue(todayValue);
    await dialog.getByRole("button", { name: "닫기" }).click();
    await expect(dialog).toHaveCount(0);

    // 2. 홈에서 지난달 기록 없음 안내와 지난달 내역 링크 확인 후 이동
    await page.goto("/");
    const trendSection = page.locator("section", { hasText: "쓴 돈의 흐름" });
    await expect(trendSection.getByText("지난달 지출을 적으면 비교해 드려요.")).toBeVisible();
    await trendSection.getByRole("link", { name: "지난달 내역 보기" }).click();
    await expect(page).toHaveURL(/\/expenses\?month=/);

    // 3. 지난달 내역에서 지출 적기: 날짜 비어 있고 오늘/어제 버튼 없음
    await page.getByRole("button", { name: "지출 적기" }).first().click();
    await expect(dialog).toBeVisible();
    const dateInput = dialog.locator("#expense-date");
    await expect(dateInput).toHaveValue("");
    await expect(dialog.getByRole("button", { name: "오늘", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "어제", exact: true })).toHaveCount(0);

    const prevStart = await dateInput.getAttribute("min");
    expect(prevStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // 날짜 없이 저장 -> 안내 및 포커스
    await dialog.locator("#expense-amount").fill("20000");
    await dialog.locator('label[for="expense-cat-식비"]').click();
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("이 기간 안의 날짜를 골라 주세요.")).toBeVisible();
    await expect(dateInput).toBeFocused();

    // 기간 밖 날짜(오늘) -> 거절 및 포커스
    await dateInput.fill(todayValue);
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("이 기간 안의 날짜를 골라 주세요.")).toBeVisible();
    await expect(dateInput).toBeFocused();

    // 지난달 첫날로 '저장하고 하나 더' -> 날짜 유지됨
    await dateInput.fill(prevStart!);
    await dialog.locator("#expense-memo").fill("지난달1");
    await dialog.getByRole("button", { name: "저장하고 하나 더" }).click();
    await expect(dialog.getByText("저장했어요. 다음 지출을 바로 적어 보세요.")).toBeVisible();
    await expect(dateInput).toHaveValue(prevStart!);
    await expect(dialog.locator("#expense-amount")).toHaveValue("0");

    // 두 번째 지출(10,000원) 저장 -> 지난달 합계 30,000원
    await dialog.locator("#expense-amount").fill("10000");
    await dialog.locator("#expense-memo").fill("지난달2");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("총 지출 (2건)")).toBeVisible();
    await expect(page.getByText("30,000원", { exact: true }).first()).toBeVisible();

    // 4. 홈으로 돌아오면 이번 달 합계는 30,000원 그대로이고 비교 문구가 나타남
    await page.goto("/");
    await expect(page.getByText("지난달 이맘때와 똑같이 썼어요")).toBeVisible();
    await expect(
      page.getByText("이번 달 30,000원 · 지난달 같은 시점 30,000원"),
    ).toBeVisible();
  });

  test("덜 씀·똑같이 씀·더 씀 문구, 홈·그래프·표 금액 일치, 추가·수정·삭제 즉시 반영, 빨간색 미사용", async ({
    page,
  }) => {
    await signUpFreshUser(page, "trend-compare");

    // 지난달 첫날 50,000원
    await addPreviousMonthFirstDayExpense(page, {
      amount: "50000",
      category: "식비",
      memo: "지난달식비",
    });

    // 이번 달 오늘 30,000원 -> 20,000원 덜 씀
    await page.goto("/");
    await addCurrentExpense(page, { amount: "30000", category: "식비", memo: "이번달식비" });

    const trendSection = page.locator("section", { hasText: "쓴 돈의 흐름" });
    await expect(trendSection.getByText("지난달 이맘때보다 20,000원 덜 썼어요")).toBeVisible();
    await expect(
      trendSection.getByText("이번 달 30,000원 · 지난달 같은 시점 50,000원"),
    ).toBeVisible();

    // 홈 '쓴 돈', 그래프 aria-valuetext, 표 오늘 행 금액 일치 확인
    const heroSection = page.locator("section", { hasText: "이번 달 쓴 돈" });
    await expect(heroSection.getByText("30,000원", { exact: true })).toBeVisible();

    const slider = trendSection.getByRole("slider", { name: "쓴 돈의 흐름 날짜 선택" });
    const todayIndex = Number(await slider.getAttribute("aria-valuenow"));
    expect(todayIndex).toBeGreaterThanOrEqual(1);
    const valueText = await slider.getAttribute("aria-valuetext");
    expect(valueText).toContain("30,000원");
    expect(valueText).toContain("50,000원");

    await trendSection.getByText("표로 보기").click();
    const todayRow = trendSection.locator("tbody tr").nth(todayIndex - 1);
    await expect(todayRow.locator("td").nth(1)).toHaveText("30,000원");
    await expect(todayRow.locator("td").nth(3)).toHaveText("50,000원");

    // 수정(30,000 -> 50,000) -> 똑같이 씀 즉시 반영
    await page.getByRole("button", { name: /이번달식비/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#expense-amount").fill("50000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(trendSection.getByText("지난달 이맘때와 똑같이 썼어요")).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", /50,000원.*50,000원/);

    // 추가(20,000원 -> 합계 70,000원) -> 20,000원 더 씀 즉시 반영
    await addCurrentExpense(page, { amount: "20000", category: "여가", memo: "이번달여가" });
    const moreHeadline = trendSection.getByText("지난달 이맘때보다 20,000원 더 썼어요");
    await expect(moreHeadline).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", /70,000원/);

    // 더 많이 써도 비교 문구와 이번 달 선에 빨간색을 쓰지 않음
    const headlineRgb = await moreHeadline.evaluate((el) => getComputedStyle(el).color);
    const isRedRgb = (rgb: string) => {
      const m = rgb.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      if (!m) return false;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return r > 180 && g < 100 && b < 100;
    };
    expect(isRedRgb(headlineRgb)).toBe(false);

    // 이번 달 선(실선 polyline) 또는 오늘 점(circle)은 브랜드 파랑이며 빨강이 아님
    const currentLineOrDotStroke = await trendSection
      .locator("svg circle")
      .last()
      .evaluate((el) => getComputedStyle(el).fill);
    expect(isRedRgb(currentLineOrDotStroke)).toBe(false);

    // 삭제(20,000원) -> 다시 50,000원 '똑같이 씀' 즉시 반영
    await page.getByRole("button", { name: /이번달여가/ }).click();
    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect(trendSection.getByText("지난달 이맘때와 똑같이 썼어요")).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", /50,000원.*50,000원/);
  });

  test("키보드(Tab 1번 진입, 방향키·Home·End)와 마우스 벗어날 때 오늘로 복귀", async ({
    page,
  }) => {
    await signUpFreshUser(page, "trend-kbd");

    await addPreviousMonthFirstDayExpense(page, {
      amount: "40000",
      category: "식비",
      memo: "지난달",
    });
    await page.goto("/");
    await addCurrentExpense(page, { amount: "25000", category: "식비", memo: "오늘" });

    const trendSection = page.locator("section", { hasText: "쓴 돈의 흐름" });
    const slider = trendSection.getByRole("slider", { name: "쓴 돈의 흐름 날짜 선택" });
    await expect(slider).toBeVisible();

    const initialVal = Number(await slider.getAttribute("aria-valuenow"));
    const maxVal = Number(await slider.getAttribute("aria-valuemax"));
    expect(maxVal).toBeGreaterThanOrEqual(28);

    // 카드 직전 포커스 가능 요소에서 Tab 한 번으로 그래프 슬라이더에 진입
    await page.getByRole("link", { name: "예산 만들기" }).focus();
    await page.keyboard.press("Tab");
    await expect(slider).toBeFocused();

    // Home -> 1일째
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute("aria-valuenow", "1");

    // ArrowRight -> 2일째
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuenow", "2");

    // ArrowLeft -> 1일째
    await page.keyboard.press("ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuenow", "1");

    // End -> 마지막 선택 가능 날
    await page.keyboard.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", String(maxVal));

    // 마우스로 다른 날을 가리킨 뒤 SVG 밖으로 벗어나면 오늘(initialVal)로 돌아옴
    const box = await slider.boundingBox();
    expect(box).not.toBeNull();
    const targetX = initialVal > 1 ? box!.x + 60 : box!.x + box!.width - 20;
    await page.mouse.move(targetX, box!.y + box!.height / 2);
    await expect(slider).not.toHaveAttribute("aria-valuenow", String(initialVal));

    await page.mouse.move(Math.max(1, box!.x - 20), Math.max(1, box!.y - 20));
    await expect(slider).toHaveAttribute("aria-valuenow", String(initialVal));
  });

  test("360, 390, 899, 900, 1280px에서 가로 넘침 없고 한 줄 폭에서 모든 카드의 left와 width가 같다", async ({
    page,
  }) => {
    await signUpFreshUser(page, "trend-responsive");

    // 모든 홈 카드(히어로, 흐름, 사용량, 미배정, 최근 지출)가 보이도록 예산 + 지난달/이번 달 지출 저장
    await page.goto("/budget");
    await page.getByRole("textbox", { name: "수입" }).fill("3000000");
    await page.getByLabel("식비 예산").fill("500000");
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await expect(page.getByText("저장했어요.").first()).toBeVisible();

    await addPreviousMonthFirstDayExpense(page, {
      amount: "45000",
      category: "식비",
      memo: "지난달반응형",
    });

    await page.goto("/");
    await addCurrentExpense(page, { amount: "20000", category: "식비", memo: "이번달반응형" });
    await expect(page.getByText("지난달 이맘때보다 25,000원 덜 썼어요")).toBeVisible();

    for (const width of [360, 390, 899, 900, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      // ResizeObserver가 새 폭에 맞춰 SVG를 갱신할 시간 확보
      await page.waitForTimeout(100);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `${width}px에서 가로 넘침이 없어야 함`).toBe(false);

      if (width < 900) {
        const rects = await page.locator("main section").evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { left: Math.round(r.left * 10) / 10, width: Math.round(r.width * 10) / 10 };
          }),
        );
        expect(rects.length).toBeGreaterThanOrEqual(4);
        const first = rects[0]!;
        for (const rect of rects) {
          expect(Math.abs(rect.left - first.left), `${width}px 카드 left 일치`).toBeLessThanOrEqual(
            0.5,
          );
          expect(
            Math.abs(rect.width - first.width),
            `${width}px 카드 width 일치`,
          ).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });
});
