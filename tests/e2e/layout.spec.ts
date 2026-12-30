import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

// 기본 설정은 스크롤바를 숨기므로, 실제 브라우저처럼 보이게 합니다.
test.use({
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  viewport: { width: 1280, height: 800 },
});

test("메뉴를 옮기거나 지출 적기 창을 열고 닫아도 로고와 메뉴 위치가 움직이지 않는다", async ({
  page,
}) => {
  const password = randomBytes(8).toString("hex");
  await page.goto("/signup");
  await page.locator("#signup-email").fill(`layout.${randomBytes(4).toString("hex")}@example.com`);
  await page.locator("#signup-password").fill(password);
  await page.locator("#signup-password-confirm").fill(password);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/");

  const nav = page.getByRole("navigation", { name: "주요 메뉴" });
  const positions = () =>
    page
      .locator("header a")
      .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().left));
  const scrolls = () =>
    page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);

  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  const scrollStates: boolean[] = [];

  const home = await positions();
  // 로고 1개 + 주요 메뉴 5개(홈, 지출, 예산, 자산, 설정)
  expect(home).toHaveLength(6);
  scrollStates.push(await scrolls());

  // 홈에서 지출 적기 창을 열고 닫아도 위치 그대로
  await page.getByRole("button", { name: "지출 적기" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await positions()).toEqual(home);
  await page.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await positions()).toEqual(home);

  // 지출 메뉴
  await nav.getByRole("link", { name: "지출", exact: true }).click();
  await expect(page).toHaveURL("/expenses");
  await expect(page.getByRole("button", { name: "이전 달" })).toBeVisible();
  scrollStates.push(await scrolls());
  expect(await positions()).toEqual(home);

  // 지출 화면에서도 창 열고 닫기 확인
  await page.getByRole("button", { name: "지출 적기" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await positions()).toEqual(home);
  await page.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await positions()).toEqual(home);

  // 예산 메뉴 (긴 화면)
  await nav.getByRole("link", { name: "예산", exact: true }).click();
  await expect(page).toHaveURL("/budget");
  await expect(page.getByRole("button", { name: "이전 달" })).toBeVisible();
  scrollStates.push(await scrolls());
  expect(await positions()).toEqual(home);

  // 자산 메뉴
  await nav.getByRole("link", { name: "자산", exact: true }).click();
  await expect(page).toHaveURL("/assets");
  await expect(page.getByRole("heading", { name: "자산", exact: true })).toBeVisible();
  scrollStates.push(await scrolls());
  expect(await positions()).toEqual(home);

  // 설정 메뉴 (짧은 화면)
  await nav.getByRole("link", { name: "설정", exact: true }).click();
  await expect(page).toHaveURL("/settings");
  await expect(page.getByRole("heading", { name: "설정", exact: true })).toBeVisible();
  scrollStates.push(await scrolls());
  expect(await positions()).toEqual(home);

  // 긴 화면과 짧은 화면이 각각 최소 하나 이상 포함되어 스크롤바 유무 전환이 검증됨
  expect(scrollStates).toContain(true);
  expect(scrollStates).toContain(false);
});
