import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createAsset,
  deleteAsset,
  deleteRecord,
  renameAsset,
  saveRecord,
} from "@/server/asset/store";
import { loadAssetsView, loadAssetSummaryView } from "@/server/asset/view";
import { saveBudgetMonth } from "@/server/budget/store";
import { migrateDatabase } from "@/server/db/migrate";
import { createExpense } from "@/server/expense/store";
import { MAX_ASSETS } from "@/shared/asset";
import { createTestDatabase, type TestDatabaseHandle } from "./_helpers/test-db";

// 한국 시간 2026-12-30 12:00:00
const DEC_30_KST = new Date("2026-12-30T03:00:00Z");

describe("자산 저장, 멱등성, 동시성, 한도 및 홈 요약 일치", () => {
  let dbHandle: TestDatabaseHandle;
  const userId = "user-asset-1";

  beforeAll(async () => {
    dbHandle = await createTestDatabase("asset_store");
  });

  beforeEach(async () => {
    await dbHandle.database.pool.query(
      'TRUNCATE TABLE "deleted_asset", "asset_record", "asset", "deleted_expense", "expense", "budget_category", "budget_fixed_cost", "budget_month", "category", "session", "account", "user" CASCADE',
    );
    await dbHandle.database.pool.query(`INSERT INTO "user" (id, name, email) VALUES ($1, '', $2)`, [
      userId,
      "asset1@example.com",
    ]);
  });

  afterAll(async () => {
    await dbHandle?.cleanup();
  });

  it("한국 시간 자정 전후로 오늘 날짜 판단과 비교 시점이 정확히 바뀐다", async () => {
    const beforeMidnight = new Date("2026-12-31T14:59:59Z"); // KST 2026-12-31 23:59:59
    const atMidnight = new Date("2026-12-31T15:00:00Z"); // KST 2027-01-01 00:00:00

    expect(
      await createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        {
          name: "자정테스트",
          type: "cash",
          record: { date: "2027-01-01", value: 100_000, principal: null },
        },
        beforeMidnight,
      ),
    ).toEqual({ ok: false, code: "future_date" });

    expect(
      await createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        {
          name: "자정테스트",
          type: "cash",
          record: { date: "2027-01-01", value: 100_000, principal: null },
        },
        atMidnight,
      ),
    ).toEqual({ ok: true });

    const beforeView = await loadAssetsView(dbHandle.database, userId, "month", beforeMidnight);
    const afterView = await loadAssetsView(dbHandle.database, userId, "month", atMidnight);
    expect(beforeView.today).toBe("2026-12-31");
    expect(afterView.today).toBe("2027-01-01");
  });

  it("같은 날짜 덮어쓰기와 마지막 기록 삭제 금지(동시 삭제 포함)가 정확히 동작한다", async () => {
    const id = randomUUID();
    expect(
      await createAsset(
        dbHandle.database,
        userId,
        id,
        {
          name: "비상금",
          type: "cash",
          record: { date: "2026-12-20", value: 500_000, principal: null },
        },
        DEC_30_KST,
      ),
    ).toEqual({ ok: true });

    // 같은 날짜 덮어쓰기
    expect(
      await saveRecord(
        dbHandle.database,
        userId,
        id,
        "2026-12-20",
        { value: 650_000, principal: null },
        DEC_30_KST,
      ),
    ).toEqual({ ok: true });

    const afterOverwrite = await loadAssetsView(dbHandle.database, userId, "month", DEC_30_KST);
    expect(afterOverwrite.assets[0]?.records).toEqual([
      { date: "2026-12-20", value: 650_000, principal: null },
    ]);

    // 마지막 1건 삭제 금지
    expect(await deleteRecord(dbHandle.database, userId, id, "2026-12-20")).toEqual({
      ok: false,
      code: "last_record",
    });

    // 두 번째 기록 추가 후 두 기록 동시 삭제 -> 정확히 1건만 성공, 1건은 last_record
    expect(
      await saveRecord(
        dbHandle.database,
        userId,
        id,
        "2026-12-30",
        { value: 700_000, principal: null },
        DEC_30_KST,
      ),
    ).toEqual({ ok: true });

    const [r1, r2] = await Promise.all([
      deleteRecord(dbHandle.database, userId, id, "2026-12-20"),
      deleteRecord(dbHandle.database, userId, id, "2026-12-30"),
    ]);
    const okCount = [r1, r2].filter((r) => r.ok).length;
    const lastCount = [r1, r2].filter((r) => !r.ok && r.code === "last_record").length;
    expect(okCount).toBe(1);
    expect(lastCount).toBe(1);
  });

  it("이름 중복(자모 분리형 한글 포함)과 동시 중복 요청, 100개 제한(동시 추가 포함)을 정확히 지킨다", async () => {
    // 자모 분리형 한글(NFD)과 완성형(NFC)을 같은 이름으로 처리
    const nfc = "국내 주식".normalize("NFC");
    const nfd = "국내 주식".normalize("NFD");
    expect(nfc).not.toBe(nfd);

    const dupResults = await Promise.all([
      createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        { name: nfc, type: "invest", record: { date: "2026-12-30", value: 100, principal: 100 } },
        DEC_30_KST,
      ),
      createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        { name: nfd, type: "invest", record: { date: "2026-12-30", value: 200, principal: 200 } },
        DEC_30_KST,
      ),
      createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        {
          name: `  ${nfc}  `,
          type: "cash",
          record: { date: "2026-12-30", value: 300, principal: null },
        },
        DEC_30_KST,
      ),
    ]);
    expect(dupResults.filter((r) => r.ok)).toHaveLength(1);
    expect(dupResults.filter((r) => !r.ok && r.code === "name_taken")).toHaveLength(2);

    // 99개까지 채운 뒤 동시 5건 추가 -> 1건만 성공(총 100개), 나머지 4건 too_many
    for (let i = 2; i <= MAX_ASSETS - 1; i++) {
      const r = await createAsset(
        dbHandle.database,
        userId,
        randomUUID(),
        {
          name: `자산-${i}`,
          type: "cash",
          record: { date: "2026-12-30", value: i, principal: null },
        },
        DEC_30_KST,
      );
      expect(r.ok).toBe(true);
    }

    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        createAsset(
          dbHandle.database,
          userId,
          randomUUID(),
          {
            name: `한도경쟁-${idx}`,
            type: "cash",
            record: { date: "2026-12-30", value: 1_000, principal: null },
          },
          DEC_30_KST,
        ),
      ),
    );
    expect(burst.filter((r) => r.ok)).toHaveLength(1);
    expect(burst.filter((r) => !r.ok && r.code === "too_many")).toHaveLength(4);
  });

  it("같은 id 재요청: 같은 내용이면 성공, 다르면 already_saved, 지운 뒤에는 already_saved이고 되살아나지 않는다", async () => {
    const id = randomUUID();
    const input = {
      name: "예금통장",
      type: "saving" as const,
      record: { date: "2026-12-30", value: 1_000_000, principal: 950_000 },
    };

    expect(await createAsset(dbHandle.database, userId, id, input, DEC_30_KST)).toEqual({
      ok: true,
    });
    // 같은 내용 재요청 -> 성공
    expect(await createAsset(dbHandle.database, userId, id, input, DEC_30_KST)).toEqual({
      ok: true,
    });
    // 금액이 다름 -> already_saved
    expect(
      await createAsset(
        dbHandle.database,
        userId,
        id,
        { ...input, record: { ...input.record, value: 1_200_000 } },
        DEC_30_KST,
      ),
    ).toEqual({ ok: false, code: "already_saved" });
    // 이름이 다름 -> already_saved
    expect(
      await createAsset(dbHandle.database, userId, id, { ...input, name: "다른이름" }, DEC_30_KST),
    ).toEqual({ ok: false, code: "already_saved" });

    // 지운 뒤 같은 id로 다시 보내면 already_saved이고 되살아나지 않음
    expect(await deleteAsset(dbHandle.database, userId, id)).toEqual({ ok: true });
    expect(await createAsset(dbHandle.database, userId, id, input, DEC_30_KST)).toEqual({
      ok: false,
      code: "already_saved",
    });

    const view = await loadAssetsView(dbHandle.database, userId, "month", DEC_30_KST);
    expect(view.assets).toHaveLength(0);
  });

  it("홈 요약(loadAssetSummaryView)과 자산 화면(loadAssetsView)의 순자산과 변화 값이 완전히 같다", async () => {
    // 자산 없을 때 둘 다 null
    const emptySummary = await loadAssetSummaryView(dbHandle.database, userId, DEC_30_KST);
    const emptyView = await loadAssetsView(dbHandle.database, userId, "month", DEC_30_KST);
    expect(emptySummary).toEqual({ netWorth: null, change: null });
    expect(emptyView.netWorth).toBeNull();
    expect(emptyView.change).toBeNull();

    // 자산 여러 개 + 지난달/이번 달 기록
    const stockId = randomUUID();
    const debtId = randomUUID();
    await createAsset(
      dbHandle.database,
      userId,
      stockId,
      {
        name: "주식",
        type: "invest",
        record: { date: "2026-11-30", value: 1_000_000, principal: 900_000 },
      },
      DEC_30_KST,
    );
    await saveRecord(
      dbHandle.database,
      userId,
      stockId,
      "2026-12-30",
      { value: 1_250_000, principal: 1_100_000 },
      DEC_30_KST,
    );
    await createAsset(
      dbHandle.database,
      userId,
      debtId,
      {
        name: "대출",
        type: "debt",
        record: { date: "2026-11-25", value: 300_000, principal: null },
      },
      DEC_30_KST,
    );
    await saveRecord(
      dbHandle.database,
      userId,
      debtId,
      "2026-12-28",
      { value: 250_000, principal: null },
      DEC_30_KST,
    );
    await renameAsset(dbHandle.database, userId, debtId, "주담대");

    const summary = await loadAssetSummaryView(dbHandle.database, userId, DEC_30_KST);
    const full = await loadAssetsView(dbHandle.database, userId, "month", DEC_30_KST);
    expect(summary).toEqual({ netWorth: full.netWorth, change: full.change });
    expect(summary.netWorth).toBe(1_000_000);
    expect(summary.change?.total).toBe(300_000);
  });
});

describe("표 변경 (0002_expenses까지 적용된 DB에 0003_assets 적용)", () => {
  it("기존 계정·예산·지출이 있는 0002 DB에 0003 표 변경을 적용해도 기존 데이터가 그대로 유지된다", async () => {
    const handle = await createTestDatabase("asset_mig0003", { migrate: false });
    const tempDir = mkdtempSync(path.join(tmpdir(), "velt-mig0002-"));

    try {
      const migrationsSrc = path.join(process.cwd(), "src/server/db/migrations");
      for (const file of ["0000_auth.sql", "0001_budget.sql", "0002_expenses.sql"]) {
        cpSync(path.join(migrationsSrc, file), path.join(tempDir, file));
      }
      const metaDir = path.join(tempDir, "meta");
      for (const snap of ["0000_snapshot.json", "0001_snapshot.json", "0002_snapshot.json"]) {
        cpSync(path.join(migrationsSrc, "meta", snap), path.join(metaDir, snap));
      }
      writeFileSync(
        path.join(metaDir, "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            { idx: 0, version: "7", when: 1798442390362, tag: "0000_auth", breakpoints: true },
            { idx: 1, version: "7", when: 1798446252805, tag: "0001_budget", breakpoints: true },
            { idx: 2, version: "7", when: 1798448040448, tag: "0002_expenses", breakpoints: true },
          ],
        }),
      );

      // 1. 0002까지 적용 + 기존 계정·예산·지출 저장
      const client = new Client({ ...handle.config, connectionTimeoutMillis: 5_000 });
      await client.connect();
      try {
        await migrate(drizzle({ client }), { migrationsFolder: tempDir });
        await client.query(
          `INSERT INTO "user" (id, name, email) VALUES ('u-0002', '', 'u0002@example.com')`,
        );
      } finally {
        await client.end();
      }

      const b = await saveBudgetMonth(
        handle.database,
        "u-0002",
        "2026-12",
        {
          startDay: 1,
          income: 3_000_000,
          fixedCosts: [],
          saving: 0,
          categories: [{ name: "식비", amount: 500_000 }],
        },
        DEC_30_KST,
      );
      expect(b.ok).toBe(true);
      await createExpense(
        handle.database,
        "u-0002",
        randomUUID(),
        { amount: 12_000, category: { name: "식비" }, date: "2026-12-30", memo: "기존지출" },
        DEC_30_KST,
      );

      // 2. 0003_assets 마이그레이션 적용
      await migrateDatabase(handle.config);

      // 3. 기존 지출 보존 + 자산 저장/조회 확인
      const { rows: expRows } = await handle.database.pool.query<{ memo: string }>(
        `SELECT memo FROM expense WHERE user_id = 'u-0002'`,
      );
      expect(expRows).toEqual([{ memo: "기존지출" }]);

      expect(
        await createAsset(
          handle.database,
          "u-0002",
          randomUUID(),
          {
            name: "마이그레이션자산",
            type: "cash",
            record: { date: "2026-12-30", value: 1_500_000, principal: null },
          },
          DEC_30_KST,
        ),
      ).toEqual({ ok: true });

      const summary = await loadAssetSummaryView(handle.database, "u-0002", DEC_30_KST);
      expect(summary.netWorth).toBe(1_500_000);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      await handle.cleanup();
    }
  });
});
