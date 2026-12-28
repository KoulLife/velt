import { expect, test } from "@playwright/test";

test.describe("회원가입과 로그인 핵심 흐름", () => {
  test("가입 → 홈 → 설정 → 로그아웃 → 로그인", async ({ page }) => {
    const email = `e2e-flow-${Date.now()}@example.com`;
    const password = "e2e-password-1234";

    await page.goto("/signup");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByLabel("비밀번호 확인").fill(password);
    await page.getByRole("button", { name: "가입하기" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: "이번 달 예산", exact: true })).toBeVisible();

    await page.getByRole("link", { name: "설정", exact: true }).click();
    await expect(page).toHaveURL("/settings");
    await expect(page.getByText(email)).toBeVisible();

    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL("/login");

    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByRole("button", { name: "로그인" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: "이번 달 예산", exact: true })).toBeVisible();

    await page.getByRole("link", { name: "설정", exact: true }).click();
    await expect(page).toHaveURL("/settings");
    await expect(page.getByText(email)).toBeVisible();
  });

  test("보호 화면 이동: 비로그인은 /login으로, 로그인 상태는 /로 이동한다", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL("/login");

    await page.goto("/settings");
    await expect(page).toHaveURL("/login");

    const email = `e2e-guard-${Date.now()}@example.com`;
    const password = "e2e-password-1234";

    await page.goto("/signup");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByLabel("비밀번호 확인").fill(password);
    await page.getByRole("button", { name: "가입하기" }).click();
    await expect(page).toHaveURL("/");

    await page.goto("/login");
    await expect(page).toHaveURL("/");

    await page.goto("/signup");
    await expect(page).toHaveURL("/");
  });

  test("중복 가입과 틀린 비밀번호 시 정해진 안내 문구를 보여준다", async ({ page }) => {
    const email = `e2e-dup-${Date.now()}@example.com`;
    const password = "e2e-password-1234";

    await page.goto("/signup");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByLabel("비밀번호 확인").fill(password);
    await page.getByRole("button", { name: "가입하기" }).click();
    await expect(page).toHaveURL("/");

    await page.goto("/settings");
    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL("/login");

    // 중복 가입 문구 확인
    await page.goto("/signup");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill(password);
    await page.getByLabel("비밀번호 확인").fill(password);
    await page.getByRole("button", { name: "가입하기" }).click();
    await expect(page.getByText("이미 가입된 이메일이에요.")).toBeVisible();

    // 틀린 비밀번호 문구 확인
    await page.goto("/login");
    await page.getByLabel("이메일").fill(email);
    await page.getByLabel("비밀번호", { exact: true }).fill("wrong-password-9999");
    await page.getByRole("button", { name: "로그인" }).click();
    await expect(page.getByText("이메일 또는 비밀번호가 맞지 않아요.")).toBeVisible();
  });

  test("키보드만으로 가입할 수 있다", async ({ page }) => {
    const email = `e2e-kbd-${Date.now()}@example.com`;
    const password = "kbd-password-1234";

    await page.goto("/signup");

    async function tabUntilFocused(targetId: string) {
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press("Tab");
        const activeId = await page.evaluate(() => document.activeElement?.id ?? "");
        if (activeId === targetId) return;
      }
      throw new Error(`Tab 키로 #${targetId}에 도달하지 못했습니다.`);
    }

    await tabUntilFocused("signup-email");
    await page.keyboard.type(email);

    await tabUntilFocused("signup-password");
    await page.keyboard.type(password);

    await tabUntilFocused("signup-password-confirm");
    await page.keyboard.type(password);

    await page.keyboard.press("Enter");

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: "이번 달 예산", exact: true })).toBeVisible();

    await page.getByRole("link", { name: "설정", exact: true }).click();
    await expect(page).toHaveURL("/settings");
    await expect(page.getByText(email)).toBeVisible();
  });
});
