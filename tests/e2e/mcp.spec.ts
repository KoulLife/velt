import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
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
  const password = "mcp-e2e-password-1234";

  await page.goto("/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByRole("button", { name: "가입하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "이번 달 현황", exact: true })).toBeVisible();
  return { email, password };
}

async function postMcp(
  request: APIRequestContext,
  secret: string,
  body: Record<string, unknown>,
  protocolVersion?: string,
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${secret}`,
  };
  if (protocolVersion) headers["mcp-protocol-version"] = protocolVersion;
  return request.post("/api/mcp", { headers, data: body });
}

async function parseMcpBody(res: Awaited<ReturnType<APIRequestContext["post"]>>) {
  const ct = res.headers()["content-type"] ?? "";
  const text = await res.text();
  if (ct.includes("text/event-stream")) {
    const line = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .pop();
    expect(line).toBeTruthy();
    return JSON.parse(line!);
  }
  return JSON.parse(text);
}

test.describe("설정 AI 연결 (MCP)", () => {
  test("보기 키 만들기(기본 보기만·쓰기 안내) → 실제 HTTP 호출 성공·GET/DELETE 405 → 창 닫은 뒤 키 미잔존 → 끊기 → 401", async ({
    page,
    request,
  }) => {
    await signUpFreshUser(page, "mcp-flow");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "AI 연결", exact: true })).toBeVisible();
    await expect(page.getByText("연결된 AI 앱이 없어요")).toBeVisible();

    // 새 연결 만들기 창 열기
    await page.getByRole("button", { name: "새 연결 만들기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // 기본 권한은 "보기만"
    const readRadio = dialog.locator('input[type="radio"][value="read"]');
    const writeRadio = dialog.locator('input[type="radio"][value="write"]');
    await expect(readRadio).toBeChecked();
    await expect(writeRadio).not.toBeChecked();

    // "보기와 적기" 선택 시 쓰기 주의 안내 표시
    await writeRadio.check();
    await expect(
      dialog.getByText(/AI가 지출과 자산을 저장할 수 있어요/),
    ).toBeVisible();

    // 다시 "보기만" 선택 후 생성
    await readRadio.check();
    await expect(
      dialog.getByText(/AI가 지출과 자산을 저장할 수 있어요/),
    ).toHaveCount(0);

    await dialog.locator("#mcp-key-name").fill("내 노트북 Claude");
    await dialog.getByRole("button", { name: "연결 키 만들기" }).click();

    // 키 1회 표시 화면
    await expect(dialog.getByRole("heading", { name: "연결 키가 만들어졌어요" })).toBeVisible();
    const secret = await dialog.locator("#mcp-created-secret").inputValue();
    expect(secret).toMatch(/^velt_[A-Za-z0-9_-]{43}$/);

    // 실제 HTTP MCP 호출: GET/DELETE는 405
    const getRes = await request.get("/api/mcp", {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(getRes.status()).toBe(405);
    const delRes = await request.delete("/api/mcp", {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(delRes.status()).toBe(405);

    // 실제 HTTP MCP 호출: initialize -> tools/list (3개) -> tools/call (get_month_status)
    const initRes = await postMcp(request, secret, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "playwright-e2e", version: "1.0.0" },
      },
    });
    expect(initRes.status()).toBe(200);
    const initJson = await parseMcpBody(initRes);
    const version = initJson.result.protocolVersion as string;

    const listRes = await postMcp(
      request,
      secret,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      version,
    );
    expect(listRes.status()).toBe(200);
    const listJson = await parseMcpBody(listRes);
    expect(listJson.result.tools.map((t: { name: string }) => t.name)).toEqual([
      "get_month_status",
      "list_expenses",
      "get_net_worth",
    ]);

    const callRes = await postMcp(
      request,
      secret,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_month_status", arguments: {} },
      },
      version,
    );
    expect(callRes.status()).toBe(200);
    const callJson = await parseMcpBody(callRes);
    expect(callJson.result.isError).not.toBe(true);
    expect(callJson.result.structuredContent.spentTotal).toBe(0);

    // 창 닫기 (confirm 확인) -> DOM, localStorage, sessionStorage, URL 어디에도 키가 없음
    page.once("dialog", (d) => d.accept());
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(dialog).toHaveCount(0);

    const leaked = await page.evaluate((keySecret) => {
      const domHas = document.documentElement.innerHTML.includes(keySecret);
      const urlHas = window.location.href.includes(keySecret);
      const localHas = Object.entries(window.localStorage).some(
        ([k, v]) => k.includes(keySecret) || v.includes(keySecret),
      );
      const sessionHas = Object.entries(window.sessionStorage).some(
        ([k, v]) => k.includes(keySecret) || v.includes(keySecret),
      );
      return { domHas, urlHas, localHas, sessionHas };
    }, secret);
    expect(leaked).toEqual({ domHas: false, urlHas: false, localHas: false, sessionHas: false });

    // 목록에 생성한 연결이 보임
    await expect(page.getByText("내 노트북 Claude")).toBeVisible();

    // 끊기 (confirm 확인) -> 목록에서 제거 + 실제 HTTP 호출 401
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "끊기" }).click();
    await expect(page.getByText("연결된 AI 앱이 없어요")).toBeVisible();

    const afterRevokeRes = await postMcp(
      request,
      secret,
      { jsonrpc: "2.0", id: 4, method: "tools/list", params: {} },
      version,
    );
    expect(afterRevokeRes.status()).toBe(401);
  });

  test("10개 제한, 다른 계정에 안 보임, 360/390/1280px에서 가로 넘침이 없다", async ({ page }) => {
    await signUpFreshUser(page, "mcp-limit-a");
    await page.goto("/settings");

    // 10개 생성 (페이지 컨텍스트의 인증 쿠키로 /api/mcp-keys 호출해 빠르게 10개 채움)
    const statuses = await page.evaluate(async () => {
      const codes: number[] = [];
      for (let i = 1; i <= 10; i++) {
        const res = await fetch("/api/mcp-keys", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: `연결 ${i}`, permission: i === 1 ? "write" : "read" }),
        });
        codes.push(res.status);
      }
      return codes;
    });
    expect(statuses.every((s) => s === 200)).toBe(true);

    await page.reload();
    await expect(page.getByText("연결 10")).toBeVisible();
    await expect(page.getByRole("button", { name: "새 연결 만들기" })).toBeDisabled();
    await expect(page.getByText(/연결은 최대 10개까지 만들 수 있어요/)).toBeVisible();

    // 360 / 390 / 1280px 가로 넘침 없음 확인
    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }

    // 로그아웃 후 다른 계정으로 가입 -> 앞 계정의 키가 보이지 않음
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL("/login");

    await signUpFreshUser(page, "mcp-limit-b");
    await page.goto("/settings");
    await expect(page.getByText("연결된 AI 앱이 없어요")).toBeVisible();
    await expect(page.getByText("연결 10")).toHaveCount(0);
  });
});
