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
  const password = "csv-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  return { email, password };
}

/** 한국 시간 오늘 날짜(YYYY-MM-DD)를 지출 적기 창에서 읽어 실행 날짜와 무관하게 맞춤 */
async function readServerToday(page: Page): Promise<string> {
  await page.getByRole("button", { name: "지출 적기" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const today = await dialog.locator("#expense-date").inputValue();
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(dialog).toHaveCount(0);
  return today;
}

/** CP949 바이트로 "이용일,이용금액,가맹점명,카드번호\n<today>,12000,똠방각하,9999-8888-7777-6666\n<today>,8000,스타벅스,9999-8888-7777-6666" 생성 */
function buildCp949CardCsv(today: string): Buffer {
  const ascii = (s: string) => [...Buffer.from(s, "ascii")];
  // 이용일(C0 CC BF EB C0 CF), 이용금액(C0 CC BF EB B1 DD BE D7), 가맹점명(B0 A1 B8 CD C1 A1 B8 ED), 카드번호(C4 AB B5 E5 B9 F8 C8 A3)
  // 똠(8C 63 - CP949 확장) 방(B9 E6) 각(B0 A2) 하(C7 CF)
  // 스(BD BA) 타(C5 B8) 벅(B9 F7) 스(BD BA)
  return Buffer.from([
    0xc0, 0xcc, 0xbf, 0xeb, 0xc0, 0xcf, 0x2c,
    0xc0, 0xcc, 0xbf, 0xeb, 0xb1, 0xdd, 0xbe, 0xd7, 0x2c,
    0xb0, 0xa1, 0xb8, 0xcd, 0xc1, 0xa1, 0xb8, 0xed, 0x2c,
    0xc4, 0xab, 0xb5, 0xe5, 0xb9, 0xf8, 0xc8, 0xa3, 0x0a,
    ...ascii(`${today},12000,`),
    0x8c, 0x63, 0xb9, 0xe6, 0xb0, 0xa2, 0xc7, 0xcf,
    ...ascii(",9999-8888-7777-6666\n"),
    ...ascii(`${today},8000,`),
    0xbd, 0xba, 0xc5, 0xb8, 0xb9, 0xf7, 0xbd, 0xba,
    ...ascii(",9999-8888-7777-6666\n"),
  ]);
}

test.describe("CSV로 지출 올리기", () => {
  test("CP949('똠' 포함) 올리기→빈 항목 이동→저장→내역·홈 반영, 카드번호 미전송, 같은 파일 재업로드 시 새 지출 0건", async ({
    page,
  }) => {
    await signUpFreshUser(page, "csv-cp949");
    const today = await readServerToday(page);

    const requestBodies: string[] = [];
    page.on("request", (req) => {
      const data = req.postData();
      if (data) requestBodies.push(data);
    });

    await page.goto("/expenses");
    await page.getByRole("link", { name: "CSV 올리기" }).click();
    await expect(page).toHaveURL("/expenses/import");

    const cp949Buffer = buildCp949CardCsv(today);
    await page.locator("#csv-file-input").setInputFiles({
      name: "card-cp949.csv",
      mimeType: "text/csv",
      buffer: cp949Buffer,
    });

    // Step 2: 브라우저에서 CP949 확장 글자 '똠방각하'가 정상 복호화됨
    await expect(page.getByRole("cell", { name: "똠방각하" })).toBeVisible();
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();

    // Step 3: 확인 화면
    await expect(page.getByRole("button", { name: "새 지출 (2)" })).toBeVisible();
    await expect(page.getByText("똠방각하")).toBeVisible();
    await expect(page.getByText("스타벅스")).toBeVisible();

    // 항목이 비어 있는 상태에서 저장 클릭 -> 빈 줄 안내 + 포커스 이동
    await page.getByRole("button", { name: "2건 저장" }).click();
    await expect(page.getByText(/번째 줄의 항목이 비어 있어요\. 항목을 골라 주세요\./)).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ""))
      .toMatch(/^row-cat-/);

    // 한꺼번에 항목 채우기 후 저장
    await page.locator("#bulk-cat-select").selectOption({ label: "식비" });
    await page.getByRole("button", { name: "빈 줄에 채우기" }).click();
    await page.getByRole("button", { name: "2건 저장" }).click();

    // Step 4: 완료 화면
    await expect(page.getByRole("heading", { name: "2건을 저장했어요" })).toBeVisible();
    await expect(page.getByText("20,000원", { exact: true })).toBeVisible();

    // 카드번호 열이 어떤 네트워크 요청에도 전송되지 않음
    const allSent = requestBodies.join("\n");
    expect(allSent).not.toContain("9999-8888-7777-6666");
    expect(allSent).not.toContain("카드번호");

    // 내역 및 홈 반영 확인
    await page.getByRole("link", { name: "지출 내역 보기" }).click();
    await expect(page).toHaveURL("/expenses");
    await expect(page.getByText("총 지출 (2건)")).toBeVisible();
    await expect(page.getByText("똠방각하")).toBeVisible();
    await expect(page.getByText("스타벅스")).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("20,000원", { exact: true }).first()).toBeVisible();

    // 같은 파일 두 번째 업로드 -> 새 지출 0건, 이미 있음 2건
    await page.goto("/expenses/import");
    await page.locator("#csv-file-input").setInputFiles({
      name: "card-cp949.csv",
      mimeType: "text/csv",
      buffer: cp949Buffer,
    });
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();
    await expect(page.getByRole("button", { name: "새 지출 (0)" })).toBeVisible();
    await expect(page.getByRole("button", { name: "이미 있음 (2)" })).toBeVisible();
    await expect(page.getByText("새로 저장할 지출이 없어요.")).toBeVisible();
  });

  test("엑셀 안내, 열 직접 바꾸기, 나가기 확인, 저장한 결제가 취소된 파일의 안내", async ({
    page,
  }) => {
    await signUpFreshUser(page, "csv-misc");
    const today = await readServerToday(page);

    await page.goto("/expenses/import");

    // 1. 엑셀 파일 시그니처 -> 안내 문구
    await page.locator("#csv-file-input").setInputFiles({
      name: "statement.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    });
    await expect(page.getByText("엑셀에서 CSV로 저장한 뒤 올려 주세요.")).toBeVisible();

    // 2. 머리글 없는 파일 -> 열을 직접 지정
    await page.locator("#csv-file-input").setInputFiles({
      name: "no-header.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`${today},15000,수동열매핑\n`, "utf8"),
    });
    await expect(page.getByText(/머리글 줄을 자동으로 찾지 못했어요/)).toBeVisible();

    await page.locator("#col-date").selectOption("0");
    await page.locator("#col-amount").selectOption("1");
    await page.locator("#col-memo").selectOption("2");
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();

    await expect(page.getByRole("button", { name: "새 지출 (1)" })).toBeVisible();
    await expect(page.getByText("수동열매핑")).toBeVisible();

    // 3. 저장하지 않고 나가려 할 때 confirm 취소 -> 페이지 유지
    let leaveMsg = "";
    page.once("dialog", async (d) => {
      leaveMsg = d.message();
      await d.dismiss();
    });
    await page.getByRole("link", { name: "지출 내역으로" }).click();
    expect(leaveMsg).toContain("저장하지 않은");
    await expect(page).toHaveURL("/expenses/import");

    // 4. 저장 후, 같은 결제가 취소된 CSV를 올리면 '이미 저장한 지출이 취소됐어요' 안내
    await page.locator("#bulk-cat-select").selectOption({ label: "식비" });
    await page.getByRole("button", { name: "빈 줄에 채우기" }).click();
    await page.getByRole("button", { name: "1건 저장" }).click();
    await expect(page.getByRole("heading", { name: "1건을 저장했어요" })).toBeVisible();

    await page.getByRole("button", { name: "다른 파일 올리기" }).click();
    const cancelledCsv = [
      "이용일,이용금액,가맹점명,취소여부",
      `${today},15000,수동열매핑,정상`,
      `${today},15000,수동열매핑,취소`,
    ].join("\n");
    await page.locator("#csv-file-input").setInputFiles({
      name: "cancelled.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(cancelledCsv, "utf8"),
    });
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();
    await expect(
      page.getByText("이미 저장한 지출 1건이 취소됐어요. 지출 내역에서 지워 주세요."),
    ).toBeVisible();
  });

  test("첫 저장 응답만 끊긴 뒤 다시 시도(중복 없음·건수/합계 일치) 및 서버 거절 후 수정 저장", async ({
    page,
  }) => {
    await signUpFreshUser(page, "csv-retry");
    const today = await readServerToday(page);

    await page.goto("/expenses/import");

    // 1. 첫 저장 응답만 끊긴 뒤 다시 시도
    const csv1 = [
      "이용일,이용금액,가맹점명",
      `${today},11000,재시도1`,
      `${today},9000,재시도2`,
    ].join("\n");
    await page.locator("#csv-file-input").setInputFiles({
      name: "retry1.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv1, "utf8"),
    });
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();
    await page.locator("#bulk-cat-select").selectOption({ label: "식비" });
    await page.getByRole("button", { name: "빈 줄에 채우기" }).click();

    let abortedOnce = false;
    await page.route("**/api/expenses/import", async (route) => {
      if (!abortedOnce) {
        abortedOnce = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "2건 저장" }).click();
    await expect(page.getByText("지금은 연결할 수 없어요. 잠시 후 다시 해주세요.")).toBeVisible();

    const retryBtn = page.getByRole("button", { name: "남은 2건 다시 시도" });
    await expect(retryBtn).toBeVisible();
    await retryBtn.click();

    await expect(page.getByRole("heading", { name: "2건을 저장했어요" })).toBeVisible();
    await expect(page.getByText("20,000원", { exact: true })).toBeVisible();

    // 2. 서버가 400 invalid_input으로 거절 -> 잠기지 않고 고쳐서 저장 가능
    await page.unroute("**/api/expenses/import");
    let rejectedOnce = false;
    await page.route("**/api/expenses/import", async (route) => {
      if (!rejectedOnce) {
        rejectedOnce = true;
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, code: "invalid_input" }),
        });
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "다른 파일 올리기" }).click();
    const csv2 = [
      "이용일,이용금액,가맹점명",
      `${today},7000,거절후수정1`,
      `${today},8000,거절후수정2`,
    ].join("\n");
    await page.locator("#csv-file-input").setInputFiles({
      name: "retry2.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv2, "utf8"),
    });
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();
    await page.locator("#bulk-cat-select").selectOption({ label: "식비" });
    await page.getByRole("button", { name: "빈 줄에 채우기" }).click();

    await page.getByRole("button", { name: "2건 저장" }).click();
    await expect(page.getByText("입력한 내용을 확인해 주세요.")).toBeVisible();

    // 잠기지 않았으므로 항목을 변경하고 다시 저장 가능
    const firstRowSelect = page.locator('select[id^="row-cat-"]').first();
    await expect(firstRowSelect).toBeEnabled();
    await firstRowSelect.selectOption({ label: "여가" });
    await page.getByRole("button", { name: "2건 저장" }).click();

    await expect(page.getByRole("heading", { name: "2건을 저장했어요" })).toBeVisible();
    await expect(page.getByText("15,000원", { exact: true })).toBeVisible();

    // 최종 내역 총 4건(35,000원)으로 중복 없음
    await page.getByRole("link", { name: "지출 내역 보기" }).click();
    await expect(page.getByText("총 지출 (4건)")).toBeVisible();
    await expect(page.getByText("35,000원", { exact: true }).first()).toBeVisible();
  });

  test("5,000줄 파일을 멈추지 않고 처리하고 360/390/1280px에서 가로 넘침이 없다", async ({
    page,
  }) => {
    await signUpFreshUser(page, "csv-5000");
    const today = await readServerToday(page);

    await page.goto("/expenses/import");

    const lines = ["이용일,이용금액,가맹점명"];
    for (let i = 1; i <= 5_000; i++) {
      lines.push(`${today},${1000 + (i % 500)},대량테스트${i}`);
    }
    await page.locator("#csv-file-input").setInputFiles({
      name: "bulk-5000.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(lines.join("\n"), "utf8"),
    });

    await expect(page.getByText("데이터 5,000건")).toBeVisible();
    await page.getByRole("button", { name: "다음: 내역 확인" }).click();

    await expect(page.getByRole("button", { name: "전체 (5,000)" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("1 / 100 페이지")).toBeVisible();

    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `${width}px 가로 넘침 없음`).toBe(false);
    }
  });
});
