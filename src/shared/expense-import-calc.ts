import { MAX_AMOUNT } from "./budget";
import { MAX_MEMO_LENGTH, MIN_EXPENSE_DATE } from "./expense";
import { isRealDate, normalizeMemo } from "./expense-calc";
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  type ImportFileError,
  type ImportMatch,
  type ImportOptions,
  type ImportRow,
  type ImportSkipReason,
  type ImportTable,
  type ImportTableResult,
} from "./expense-import";

// 브라우저에서도 실행되므로 Node 전용 기능을 쓰지 않습니다.
// 칸 하나가 몇 MB일 수도 있어, 정규식은 짧게 자른 글자에만 씁니다.

const HEADER_SEARCH_ROWS = 30;
const DELIMITERS = [",", ";", "\t"];
/** 닫히지 않은 따옴표를 글자로 보고 다시 읽는 횟수. 넘으면 남은 따옴표를 모두 글자로 봅니다. */
const MAX_UNCLOSED_QUOTES = 20;
const MAX_CELL_TEXT = 60;
/** 이용내역 파일에 나올 수 없는 칸 수입니다. 넘는 칸은 버립니다. */
const MAX_COLUMNS = 200;

// ---------------------------------------------------------------- 파일 읽기

export function readImportFile(bytes: Uint8Array): ImportTableResult {
  if (bytes.length === 0) return fail("empty");
  if (isExcelBinary(bytes)) return fail("excel");
  if (bytes.length > MAX_IMPORT_FILE_BYTES) return fail("too_large");

  const text = decode(bytes);
  if (text === null) return fail("unreadable");
  // 은행의 .xls 파일은 실제로는 HTML이나 XML 표인 경우가 많습니다.
  if (/^\s*<(!doctype|html|head|meta|table|\?xml)/i.test(text.slice(0, 1_000))) return fail("excel");

  // 머리글까지 최대 30줄이므로, 이보다 많으면 데이터는 반드시 한도를 넘습니다.
  const limit = MAX_IMPORT_ROWS + HEADER_SEARCH_ROWS;
  const rows = parseRows(text, findDelimiter(text), limit + 1);
  const filled = (list: string[][]) => list.filter((row) => row.length > 0).length;
  if (filled(rows) === 0) return fail("empty");
  if (filled(rows) > limit) return fail("too_many_rows");
  if (rows.every((row) => row.length < 2)) return fail("unreadable");

  const headerIndex = findHeader(rows);
  const count = filled(headerIndex === null ? rows : rows.slice(headerIndex + 1));
  if (count === 0) return fail("empty");
  if (count > MAX_IMPORT_ROWS) return fail("too_many_rows");
  return { ok: true, table: { rows, headerIndex } };
}

const fail = (error: ImportFileError): ImportTableResult => ({ ok: false, error });

function isExcelBinary(bytes: Uint8Array): boolean {
  const signatures = [
    [0xd0, 0xcf, 0x11, 0xe0], // .xls
    [0x50, 0x4b, 0x03, 0x04], // .xlsx
  ];
  return signatures.some((signature) => signature.every((byte, index) => bytes[index] === byte));
}

/** 글자가 아닌 파일이면 `null` */
function decode(bytes: Uint8Array): string | null {
  const text = decodeText(bytes);
  // 은행 파일은 긴 한글 내용이 중간에서 잘려 한두 글자가 깨져 있기도 해서 조금은 봐줍니다.
  const broken = text.split("\ufffd").length - 1;
  return text.includes("\0") || broken > text.length / 100 ? null : text;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // 웹 표준에서 euc-kr은 CP949의 글자까지 모두 읽습니다.
    return new TextDecoder("euc-kr").decode(bytes);
  }
}

/** 머리글을 찾을 수 있는 구분자를 먼저, 없으면 칸 수가 가장 고르게 나뉘는 구분자를 고릅니다. */
function findDelimiter(text: string): string {
  const score = (delimiter: string) => {
    const rows = parseRows(text, delimiter, HEADER_SEARCH_ROWS, HEADER_SEARCH_ROWS);
    const headerIndex = findHeader(rows);
    if (headerIndex !== null) return 1_000_000 + rows[headerIndex]!.length;
    const counts = new Map<number, number>();
    for (const { length } of rows) {
      if (length > 1) counts.set(length, (counts.get(length) ?? 0) + 1);
    }
    return Math.max(0, ...[...counts].map(([length, count]) => (length - 1) * count));
  };
  const scored = DELIMITERS.map((delimiter) => ({ delimiter, score: score(delimiter) }));
  return scored.reduce((best, item) => (item.score > best.score ? item : best)).delimiter;
}

/**
 * 빈 줄은 줄 번호가 밀리지 않도록 빈 배열로 남기고, 맨 끝의 빈 줄만 뺍니다.
 * 비어 있지 않은 줄을 `maxFilled`개 읽거나 모두 `maxRows`줄을 읽으면 멈춥니다.
 */
function parseRows(
  text: string,
  delimiter: string,
  maxFilled: number,
  maxRows = Infinity,
): string[][] {
  const rows: string[][] = [];
  const cellEnd = new RegExp(`[${delimiter}\r\n]`, "g");
  let row: string[] = [];
  let position = 0;
  let filled = 0;
  let lastFilled = 0;
  let unclosed = 0;

  while (filled < maxFilled && rows.length < maxRows) {
    let cell = "";
    const quote = unclosed < MAX_UNCLOSED_QUOTES ? findOpeningQuote(text, position) : null;
    if (quote !== null) {
      const quoted = readQuoted(text, quote);
      if (quoted) {
        cell = quoted.value;
        position = quoted.end;
      } else {
        unclosed++;
      }
    }

    cellEnd.lastIndex = position;
    const end = cellEnd.exec(text)?.index ?? text.length;
    if (row.length < MAX_COLUMNS) row.push(cell + text.slice(position, end));
    position = end + 1;
    if (text[end] === delimiter) continue;

    const isFilled = row.some((value) => value.trim() !== "");
    rows.push(isFilled ? row : []);
    row = [];
    if (isFilled) {
      filled++;
      lastFilled = rows.length;
    }
    if (text[end] === "\r" && text[position] === "\n") position++;
    if (position >= text.length) break;
  }
  return rows.slice(0, lastFilled);
}

/** 칸이 따옴표로 시작하면 그 위치. 엑셀에서 글자로 읽히게 한 `="0012"`도 따옴표로 봅니다. */
function findOpeningQuote(text: string, start: number): number | null {
  let position = start;
  while (text[position] === " ") position++;
  if (text[position] === "=" && text[position + 1] === '"') position++;
  return text[position] === '"' ? position : null;
}

/** 닫는 따옴표가 없으면 `null` */
function readQuoted(text: string, quote: number): { value: string; end: number } | null {
  let value = "";
  let from = quote + 1;
  for (;;) {
    const next = text.indexOf('"', from);
    if (next === -1) return null;
    if (text[next + 1] !== '"') return { value: value + text.slice(from, next), end: next + 1 };
    value += text.slice(from, next + 1);
    from = next + 2;
  }
}

// ---------------------------------------------------------------- 열 맞추기

type ColumnRule = { names: RegExp[]; except?: RegExp };

/** `names`는 먼저 고를 순서입니다. 공백과 기호를 뺀 열 이름과 비교합니다. */
const DATE: ColumnRule = {
  names: [
    /이용일|사용일/,
    /승인일/,
    /거래일|매출일|구매일|주문일/,
    /^(?!.*결제일).*(날짜|일자|일시|date)/,
    /결제일/,
  ],
  except: /번호|취소일|예정|만기/,
};
const AMOUNT: ColumnRule = {
  names: [
    /이용금액|사용금액/,
    /승인금액/,
    /(^|[^입])출금(금?액)?원?$|찾으신금액|지급금?액/,
    /거래금액|입출금/,
    /금액|amount|withdrawal|debit/,
  ],
  except:
    /입금|맡기신|잔액|가능|취소금?액|한도|수수료|할인|포인트|적립|부가세|세액|봉사료|외화|현지|달러|usd?$|누적|잔여|예정|^(?!.*국내).*해외/,
};
const MEMO: ColumnRule = {
  names: [
    /가맹점|사용처|이용처|이용하신곳/,
    /내용/,
    /내역|적요/,
    /상호|거래처|받는분|메모|비고|description|merchant|memo/,
  ],
  except: /번호|코드|주소|업종|전화|금액|일자|일시/,
};
const STATUS: ColumnRule = {
  names: [/취소/, /(승인|매출|거래|이용|접수)구분|상태|status/],
  except: /금액|취소액|취소일|일자|일시|번호/,
};
const DEPOSIT: ColumnRule = { names: [/^입금(금?액)?원?$|맡기신금액/] };

const headerName = (cell: string) =>
  cell.length > MAX_CELL_TEXT
    ? ""
    : cell
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "");

function findColumn(header: string[], { names, except }: ColumnRule): number | null {
  const cells = header.map(headerName);
  for (const name of names) {
    const index = cells.findIndex((cell) => name.test(cell) && !except?.test(cell));
    if (index !== -1) return index;
  }
  return null;
}

/** 앞쪽 줄에서 날짜와 금액의 열 이름이 함께 있는 첫 줄 */
function findHeader(rows: string[][]): number | null {
  const index = rows
    .slice(0, HEADER_SEARCH_ROWS)
    .findIndex(
      (row) =>
        findColumn(row, DATE) !== null &&
        findColumn(row, AMOUNT) !== null &&
        findColumn(row, DATE) !== findColumn(row, AMOUNT) &&
        // "결제일, 2026-12-14, 이용금액, 50,000" 같은 안내 줄은 머리글이 아닙니다.
        row.every((cell) => readDate(cell) === null && readAmount(cell) === null),
    );
  return index === -1 ? null : index;
}

/** 사용자가 머리글을 바꾸면 `{ ...table, headerIndex }`로 다시 부릅니다. */
export function guessColumns(table: ImportTable): ImportOptions {
  const { headerIndex } = table;
  const header = headerIndex === null ? [] : (table.rows[headerIndex] ?? []);
  const columns = {
    date: findColumn(header, DATE),
    amount: findColumn(header, AMOUNT),
    memo: findColumn(header, MEMO),
    status: findColumn(header, STATUS),
  };
  return { headerIndex, columns, negativeIsExpense: isMostlyNegative(table, headerIndex, columns.amount) };
}

/** 음수가 양수보다 많은지. `true`면 화면에서 부호를 바꿔 읽을지 묻습니다. */
export function isMostlyNegative(
  { rows }: ImportTable,
  headerIndex: number | null,
  amountColumn: number | null,
): boolean {
  if (amountColumn === null) return false;
  let balance = 0;
  for (const row of rows.slice((headerIndex ?? -1) + 1)) {
    balance += Math.sign(readAmount(row[amountColumn] ?? "") ?? 0);
  }
  return balance < 0;
}

// ---------------------------------------------------------------- 날짜와 금액

const TIME =
  /^\.?\s*(\([월화수목금토일]\))?[\sT]*((오전|오후|AM|PM)?\s*\d{1,2}:\d{1,2}(:\d{1,2}(\.\d+)?)?\s*(AM|PM)?|\d{1,2}시(\s*\d{1,2}분(\s*\d{1,2}초)?)?|\d{4}|\d{6})?$/i;

const DATE_FORMATS = [
  /^(\d{4})\s*([-./])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/,
  /^(\d{4})()(\d{2})(\d{2})(?=\D|\d{4}$|\d{6}$|$)/,
  /^(\d{4}|\d{2})(년)\s*(\d{1,2})월\s*(\d{1,2})일/,
  // 다른 기호까지 받으면 12/11/10처럼 순서를 알 수 없는 날짜를 잘못 읽습니다.
  /^(\d{2})(\.)\s*(\d{1,2})\.\s*(\d{1,2})(?!\d)/,
];

/** `2026-12-30` 형식으로 바꿉니다. 연도가 없거나 달력에 없는 날짜면 `null` */
function readDate(cell: string): string | null {
  if (cell.length > MAX_CELL_TEXT) return null;
  const text = cell.normalize("NFKC").trim();
  for (const format of DATE_FORMATS) {
    const match = format.exec(text);
    if (!match) continue;
    if (!TIME.test(text.slice(match[0].length))) return null;
    const [, year, , month, day] = match as unknown as string[];
    const date = `${year!.padStart(4, "20")}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
    return isRealDate(date) ? date : null;
  }
  return null;
}

/** CP949에서는 `₩`가 역슬래시로 적혀 있습니다. */
const AMOUNT_FORMAT =
  /^([-+]?)\s*(?:₩|\\|KRW)?\s*([-+]?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.0*)?\s*(?:원|KRW)?$/i;

/** 음수일 수 있는 원 단위 정수. 외화나 1원 미만이 있거나 한도를 넘으면 `null` */
function readAmount(cell: string): number | null {
  if (cell.length > MAX_CELL_TEXT) return null;
  const text = cell.normalize("NFKC").replaceAll("\u2212", "-").trim();
  const inner = /^\((.*)\)$/.exec(text)?.[1]?.trim();
  const match = AMOUNT_FORMAT.exec(inner ?? text);
  if (!match) return null;

  const signs = `${match[1]}${match[2]}`;
  if (signs.length > 1 || (inner !== undefined && signs !== "")) return null;
  const amount = Number(match[3]!.replaceAll(",", ""));
  if (amount === 0) return 0;
  if (amount > MAX_AMOUNT) return null;
  return inner !== undefined || signs === "-" ? -amount : amount;
}

// ---------------------------------------------------------------- 줄 분류

type Payment = { index: number; date: string };

/**
 * 빈 줄을 뺀 모든 줄을 파일 순서대로 돌려줍니다. `today`는 한국 시간의 오늘입니다.
 * 취소와 입금도 `amount`는 부호를 뺀 금액이고, 원래 글자는 `raw`에 있습니다.
 */
export function classifyRows(
  { rows }: ImportTable,
  { headerIndex, columns, negativeIsExpense }: ImportOptions,
  today: string,
  makeId: () => string,
): ImportRow[] {
  const header = headerIndex === null ? [] : (rows[headerIndex] ?? []);
  const depositColumn = findColumn(header, DEPOSIT);
  const statusName = columns.status === null ? "" : headerName(header[columns.status] ?? "");
  const result: ImportRow[] = [];
  /** 내용과 금액이 같은 결제와 취소 */
  const groups = new Map<string, { payments: Payment[]; cancels: Payment[] }>();

  for (let index = (headerIndex ?? -1) + 1; index < rows.length; index++) {
    const cells = rows[index]!;
    if (cells.length === 0) continue;
    const cell = (column: number | null) => (column === null ? "" : (cells[column] ?? ""));

    const date = readDate(cell(columns.date));
    const read = isSplitAmount(cells, header, columns.amount) ? null : readAmount(cell(columns.amount));
    const signed = read !== null && negativeIsExpense ? -read : read;
    const memo = cleanMemo(cell(columns.memo));
    const { text, shortened } = shorten(memo);
    const base = {
      id: makeId(),
      line: index + 1,
      date,
      amount: signed === null ? null : Math.abs(signed),
      memo: text,
      memoShortened: shortened,
      raw: {
        date: cell(columns.date).slice(0, MAX_CELL_TEXT),
        amount: cell(columns.amount).slice(0, MAX_CELL_TEXT),
      },
    };
    const skip = (reason: ImportSkipReason) => result.push({ ...base, status: "skipped", reason });

    if (date === null) {
      skip("bad_date");
      continue;
    }
    // 출금액과 입금액이 다른 열이면, 입금 줄의 출금액은 비어 있거나 0입니다.
    const deposited = depositColumn !== columns.amount && Boolean(readAmount(cell(depositColumn)));
    const isEmpty = signed === 0 || cell(columns.amount).trim() === "";
    if (isEmpty && deposited) {
      skip("deposit");
      continue;
    }
    if (signed === null) {
      skip("bad_amount");
      continue;
    }
    if (date > today || date < MIN_EXPENSE_DATE) {
      skip(date > today ? "future_date" : "too_old");
      continue;
    }
    if (signed === 0) {
      skip("zero");
      continue;
    }

    const cancelled = isCancelled(cell(columns.status), statusName);
    if (signed < 0 && negativeIsExpense && !cancelled) {
      skip("deposit");
      continue;
    }

    const key = `${Math.abs(signed)}\n${memo}`;
    const group = groups.get(key) ?? { payments: [], cancels: [] };
    groups.set(key, group);
    const item = { index: result.length, date };
    if (cancelled || signed < 0) {
      group.cancels.push(item);
      result.push({ ...base, status: "cancelled", originalId: null });
    } else {
      group.payments.push(item);
      result.push({ ...base, status: "ready" });
    }
  }

  for (const { payments, cancels } of groups.values()) {
    for (const [cancel, payment] of pairCancels(payments, cancels)) {
      const original = result[payment.index]!;
      result[cancel.index] = { ...result[cancel.index]!, status: "cancelled", originalId: original.id };
      result[payment.index] = { ...original, status: "cancelled_original" };
    }
  }
  return result;
}

/**
 * 따옴표 없이 적은 `1,000`이 두 칸으로 나뉘었는지 봅니다. 그대로 두면 1원으로 읽습니다.
 * 머리글보다 칸이 많고, 금액 다음 칸이 세 자리 숫자로 시작하는 줄입니다.
 */
function isSplitAmount(cells: string[], header: string[], amountColumn: number | null): boolean {
  if (amountColumn === null || header.length === 0) return false;
  const hasExtra = cells.slice(header.length).some((cell) => cell.trim() !== "");
  return hasExtra && /^\d{3}(?!\d)/.test((cells[amountColumn + 1] ?? "").slice(0, MAX_CELL_TEXT));
}

/** 취소마다 날짜가 늦지 않은 결제 중 아직 짝이 없는 가장 가까운 것을 찾습니다. */
function pairCancels(payments: Payment[], cancels: Payment[]): [Payment, Payment][] {
  if (cancels.length === 0) return [];
  const byDate = (a: Payment, b: Payment) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const waiting = [...payments].sort(byDate);
  const earlier: Payment[] = [];
  const pairs: [Payment, Payment][] = [];
  let next = 0;
  for (const cancel of [...cancels].sort(byDate)) {
    while (next < waiting.length && waiting[next]!.date <= cancel.date) earlier.push(waiting[next++]!);
    const payment = earlier.pop();
    if (payment) pairs.push([cancel, payment]);
  }
  return pairs;
}

function isCancelled(cell: string, columnName: string): boolean {
  const text = headerName(cell);
  if (/취소|환불|반품|cancel|refund/.test(text)) return !/미취소|아님|안됨|불가|가능/.test(text);
  // "취소 여부" 열에는 Y와 N으로만 적기도 합니다.
  return columnName.includes("취소") && /^(y|yes|o|true|1)$/.test(text);
}

/** 저장할 수 없는 제어 문자와 줄바꿈을 공백 하나로 바꿉니다. */
export const cleanMemo = (cell: string) => normalizeMemo(cell.replace(/[\s\p{Cc}\p{Cs}]+/gu, " "));

function shorten(memo: string): { text: string; shortened: boolean } {
  if (memo.length <= MAX_MEMO_LENGTH) return { text: memo, shortened: false };
  const letters = [...memo];
  if (letters.length <= MAX_MEMO_LENGTH) return { text: memo, shortened: false };
  return { text: normalizeMemo(letters.slice(0, MAX_MEMO_LENGTH).join("")), shortened: true };
}

// ---------------------------------------------------------------- 이미 있는 지출

/**
 * 이미 저장된 지출과 같은 줄의 `id`. 저장할 수 있는 줄(`ready`)과 취소된 원래 결제(`cancelled_original`)를 봅니다.
 * 건수로 맞추며, 저장할 수 있는 줄을 내용이 같은 것부터 모두 맞춘 뒤 남은 건수만 취소된 결제에 맞춥니다.
 * 취소된 결제는 엉뚱한 지출을 지우라고 안내하지 않도록 내용까지 같을 때만 찾습니다.
 * 나눠서 확인한 결과를 이어 붙여 같은 지출이 두 번 들어 있어도 한 번만 셉니다.
 */
export function findExisting(rows: ImportRow[], existing: ImportMatch[]): Set<string> {
  const keyOf = (item: { date: string | null; amount: number | null }) => `${item.date} ${item.amount}`;
  /** 날짜와 금액이 같은 지출의 내용별 남은 건수 */
  const counts = new Map<string, Map<string, number>>();
  for (const match of existing) {
    const byMemo = counts.get(keyOf(match)) ?? new Map<string, number>();
    counts.set(keyOf(match), byMemo.set(match.memo, match.count));
  }

  const found = new Set<string>();
  /** 내용이 같은 지출이 남아 있으면 한 건을 쓰고 `true` */
  const matchMemo = (row: ImportRow): boolean => {
    const byMemo = counts.get(keyOf(row));
    const count = byMemo?.get(row.memo) ?? 0;
    if (!byMemo || count === 0) return false;
    byMemo.set(row.memo, count - 1);
    found.add(row.id);
    return true;
  };

  const others = rows.filter((row) => row.status === "ready" && !matchMemo(row));
  const originals = rows.filter((row) => row.status === "cancelled_original");

  // 내용이 다른 줄에는 취소된 결제가 찾는 내용을 되도록 나중에 씁니다. 뒤에서부터 꺼냅니다.
  const wanted = new Set(originals.map((row) => `${keyOf(row)} ${row.memo}`));
  const memos = new Map(
    [...counts].map(([key, byMemo]) => {
      const isWanted = (memo: string) => wanted.has(`${key} ${memo}`);
      const all = [...byMemo.keys()];
      return [key, [...all.filter(isWanted), ...all.filter((memo) => !isWanted(memo))]];
    }),
  );
  for (const row of others) {
    const byMemo = counts.get(keyOf(row));
    const left = memos.get(keyOf(row));
    if (!byMemo || !left) continue;
    while (left.length > 0 && byMemo.get(left.at(-1)!) === 0) left.pop();
    const memo = left.at(-1);
    if (memo === undefined) continue;
    byMemo.set(memo, byMemo.get(memo)! - 1);
    found.add(row.id);
  }

  originals.forEach(matchMemo);
  return found;
}
