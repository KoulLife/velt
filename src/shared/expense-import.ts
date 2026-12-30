import type { Expense, ExpenseErrorCode, ExpenseInput } from "./expense";

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5_000;
/** 한 번에 확인하거나 저장하는 건수 */
export const IMPORT_BATCH_SIZE = 1_000;

export type ImportFileError = "empty" | "too_large" | "too_many_rows" | "excel" | "unreadable";

/** 파일을 칸으로 나눈 결과. 줄마다 칸 수가 다를 수 있습니다. */
export type ImportTable = {
  rows: string[][];
  /** 머리글 줄의 위치. 못 찾았으면 `null` */
  headerIndex: number | null;
};

export type ImportTableResult =
  | { ok: true; table: ImportTable }
  | { ok: false; error: ImportFileError };

/** 각 값이 몇 번째 칸에 있는지. 없으면 `null` */
export type ImportColumns = {
  date: number | null;
  amount: number | null;
  memo: number | null;
  /** 취소 여부 */
  status: number | null;
};

export type ImportOptions = {
  headerIndex: number | null;
  columns: ImportColumns;
  /** 출금을 음수로 적은 파일이면 `true` */
  negativeIsExpense: boolean;
};

export type ImportSkipReason =
  | "zero"
  | "deposit"
  | "bad_date"
  | "bad_amount"
  | "future_date"
  | "too_old";

export type ImportRow = {
  /** 파일을 읽을 때 한 번 만들고, 다시 보낼 때도 그대로 씁니다. */
  id: string;
  /** 파일에서 몇 번째 줄인지. 1부터 */
  line: number;
  /** 읽지 못했으면 원래 글자를 보여주기 위해 `null`로 둡니다. */
  date: string | null;
  amount: number | null;
  /** 100자까지 줄인 내용 */
  memo: string;
  memoShortened: boolean;
  /** 화면에 보여줄 원래 글자 */
  raw: { date: string; amount: string };
} & (
  | { status: "ready" }
  /** 짝이 되는 원래 결제의 `id`. 없으면 `null` */
  | { status: "cancelled"; originalId: string | null }
  /** 뒤에 나온 취소와 짝이 된 원래 결제 */
  | { status: "cancelled_original" }
  | { status: "skipped"; reason: ImportSkipReason }
);

export type ImportCheckRow = Pick<ExpenseInput, "date" | "amount" | "memo">;

/** 이미 저장된 지출. 날짜와 금액이 같은 것만 옵니다. */
export type ImportMatch = Pick<Expense, "date" | "amount" | "memo"> & { count: number };

export type ImportCategoryHint = { memo: string; category: { id: string; name: string } };

export type ImportCheckResult =
  | { ok: true; existing: ImportMatch[]; hints: ImportCategoryHint[] }
  | { ok: false; code: ExpenseErrorCode };

export type ImportItem = ExpenseInput & { id: string };

export type ImportSaveResult =
  /** 이미 저장했거나 지운 `id`는 세지 않습니다. */
  { ok: true; saved: number } | { ok: false; code: ExpenseErrorCode };
