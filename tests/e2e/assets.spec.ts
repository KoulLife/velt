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
  const password = "asset-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  return { email, password };
}

/**
 * 실행 날짜(1일, 31일, 월요일, 연초 등)와 무관하게
 * 월 비교 시점(지난달 말)과 주 비교 시점(지난주 일요일) 모두보다 앞선 안전한 과거 날짜를 반환합니다.
 */
function safePastCompareDate(todayIso: string): string {
  const [y, m] = todayIso.split("-").map(Number);
  // 지난달 말일에서 10일 전 -> 항상 지난달 말 이하이자 지난주 일요일 이하
  const dt = new Date(Date.UTC(y!, m! - 1, 0));
  dt.setUTCDate(dt.getUTCDate() - 10);
  return dt.toISOString().slice(0, 10);
}

test.describe("자산 기록과 순자산", () => {
  test("자산 없음 → 종류 미선택 안내·현금/빚 원금 칸 없음 → 추가 → 순자산·목록·홈 카드 반영", async ({
    page,
  }) => {
    await signUpFreshUser(page, "asset-create");

    await page.goto("/assets");
    await expect(page.getByText("아직 적은 자산이 없어요")).toBeVisible();

    await page.getByRole("button", { name: "자산 적기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // 종류를 안 고르고 저장 -> 안내 문구
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("자산 종류를 골라 주세요.")).toBeVisible();

    // 현금과 빚에는 원금 칸이 없음
    await dialog.locator('label[for="asset-type-cash"]').click();
    await expect(dialog.locator("#asset-principal")).toHaveCount(0);
    await dialog.locator('label[for="asset-type-debt"]').click();
    await expect(dialog.locator("#asset-principal")).toHaveCount(0);

    // 주식·펀드에는 원금 칸 있음 -> 추가 (1,250,000원, 원금 1,000,000원)
    await dialog.locator('label[for="asset-type-invest"]').click();
    await expect(dialog.locator("#asset-principal")).toBeVisible();
    await dialog.locator("#asset-name").fill("국내 주식");
    await dialog.locator("#asset-value").fill("1250000");
    await dialog.locator("#asset-principal").fill("1000000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 빚 250,000원 추가 -> 순자산 1,000,000원
    await page.getByRole("button", { name: "자산 추가" }).click();
    await dialog.locator('label[for="asset-type-debt"]').click();
    await dialog.locator("#asset-name").fill("신용대출");
    await dialog.locator("#asset-value").fill("250000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 순자산 및 목록 확인
    const hero = page.locator("section", { hasText: "순자산" }).first();
    await expect(hero.getByText("1,000,000원", { exact: true })).toBeVisible();
    await expect(page.getByText("국내 주식")).toBeVisible();
    await expect(page.getByText("신용대출")).toBeVisible();
    await expect(page.getByText("+250,000원 불어난 돈")).toBeVisible();

    // 홈 카드 반영 확인
    await page.goto("/");
    const homeAssetCard = page.locator("section", { hasText: "순자산" }).first();
    await expect(homeAssetCard.getByText("1,000,000원", { exact: true })).toBeVisible();
  });

  test("지난달 날짜 기록으로 추이 선과 달라진 이유 표시, 월/주 전환, 손실 빨간색 미사용", async ({
    page,
  }) => {
    await signUpFreshUser(page, "asset-trend");
    await page.goto("/assets");

    await page.getByRole("button", { name: "자산 적기" }).click();
    const dialog = page.getByRole("dialog");
    const todayIso = await dialog.locator("#asset-date").inputValue();
    const pastDate = safePastCompareDate(todayIso);

    // 과거 날짜로 주식 추가 (평가 1,000,000원, 원금 1,000,000원)
    await dialog.locator('label[for="asset-type-invest"]').click();
    await dialog.locator("#asset-name").fill("미국 ETF");
    await dialog.locator("#asset-date").fill(pastDate);
    await dialog.locator("#asset-value").fill("1000000");
    await dialog.locator("#asset-principal").fill("1000000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 오늘 날짜로 손실 기록 추가 (평가 850,000원, 원금 1,000,000원 -> -150,000원 줄어든 돈)
    await page.getByRole("button", { name: /미국 ETF/ }).click();
    await expect(dialog).toBeVisible();
    await dialog.locator("#record-date").fill(todayIso);
    await dialog.locator("#record-value").fill("850000");
    await dialog.getByRole("button", { name: "금액 저장" }).click();
    await expect(dialog).toHaveCount(0);

    // 추이 선(2개 기간 이상이므로 SVG polyline 렌더링)과 달라진 이유 확인
    await expect(page.locator("svg polyline").first()).toBeVisible();
    await expect(page.getByText("달라진 이유")).toBeVisible();
    await expect(page.getByText("지난달 말보다 -150,000원 줄었어요")).toBeVisible();
    const lossText = page.getByText("-150,000원 줄어든 돈");
    await expect(lossText).toBeVisible();

    // 손실 표시에 빨간색 미사용 확인
    const isRedRgb = (rgb: string) => {
      const m = rgb.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      if (!m) return false;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return r > 180 && g < 100 && b < 100;
    };
    const lossColor = await lossText.evaluate((el) => getComputedStyle(el).color);
    expect(isRedRgb(lossColor)).toBe(false);

    // 월/주 전환 확인
    await page.getByRole("link", { name: "주", exact: true }).click();
    await expect(page).toHaveURL(/unit=week/);
    await expect(page.getByText("지난주 말보다 -150,000원 줄었어요")).toBeVisible();

    await page.getByRole("link", { name: "월", exact: true }).click();
    await expect(page).toHaveURL(/unit=month/);
    await expect(page.getByText("지난달 말보다 -150,000원 줄었어요")).toBeVisible();
  });

  test("새 금액 적기, 같은 날짜 덮어쓰기 안내, 기록 고치기/지우기, 이름 바꾸기, 마지막 기록 삭제 안내, 자산 지우기(취소/확인)", async ({
    page,
  }) => {
    await signUpFreshUser(page, "asset-manage");
    await page.goto("/assets");

    await page.getByRole("button", { name: "자산 적기" }).click();
    const dialog = page.getByRole("dialog");
    const todayIso = await dialog.locator("#asset-date").inputValue();
    const pastDate = safePastCompareDate(todayIso);

    await dialog.locator('label[for="asset-type-cash"]').click();
    await dialog.locator("#asset-name").fill("비상금");
    await dialog.locator("#asset-date").fill(todayIso);
    await dialog.locator("#asset-value").fill("500000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 상세 열기 -> 오늘 날짜 이미 있으므로 덮어쓰기 안내 및 마지막 기록 삭제 안내 표시
    await page.getByRole("button", { name: /비상금/ }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/이미 기록이 있어요\. 저장하면 그날 기록을 덮어써요/)).toBeVisible();
    await expect(dialog.getByText(/마지막 기록은 지울 수 없어요/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "지우기", exact: true })).toBeDisabled();

    // 새 날짜(pastDate) 기록 추가 -> 기록 2건
    await dialog.locator("#record-date").fill(pastDate);
    await dialog.locator("#record-value").fill("400000");
    await dialog.getByRole("button", { name: "금액 저장" }).click();
    await expect(dialog).toHaveCount(0);

    // 다시 열어 '고치기' 후 덮어쓰기 저장
    await page.getByRole("button", { name: /비상금/ }).click();
    await expect(dialog.getByText("지난 기록 (2건)")).toBeVisible();
    await dialog.getByRole("button", { name: "고치기", exact: true }).first().click();
    await dialog.locator("#record-value").fill("600000");
    await dialog.getByRole("button", { name: "이 날짜 기록 덮어쓰기" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("600,000원", { exact: true }).first()).toBeVisible();

    // 기록 1건 지우기 + 이름 바꾸기 + 자산 지우기(취소 후 확인)
    await page.getByRole("button", { name: /비상금/ }).click();
    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "지우기", exact: true }).last().click();
    await expect(dialog.getByText("지난 기록 (1건)")).toBeVisible();

    await dialog.locator("#asset-rename").fill("생활비통장");
    await dialog.getByRole("button", { name: "변경", exact: true }).click();
    await expect(dialog.getByText("이름을 바꿨어요.")).toBeVisible();

    // 자산 지우기 취소 -> 그대로 남음
    page.once("dialog", (d) => d.dismiss());
    await dialog.getByRole("button", { name: "자산 지우기" }).click();
    await expect(dialog).toBeVisible();

    // 자산 지우기 확인 -> 삭제되어 빈 상태
    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "자산 지우기" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("아직 적은 자산이 없어요")).toBeVisible();
  });

  test("첫 저장 응답만 끊긴 뒤: 같은 내용 재저장 시 1개만, 금액 수정 재저장 시 already_saved 안내 및 저장된 내용 표시", async ({
    page,
  }) => {
    await signUpFreshUser(page, "asset-abort");
    await page.goto("/assets");

    const dialog = page.getByRole("dialog");

    // 1. 같은 내용으로 다시 저장 -> 1개만 저장되고 정상 종료
    let aborted1 = false;
    await page.route("**/api/assets", async (route) => {
      if (route.request().method() === "POST" && !aborted1) {
        aborted1 = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "자산 적기" }).click();
    await dialog.locator('label[for="asset-type-cash"]').click();
    await dialog.locator("#asset-name").fill("동일재저장통장");
    await dialog.locator("#asset-value").fill("300000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("지금은 연결할 수 없어요. 잠시 후 다시 해주세요.")).toBeVisible();

    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("동일재저장통장")).toHaveCount(1);

    // 2. 금액을 고쳐 다시 저장 -> already_saved 안내가 나오고 닫으면 원래 저장된 금액이 보임
    let aborted2 = false;
    await page.unroute("**/api/assets");
    await page.route("**/api/assets", async (route) => {
      if (route.request().method() === "POST" && !aborted2) {
        aborted2 = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "자산 추가" }).click();
    await dialog.locator('label[for="asset-type-cash"]').click();
    await dialog.locator("#asset-name").fill("금액변경재저장");
    await dialog.locator("#asset-value").fill("400000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("지금은 연결할 수 없어요. 잠시 후 다시 해주세요.")).toBeVisible();

    await dialog.locator("#asset-value").fill("999000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(
      dialog.getByText("앞서 누른 저장이 이미 됐어요. 저장된 내용을 확인해 주세요."),
    ).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "닫기" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("금액변경재저장")).toBeVisible();
    await expect(page.getByText("400,000원", { exact: true })).toBeVisible();
  });

  test("다른 계정에서 보이지 않고, 360/390/1280px 가로 넘침 없으며 목록 금액 오른쪽 끝이 카드 머리 합계와 1px 이내로 맞는다", async ({
    page,
  }) => {
    await signUpFreshUser(page, "asset-iso-a");
    await page.goto("/assets");

    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "자산 적기" }).click();
    await dialog.locator('label[for="asset-type-invest"]').click();
    await dialog.locator("#asset-name").fill("A전용비밀주식");
    await dialog.locator("#asset-value").fill("1234000");
    await dialog.locator("#asset-principal").fill("1000000");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 360, 390, 1280px 가로 넘침 및 목록 금액 오른쪽 끝 vs 카드 머리 합계 오른쪽 끝 1px 이내 정렬 검증
    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `${width}px 가로 넘침 없음`).toBe(false);

      const investCard = page.locator('section[aria-labelledby="group-invest"]');
      const headerSumRight = await investCard
        .getByText("1,234,000원", { exact: true })
        .first()
        .evaluate((el) => el.getBoundingClientRect().right);
      const rowAmountRight = await investCard
        .locator("li button")
        .first()
        .getByText("1,234,000원", { exact: true })
        .evaluate((el) => el.getBoundingClientRect().right);

      expect(
        Math.abs(headerSumRight - rowAmountRight),
        `${width}px 목록 금액과 카드 머리 합계 우측 정렬`,
      ).toBeLessThanOrEqual(1);
    }

    // 로그아웃 후 다른 계정으로 가입 -> 앞 계정의 자산이 보이지 않음
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/settings");
    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL("/login");

    await signUpFreshUser(page, "asset-iso-b");
    await page.goto("/assets");
    await expect(page.getByText("아직 적은 자산이 없어요")).toBeVisible();
    await expect(page.getByText("A전용비밀주식")).toHaveCount(0);
  });
});
