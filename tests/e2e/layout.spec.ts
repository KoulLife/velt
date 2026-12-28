import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

// 기본 설정은 스크롤바를 숨기므로, 실제 브라우저처럼 보이게 합니다.
test.use({
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  viewport: { width: 1280, height: 800 },
});

test("메뉴를 옮겨도 스크롤바 때문에 로고와 메뉴가 움직이지 않는다", async ({ page }) => {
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

  await expect(page.getByRole("heading", { name: "이번 달 예산", exact: true })).toBeVisible();
  expect(await scrolls()).toBe(false);
  const home = await positions();

  await nav.getByRole("link", { name: "예산", exact: true }).click();
  await expect(page).toHaveURL("/budget");
  await expect(page.getByRole("button", { name: "이전 달" })).toBeVisible();
  expect(await scrolls()).toBe(true);
  expect(await positions()).toEqual(home);

  await nav.getByRole("link", { name: "설정", exact: true }).click();
  await expect(page).toHaveURL("/settings");
  await expect(page.getByRole("heading", { name: "설정", exact: true })).toBeVisible();
  expect(await positions()).toEqual(home);
});
