import { describe, expect, it } from "vitest";
import {
  classifyRows,
  findExisting,
  guessColumns,
  readImportFile,
} from "@/shared/expense-import-calc";
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS } from "@/shared/expense-import";

const TODAY = "2026-12-30";

const utf8 = (text: string) => new TextEncoder().encode(text);

function seqId() {
  let n = 0;
  return () => `id-${++n}`;
}

describe("readImportFile (인코딩, 구분자, 따옴표, 머리글, 파일 오류)", () => {
  it("UTF-8, UTF-8 BOM, CP949(확장 한글 '똠' 포함 바이트 직접 작성)를 정확히 읽는다", () => {
    const csv = "이용일,이용금액,가맹점명\n2026-12-30,12000,스타벅스";

    const resUtf8 = readImportFile(utf8(csv));
    expect(resUtf8.ok).toBe(true);
    if (resUtf8.ok) {
      expect(resUtf8.table.headerIndex).toBe(0);
      expect(resUtf8.table.rows[1]).toEqual(["2026-12-30", "12000", "스타벅스"]);
    }

    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(csv)]);
    const resBom = readImportFile(bomBytes);
    expect(resBom.ok).toBe(true);
    if (resBom.ok) {
      expect(resBom.table.rows[0]?.[0]).toBe("이용일");
    }

    // CP949 직접 바이트: "이용일,이용금액,가맹점명\n2026-12-30,12000,스타벅스"
    // 이(C0 CC) 용(BF EB) 일(C0 CF) , 이(C0 CC) 용(BF EB) 금(B1 DD) 액(BE D7) , 가(B0 A1) 맹(B8 CD) 점(C1 A1) 명(B8 ED)
    // 스(BD BA) 타(C5 B8) 벅(B9 F7) 스(BD BA)
    const cp949Bytes = new Uint8Array([
      0xc0, 0xcc, 0xbf, 0xeb, 0xc0, 0xcf, 0x2c,
      0xc0, 0xcc, 0xbf, 0xeb, 0xb1, 0xdd, 0xbe, 0xd7, 0x2c,
      0xb0, 0xa1, 0xb8, 0xcd, 0xc1, 0xa1, 0xb8, 0xed, 0x0a,
      ...utf8("2026-12-30,12000,"),
      0xbd, 0xba, 0xc5, 0xb8, 0xb9, 0xf7, 0xbd, 0xba,
    ]);
    const resCp949 = readImportFile(cp949Bytes);
    expect(resCp949.ok).toBe(true);
    if (resCp949.ok) {
      expect(resCp949.table.headerIndex).toBe(0);
      expect(resCp949.table.rows[0]).toEqual(["이용일", "이용금액", "가맹점명"]);
      expect(resCp949.table.rows[1]).toEqual(["2026-12-30", "12000", "스타벅스"]);
    }
  });

  it("쉼표, 세미콜론, 탭 구분자와 따옴표 안 쉼표·줄바꿈·닫히지 않은 따옴표를 처리한다", () => {
    for (const sep of [",", ";", "\t"]) {
      const res = readImportFile(utf8(`이용일${sep}이용금액${sep}가맹점명\n2026-12-30${sep}15000${sep}식당`));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.table.rows[1]).toEqual(["2026-12-30", "15000", "식당"]);
      }
    }

    const quoted = '이용일,이용금액,가맹점명\n2026-12-30,"12,500","스타벅스\n강남점"';
    const resQuoted = readImportFile(utf8(quoted));
    expect(resQuoted.ok).toBe(true);
    if (resQuoted.ok) {
      expect(resQuoted.table.rows[1]).toEqual(["2026-12-30", "12,500", "스타벅스\n강남점"]);
    }

    const unclosed = '이용일,이용금액,가맹점명\n2026-12-30,10000,"닫히지않은이름\n2026-12-29,20000,정상';
    const resUnclosed = readImportFile(utf8(unclosed));
    expect(resUnclosed.ok).toBe(true);
    if (resUnclosed.ok) {
      expect(resUnclosed.table.rows.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("안내 줄 뒤 머리글을 찾고, 머리글이 없으면 headerIndex: null이다", () => {
    const withPreamble = [
      "OO카드 이용내역",
      "조회기간,2026-12-01 ~ 2026-12-30",
      "",
      "이용일,이용금액,가맹점명",
      "2026-12-30,12000,커피",
    ].join("\n");
    const res1 = readImportFile(utf8(withPreamble));
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.table.headerIndex).toBe(3);
    }

    const noHeader = "2026-12-30,12000,커피\n2026-12-29,8000,점심";
    const res2 = readImportFile(utf8(noHeader));
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.table.headerIndex).toBeNull();
    }
  });

  it("엑셀(xls/xlsx/HTML), 빈 파일, 5MB 초과, 5,000/5,001줄 경계를 정확히 판정한다", () => {
    expect(readImportFile(new Uint8Array(0))).toEqual({ ok: false, error: "empty" });
    expect(readImportFile(utf8("   \n\n  "))).toEqual({ ok: false, error: "empty" });
    expect(readImportFile(utf8("이용일,이용금액,가맹점명\n"))).toEqual({ ok: false, error: "empty" });

    // .xls / .xlsx / HTML-xls
    expect(readImportFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00]))).toEqual({
      ok: false,
      error: "excel",
    });
    expect(readImportFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toEqual({
      ok: false,
      error: "excel",
    });
    expect(readImportFile(utf8("<html><body><table><tr><td>1</td></tr></table></body></html>"))).toEqual({
      ok: false,
      error: "excel",
    });

    // 5MB 초과
    const tooLarge = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1);
    tooLarge.fill(0x61);
    expect(readImportFile(tooLarge)).toEqual({ ok: false, error: "too_large" });

    // 5,000줄 통과, 5,001줄 거절
    const header = "이용일,이용금액,가맹점명\n";
    const line = "2026-12-30,1000,테스트\n";
    const res5000 = readImportFile(utf8(header + line.repeat(MAX_IMPORT_ROWS)));
    expect(res5000.ok).toBe(true);
    const res5001 = readImportFile(utf8(header + line.repeat(MAX_IMPORT_ROWS + 1)));
    expect(res5001).toEqual({ ok: false, error: "too_many_rows" });
  });
});

describe("guessColumns & classifyRows (열 우선순위, 날짜/금액 표기, 취소 짝, 음수 출금, 100자 줄임)", () => {
  it("날짜는 이용일>승인일>결제일 순으로 고르고, 금액은 입금액과 잔액을 고르지 않는다", () => {
    const t1 = readImportFile(utf8("결제일,승인일,이용일,잔액,입금액,이용금액,가맹점명\n2026-12-30,2026-12-29,2026-12-28,500000,100000,12000,식당"));
    expect(t1.ok).toBe(true);
    if (!t1.ok) return;
    expect(guessColumns(t1.table).columns).toEqual({
      date: 2,
      amount: 5,
      memo: 6,
      status: null,
    });

    const t2 = readImportFile(utf8("결제일,승인일,잔액,출금액,적요\n2026-12-30,2026-12-29,500000,12000,편의점"));
    expect(t2.ok).toBe(true);
    if (!t2.ok) return;
    expect(guessColumns(t2.table).columns).toEqual({
      date: 1,
      amount: 3,
      memo: 4,
      status: null,
    });
  });

  it("문서의 모든 날짜·금액 표기와 거절 표기, 0원, 미래, 2000년 이전, 100자 줄임을 정확히 분류한다", () => {
    const longMemo = "가".repeat(120);
    const csv = [
      "이용일,이용금액,가맹점명",
      '2026-12-30,"1,000",하이픈',
      "2026.12.29,2000원,점표기",
      '2026/12/28,"₩3,000",슬래시',
      "20261227, 4000 ,여덟자리",
      "2026년 12월 26일,5000.00,한글날짜",
      "26.12.25 14:30:10,6000,두자리연도시간",
      "12/30,1000,연도없음",
      "2026-12-30,1000.50,소수거절",
      "2026-12-30,$10,외화거절",
      "2026-12-30,0,영원",
      "2026-12-31,1000,미래날짜",
      "1999-12-31,1000,너무오래됨",
      `2026-12-20,7000,${longMemo}`,
    ].join("\n");

    const parsed = readImportFile(utf8(csv));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const options = guessColumns(parsed.table);
    const rows = classifyRows(parsed.table, options, TODAY, seqId());

    // 허용 6건 + 긴 메모 1건
    expect(rows[0]).toMatchObject({ status: "ready", date: "2026-12-30", amount: 1000 });
    expect(rows[1]).toMatchObject({ status: "ready", date: "2026-12-29", amount: 2000 });
    expect(rows[2]).toMatchObject({ status: "ready", date: "2026-12-28", amount: 3000 });
    expect(rows[3]).toMatchObject({ status: "ready", date: "2026-12-27", amount: 4000 });
    expect(rows[4]).toMatchObject({ status: "ready", date: "2026-12-26", amount: 5000 });
    expect(rows[5]).toMatchObject({ status: "ready", date: "2026-12-25", amount: 6000 });

    // 거절·제외
    expect(rows[6]).toMatchObject({ status: "skipped", reason: "bad_date" });
    expect(rows[7]).toMatchObject({ status: "skipped", reason: "bad_amount" });
    expect(rows[8]).toMatchObject({ status: "skipped", reason: "bad_amount" });
    expect(rows[9]).toMatchObject({ status: "skipped", reason: "zero" });
    expect(rows[10]).toMatchObject({ status: "skipped", reason: "future_date" });
    expect(rows[11]).toMatchObject({ status: "skipped", reason: "too_old" });

    // 100자 줄임
    expect(rows[12]).toMatchObject({
      status: "ready",
      memo: "가".repeat(100),
      memoShortened: true,
    });
  });

  it("취소 짝(같은 금액 여러 건, 앞선 날짜 취소, 짝 없음)과 음수 출금 파일을 정확히 처리한다", () => {
    const csv = [
      "이용일,이용금액,가맹점명,취소여부",
      "2026-12-10,15000,쿠팡,정상",
      "2026-12-15,15000,쿠팡,정상",
      "2026-12-16,15000,쿠팡,취소", // 12-15와 짝 (가장 가까운 이전 결제)
      "2026-12-05,9000,배민,취소", // 뒤의 12-08 결제보다 앞선 날짜 -> 짝 없음
      "2026-12-08,9000,배민,정상",
      "2026-12-20,(5000),미매칭상점,정상", // 괄호 음수 취소, 짝 없음
    ].join("\n");

    const parsed = readImportFile(utf8(csv));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const rows = classifyRows(parsed.table, guessColumns(parsed.table), TODAY, seqId());
    expect(rows[0]?.status).toBe("ready"); // 12-10은 남음
    expect(rows[1]?.status).toBe("cancelled_original"); // 12-15가 짝
    expect(rows[2]).toMatchObject({ status: "cancelled", originalId: rows[1]!.id });
    expect(rows[3]).toMatchObject({ status: "cancelled", originalId: null });
    expect(rows[4]?.status).toBe("ready");
    expect(rows[5]).toMatchObject({ status: "cancelled", originalId: null, amount: 5000 });

    // 음수 출금 은행 파일
    const bankCsv = [
      "거래일,거래금액,적요",
      "2026-12-20,-12000,점심",
      "2026-12-21,-8000,커피",
      "2026-12-22,3000000,급여",
    ].join("\n");
    const bankParsed = readImportFile(utf8(bankCsv));
    expect(bankParsed.ok).toBe(true);
    if (!bankParsed.ok) return;
    const bankOptions = guessColumns(bankParsed.table);
    expect(bankOptions.negativeIsExpense).toBe(true);

    const bankRows = classifyRows(bankParsed.table, bankOptions, TODAY, seqId());
    expect(bankRows[0]).toMatchObject({ status: "ready", amount: 12000 });
    expect(bankRows[1]).toMatchObject({ status: "ready", amount: 8000 });
    expect(bankRows[2]).toMatchObject({ status: "skipped", reason: "deposit", amount: 3000000 });
  });

  it("findExisting: 이미 있음의 건수 맞추기(내용 같은 줄 우선)와 취소된 결제가 이미 저장된 경우를 정확히 찾는다", () => {
    const csv = [
      "이용일,이용금액,가맹점명,취소여부",
      "2026-12-20,10000,카페A,정상",
      "2026-12-20,10000,카페B,정상",
      "2026-12-21,25000,쇼핑몰,정상",
      "2026-12-22,25000,쇼핑몰,취소",
    ].join("\n");

    const parsed = readImportFile(utf8(csv));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const rows = classifyRows(parsed.table, guessColumns(parsed.table), TODAY, seqId());
    const found = findExisting(rows, [
      { date: "2026-12-20", amount: 10000, memo: "카페B", count: 1 },
      { date: "2026-12-21", amount: 25000, memo: "쇼핑몰", count: 1 },
    ]);

    // 12-20 10,000원은 2건 중 내용 일치하는 카페B 1건만 매칭
    expect(found.has(rows[0]!.id)).toBe(false);
    expect(found.has(rows[1]!.id)).toBe(true);
    // 12-21 25,000원(cancelled_original)이 이미 저장돼 있으면 found에 포함됨
    expect(rows[2]?.status).toBe("cancelled_original");
    expect(found.has(rows[2]!.id)).toBe(true);
  });

  it("5,000줄 읽기·열 추측·분류·기존 매칭이 1초 안에 끝난다", () => {
    const lines = ["이용일,이용금액,가맹점명"];
    for (let i = 0; i < MAX_IMPORT_ROWS; i++) {
      lines.push(`2026-12-${String((i % 28) + 1).padStart(2, "0")},${1000 + i},상점${i}`);
    }
    const bytes = utf8(lines.join("\n"));

    const started = performance.now();
    const parsed = readImportFile(bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const options = guessColumns(parsed.table);
    const rows = classifyRows(parsed.table, options, TODAY, seqId());
    findExisting(rows, [{ date: "2026-12-01", amount: 1000, memo: "상점0", count: 1 }]);
    const elapsedMs = performance.now() - started;

    expect(rows).toHaveLength(MAX_IMPORT_ROWS);
    expect(elapsedMs).toBeLessThan(1_000);
  });

  it("달력에 없는 날짜는 읽을 수 없는 줄로 본다", () => {
    const table = {
      headerIndex: 0,
      rows: [
        ["이용일", "이용금액", "가맹점명"],
        ["2026-02-30", "1000", "가"],
        ["2026-02-29", "1000", "나"],
        ["2024-02-29", "1000", "다"],
      ],
    };
    const rows = classifyRows(table, guessColumns(table), "2026-12-30", () => crypto.randomUUID());
    expect(rows.map((row) => [row.status, row.date])).toEqual([
      ["skipped", null],
      ["skipped", null],
      ["ready", "2024-02-29"],
    ]);
  });

  it("입금액 열이 앞에 있어도 금액 열로 고르지 않고, 입금액만 있으면 비워 둔다", () => {
    const both = { headerIndex: 0, rows: [["거래일", "입금액", "금액"], ["2026-12-01", "0", "1000"]] };
    expect(guessColumns(both).columns.amount).toBe(2);
    const onlyDeposit = { headerIndex: 0, rows: [["거래일", "입금액", "잔액"], ["2026-12-01", "1000", "5000"]] };
    expect(guessColumns(onlyDeposit).columns.amount).toBeNull();
  });
});
