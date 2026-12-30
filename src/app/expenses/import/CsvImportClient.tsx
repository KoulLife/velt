"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { checkImport, importExpenses } from "@/app/_expense/client";
import { Alert } from "@/app/_components/Alert";
import { formatWon } from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import {
  EXPENSE_ERROR_MESSAGES,
  generateExpenseId,
} from "@/app/_components/expenseMessages";
import type { CategoryOption, ExpenseCategoryRef, ExpenseErrorCode } from "@/shared/expense";
import {
  IMPORT_BATCH_SIZE,
  MAX_IMPORT_FILE_BYTES,
  type ImportCheckRow,
  type ImportFileError,
  type ImportItem,
  type ImportMatch,
  type ImportOptions,
  type ImportRow,
  type ImportSkipReason,
  type ImportTable,
} from "@/shared/expense-import";
import {
  classifyRows,
  findExisting,
  guessColumns,
  isMostlyNegative,
  readImportFile,
} from "@/shared/expense-import-calc";
import styles from "./CsvImportClient.module.css";

type Step = "pick" | "columns" | "review" | "done";
type StatusFilter = "all" | "ready" | "existing" | "cancelled" | "ignored" | "unreadable";

const PAGE_SIZE = 50;
const UNSAVED_LEAVE_MSG = "아직 저장하지 않은 CSV 내역이 있어요. 나가면 작업 내용이 사라져요. 나갈까요?";

const FILE_ERROR_MESSAGES: Record<ImportFileError, string> = {
  excel: "엑셀에서 CSV로 저장한 뒤 올려 주세요.",
  empty: "비어 있는 파일이에요. 내역이 들어 있는 CSV 파일을 골라 주세요.",
  too_large: "파일이 너무 커요. 5MB 이하 파일만 올릴 수 있어요.",
  too_many_rows: "줄이 너무 많아요. 데이터 5,000줄 이하로 나눠서 올려 주세요.",
  unreadable: "파일을 읽을 수 없어요. CSV 또는 탭으로 나눈 텍스트 파일인지 확인해 주세요.",
};

const SKIP_REASON_MESSAGES: Record<ImportSkipReason, string> = {
  zero: "0원 내역이에요.",
  deposit: "입금 내역이에요.",
  bad_date: "날짜를 읽을 수 없어요.",
  bad_amount: "금액을 읽을 수 없어요.",
  future_date: "오늘 이후의 미래 날짜예요.",
  too_old: "2000년 이전 날짜예요.",
};

function optionKey(opt: CategoryOption): string {
  return opt.id ? `id:${opt.id}` : `name:${opt.name}`;
}

function toCategoryRef(opt: CategoryOption): ExpenseCategoryRef {
  return opt.id ? { id: opt.id } : { name: opt.name };
}

function rowCategoryStatus(row: ImportRow, existingIds: Set<string>): Exclude<StatusFilter, "all"> {
  if (row.status === "ready") {
    return existingIds.has(row.id) ? "existing" : "ready";
  }
  if (row.status === "cancelled" || row.status === "cancelled_original") {
    return "cancelled";
  }
  if (row.reason === "zero" || row.reason === "deposit") {
    return "ignored";
  }
  return "unreadable";
}

function statusLabel(row: ImportRow, kind: Exclude<StatusFilter, "all">, isSaved: boolean): string {
  if (isSaved) return "저장됨";
  if (row.status === "cancelled_original") return "취소된 결제";
  switch (kind) {
    case "ready":
      return "새 지출";
    case "existing":
      return "이미 있음";
    case "cancelled":
      return "취소";
    case "ignored":
      return "저장 안 함";
    case "unreadable":
      return "읽을 수 없음";
  }
}

function isSelectable(row: ImportRow, existingIds: Set<string>, savedRowIds: Set<string>): boolean {
  if (savedRowIds.has(row.id)) return false;
  if (row.status === "cancelled_original" && existingIds.has(row.id)) return false;
  return (
    (row.status === "ready" || row.status === "cancelled_original") &&
    row.date !== null &&
    row.amount !== null &&
    row.amount > 0
  );
}

export interface CsvImportClientProps {
  today: string;
  categoryOptions: CategoryOption[];
}

export function CsvImportClient({ today, categoryOptions }: CsvImportClientProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<Step>("pick");
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState<string>("");
  const [fileError, setFileError] = useState<string | null>(null);

  // Step 2 state
  const [table, setTable] = useState<ImportTable | null>(null);
  const [options, setOptions] = useState<ImportOptions | null>(null);
  const [checkedOptionsKey, setCheckedOptionsKey] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkProgress, setCheckProgress] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<ExpenseErrorCode | null>(null);

  // Step 3 state
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [existingIds, setExistingIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [catMap, setCatMap] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState<number>(1);
  const [bulkCatKey, setBulkCatKey] = useState<string>("");
  const [missingRowId, setMissingRowId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewErrorCode, setReviewErrorCode] = useState<ExpenseErrorCode | null>(null);

  // Batched save & retry lock state
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<string | null>(null);
  const [pendingItems, setPendingItems] = useState<ImportItem[] | null>(null);
  const [savedRowIds, setSavedRowIds] = useState<Set<string>>(new Set());
  const [savedSoFar, setSavedSoFar] = useState<number>(0);
  const [savedAmountSoFar, setSavedAmountSoFar] = useState<number>(0);

  const retryLocked = pendingItems !== null;
  const hasSavedAny = savedRowIds.size > 0;
  const hasUnsavedWork = step === "columns" || step === "review";

  useEffect(() => {
    if (!hasUnsavedWork) return;

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    function handleDocClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      if (anchor.getAttribute("target") === "_blank") return;
      if (!window.confirm(UNSAVED_LEAVE_MSG)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleDocClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleDocClick, true);
    };
  }, [hasUnsavedWork]);

  async function processFile(file: File) {
    setFileError(null);
    setCheckError(null);
    if (file.size === 0) {
      setFileError(FILE_ERROR_MESSAGES.empty);
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setFileError(FILE_ERROR_MESSAGES.too_large);
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = readImportFile(bytes);
    if (!result.ok) {
      setFileError(FILE_ERROR_MESSAGES[result.error]);
      return;
    }

    const guessed = guessColumns(result.table);
    setFileName(file.name);
    setTable(result.table);
    setOptions(guessed);
    setCheckedOptionsKey(null);
    setRows([]);
    setPendingItems(null);
    setSavedRowIds(new Set());
    setSavedSoFar(0);
    setSavedAmountSoFar(0);
    setStep("columns");
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void processFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  const maxColumns = useMemo(() => {
    if (!table) return 0;
    let max = 0;
    const limit = Math.min(table.rows.length, 30);
    for (let i = 0; i < limit; i++) {
      const len = table.rows[i]?.length ?? 0;
      if (len > max) max = len;
    }
    return max;
  }, [table]);

  const columnLabels = useMemo(() => {
    if (!table || !options) return [];
    const headerRow = options.headerIndex !== null ? table.rows[options.headerIndex] : null;
    return Array.from({ length: maxColumns }, (_, idx) => {
      const raw = headerRow?.[idx]?.trim();
      return raw ? `${idx + 1}열 · ${raw}` : `${idx + 1}열`;
    });
  }, [table, options, maxColumns]);

  const dataRows = useMemo(() => {
    if (!table || !options) return [];
    const start = options.headerIndex !== null ? options.headerIndex + 1 : 0;
    return table.rows.slice(start).filter((r) => r.length > 0);
  }, [table, options]);

  const previewRows = useMemo(() => dataRows.slice(0, 5), [dataRows]);

  async function handleProceedToReview() {
    if (!table || !options || checking) return;
    if (options.columns.date === null || options.columns.amount === null) return;

    const currentKey = JSON.stringify(options);
    if (checkedOptionsKey === currentKey && rows.length > 0) {
      setStep("review");
      return;
    }

    setChecking(true);
    setCheckError(null);
    setCheckProgress("파일 내용을 분류하고 있어요...");

    const classified = classifyRows(table, options, today, generateExpenseId);

    // Send ONLY { date, amount, memo } for ready & cancelled_original in batches of 1,000
    const checkTargets: ImportCheckRow[] = [];
    for (const r of classified) {
      if (
        (r.status === "ready" || r.status === "cancelled_original") &&
        r.date !== null &&
        r.amount !== null
      ) {
        checkTargets.push({ date: r.date, amount: r.amount, memo: r.memo });
      }
    }

    const allExisting: ImportMatch[] = [];
    const hintByMemo = new Map<string, string>();

    for (let offset = 0; offset < checkTargets.length; offset += IMPORT_BATCH_SIZE) {
      const batch = checkTargets.slice(offset, offset + IMPORT_BATCH_SIZE);
      setCheckProgress(
        `이미 저장된 내역 확인 중... (${Math.min(offset + batch.length, checkTargets.length).toLocaleString("ko-KR")} / ${checkTargets.length.toLocaleString("ko-KR")})`,
      );
      const res = await checkImport(batch);
      if (!res.ok) {
        setChecking(false);
        setCheckProgress(null);
        setCheckError(res.code);
        return;
      }
      allExisting.push(...res.existing);
      for (const hint of res.hints) {
        const matchOpt = categoryOptions.find((o) => o.id === hint.category.id);
        if (matchOpt) {
          hintByMemo.set(hint.memo, optionKey(matchOpt));
        }
      }
    }

    const existingSet = findExisting(classified, allExisting);
    const initSelected = new Set<string>();
    const initCats: Record<string, string> = {};

    for (const r of classified) {
      if (r.status === "ready" && !existingSet.has(r.id)) {
        initSelected.add(r.id);
      }
      if (r.memo && hintByMemo.has(r.memo)) {
        const key = hintByMemo.get(r.memo);
        if (key) initCats[r.id] = key;
      }
    }

    setRows(classified);
    setExistingIds(existingSet);
    setSelectedIds(initSelected);
    setCatMap(initCats);
    setCheckedOptionsKey(currentKey);
    setFilter("all");
    setPage(1);
    setMissingRowId(null);
    setReviewError(null);
    setReviewErrorCode(null);
    setPendingItems(null);
    setSavedRowIds(new Set());
    setSavedSoFar(0);
    setSavedAmountSoFar(0);
    setChecking(false);
    setCheckProgress(null);
    setStep("review");
  }

  const statusCounts = useMemo(() => {
    const counts = { all: rows.length, ready: 0, existing: 0, cancelled: 0, ignored: 0, unreadable: 0 };
    for (const r of rows) {
      counts[rowCategoryStatus(r, existingIds)]++;
    }
    return counts;
  }, [rows, existingIds]);

  const hasShortenedMemo = useMemo(() => rows.some((r) => r.memoShortened), [rows]);
  const hasUnpairedCancel = useMemo(
    () => rows.some((r) => r.status === "cancelled" && r.originalId === null),
    [rows],
  );
  const existingCancelledCount = useMemo(
    () => rows.filter((r) => r.status === "cancelled_original" && existingIds.has(r.id)).length,
    [rows, existingIds],
  );

  const { selectedCount, selectedTotal } = useMemo(() => {
    let count = 0;
    let total = 0;
    for (const r of rows) {
      if (selectedIds.has(r.id) && !savedRowIds.has(r.id) && r.amount !== null) {
        count++;
        total += r.amount;
      }
    }
    return { selectedCount: count, selectedTotal: total };
  }, [rows, selectedIds, savedRowIds]);

  const filteredRows = useMemo(() => {
    if (filter === "all") return rows;
    return rows.filter((r) => rowCategoryStatus(r, existingIds) === filter);
  }, [rows, existingIds, filter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage],
  );

  function toggleRow(id: string) {
    if (retryLocked || saving || savedRowIds.has(id)) return;
    setReviewError(null);
    setReviewErrorCode(null);
    setMissingRowId(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleRowCategoryChange(row: ImportRow, nextKey: string) {
    if (retryLocked || saving || savedRowIds.has(row.id)) return;
    setReviewError(null);
    setReviewErrorCode(null);
    if (missingRowId === row.id) setMissingRowId(null);
    setCatMap((prev) => {
      const next = { ...prev, [row.id]: nextKey };
      if (nextKey && row.memo) {
        for (const other of rows) {
          if (
            other.id !== row.id &&
            !savedRowIds.has(other.id) &&
            other.memo === row.memo &&
            !next[other.id]
          ) {
            next[other.id] = nextKey;
          }
        }
      }
      return next;
    });
  }

  function handleBulkApply(onlyEmpty: boolean) {
    if (retryLocked || saving || !bulkCatKey) return;
    setReviewError(null);
    setMissingRowId(null);
    setCatMap((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        if (!selectedIds.has(r.id) || savedRowIds.has(r.id)) continue;
        if (onlyEmpty && next[r.id]) continue;
        next[r.id] = bulkCatKey;
      }
      return next;
    });
  }

  async function runSaveBatches(itemsToSend: ImportItem[], initialSaved: number, initialAmount: number) {
    setSaving(true);
    setReviewError(null);
    setReviewErrorCode(null);

    let doneCount = initialSaved;
    let doneAmount = initialAmount;
    const newlySavedIds: string[] = [];
    const grandTotal = initialSaved + itemsToSend.length;

    for (let offset = 0; offset < itemsToSend.length; offset += IMPORT_BATCH_SIZE) {
      const batch = itemsToSend.slice(offset, offset + IMPORT_BATCH_SIZE);
      setSaveProgress(
        `저장하는 중... (${Math.min(doneCount + batch.length, grandTotal).toLocaleString("ko-KR")} / ${grandTotal.toLocaleString("ko-KR")}건)`,
      );

      const res = await importExpenses(batch);
      if (!res.ok) {
        const remaining = itemsToSend.slice(offset);
        if (newlySavedIds.length > 0) {
          setSavedRowIds((prev) => {
            const next = new Set(prev);
            for (const id of newlySavedIds) next.add(id);
            return next;
          });
        }
        setSavedSoFar(doneCount);
        setSavedAmountSoFar(doneAmount);
        setSaving(false);
        setSaveProgress(null);
        setReviewErrorCode(res.code);

        const shouldLock = res.code === "unavailable" || res.code === "unauthorized";
        setPendingItems(shouldLock ? remaining : null);
        setReviewError(
          doneCount > 0
            ? `${doneCount.toLocaleString("ko-KR")}건은 저장됐고, 나머지 ${remaining.length.toLocaleString("ko-KR")}건을 저장하지 못했어요. ${EXPENSE_ERROR_MESSAGES[res.code]}`
            : EXPENSE_ERROR_MESSAGES[res.code],
        );
        return;
      }

      doneCount += batch.length;
      doneAmount += batch.reduce((s, item) => s + item.amount, 0);
      for (const item of batch) newlySavedIds.push(item.id);
    }

    if (newlySavedIds.length > 0) {
      setSavedRowIds((prev) => {
        const next = new Set(prev);
        for (const id of newlySavedIds) next.add(id);
        return next;
      });
    }
    setPendingItems(null);
    setSavedSoFar(doneCount);
    setSavedAmountSoFar(doneAmount);
    setSaving(false);
    setSaveProgress(null);
    setStep("done");
    router.refresh();
  }

  async function handleSaveClick() {
    if (saving) return;

    if (pendingItems) {
      await runSaveBatches(pendingItems, savedSoFar, savedAmountSoFar);
      return;
    }

    const optByKey = new Map(categoryOptions.map((o) => [optionKey(o), o]));
    const items: ImportItem[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || !selectedIds.has(r.id) || savedRowIds.has(r.id)) continue;
      if (r.date === null || r.amount === null) continue;

      const key = catMap[r.id];
      const opt = key ? optByKey.get(key) : undefined;
      if (!opt) {
        setFilter("all");
        const targetPage = Math.floor(i / PAGE_SIZE) + 1;
        setPage(targetPage);
        setMissingRowId(r.id);
        setReviewError(`${r.line}번째 줄의 항목이 비어 있어요. 항목을 골라 주세요.`);
        window.requestAnimationFrame(() => {
          const sel = document.getElementById(`row-cat-${r.id}`);
          sel?.scrollIntoView({ behavior: "instant", block: "center" });
          sel?.focus();
        });
        return;
      }

      items.push({
        id: r.id,
        amount: r.amount,
        category: toCategoryRef(opt),
        date: r.date,
        memo: r.memo,
      });
    }

    if (items.length === 0) return;
    await runSaveBatches(items, savedSoFar, savedAmountSoFar);
  }

  function resetToPick() {
    setStep("pick");
    setFileName("");
    setFileError(null);
    setTable(null);
    setOptions(null);
    setCheckedOptionsKey(null);
    setRows([]);
    setPendingItems(null);
    setSavedRowIds(new Set());
    setSavedSoFar(0);
    setSavedAmountSoFar(0);
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.header}>
        <h1 className={styles.title}>CSV로 지출 올리기</h1>
        <Link href="/expenses" className={styles.backLink}>
          지출 내역으로
        </Link>
      </div>

      <ol className={styles.steps} aria-label="진행 단계">
        <li className={`${styles.stepItem} ${step === "pick" ? styles.stepActive : ""}`}>
          1. 파일 고르기
        </li>
        <li className={`${styles.stepItem} ${step === "columns" ? styles.stepActive : ""}`}>
          2. 열 맞추기
        </li>
        <li
          className={`${styles.stepItem} ${
            step === "review" || step === "done" ? styles.stepActive : ""
          }`}
        >
          3. 확인하고 저장
        </li>
      </ol>

      {/* ====================================================================
          STEP 1: 파일 고르기
          ==================================================================== */}
      {step === "pick" && (
        <section className={styles.card} aria-label="CSV 파일 고르기">
          {fileError && <Alert variant="danger">{fileError}</Alert>}

          <div
            className={`${styles.dropzone} ${dragging ? styles.dropzoneActive : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <h2 className={styles.dropTitle}>이용내역 CSV 파일을 올려 주세요</h2>
            <p className={styles.dropDesc}>
              CSV 또는 탭으로 나눈 텍스트 파일(5MB, 5,000줄 이하)을 브라우저 안에서만 읽어요.
              카드번호 같은 다른 열은 서버로 보내지 않아요.
            </p>
            <input
              ref={fileInputRef}
              id="csv-file-input"
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              className={styles.srOnly}
              onChange={handleFileChange}
            />
            <Button
              variant="primary"
              size="lg"
              onClick={() => fileInputRef.current?.click()}
            >
              파일 고르기
            </Button>
            {table && options && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => setStep("columns")}
              >
                올렸던 파일로 돌아가기 ({fileName})
              </Button>
            )}
          </div>
        </section>
      )}

      {/* ====================================================================
          STEP 2: 열 맞추기
          ==================================================================== */}
      {step === "columns" && table && options && (
        <section className={styles.card} aria-label="열 맞추기">
          <div className={styles.header}>
            <strong style={{ overflowWrap: "anywhere" }}>{fileName}</strong>
            <span className={styles.badge}>데이터 {dataRows.length.toLocaleString("ko-KR")}건</span>
          </div>

          {options.headerIndex === null && (
            <Alert variant="warning">
              머리글 줄을 자동으로 찾지 못했어요. 머리글 줄과 날짜·금액 열을 직접 골라 주세요.
            </Alert>
          )}

          {checkError && (
            <Alert variant="danger">
              {EXPENSE_ERROR_MESSAGES[checkError]}
              {checkError === "unauthorized" && (
                <a
                  href="/login"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.inlineLink}
                >
                  새 탭에서 로그인하기
                </a>
              )}
            </Alert>
          )}

          <div className={styles.field}>
            <label htmlFor="col-header-row" className={styles.label}>
              머리글 줄
            </label>
            <select
              id="col-header-row"
              className={styles.select}
              value={options.headerIndex === null ? "" : String(options.headerIndex)}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Number(e.target.value);
                setOptions(guessColumns({ ...table, headerIndex: v }));
              }}
              disabled={checking}
            >
              <option value="">머리글 없음 (1줄부터 바로 데이터)</option>
              {table.rows.slice(0, 30).map((r, idx) => (
                <option key={idx} value={idx}>
                  {idx + 1}번째 줄: {r.slice(0, 4).join(" / ").slice(0, 60)}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label htmlFor="col-date" className={styles.label}>
                날짜 열 (필수)
              </label>
              <select
                id="col-date"
                className={styles.select}
                value={options.columns.date === null ? "" : String(options.columns.date)}
                onChange={(e) => {
                  const v = e.target.value === "" ? null : Number(e.target.value);
                  setOptions((prev) =>
                    prev ? { ...prev, columns: { ...prev.columns, date: v } } : prev,
                  );
                }}
                disabled={checking}
              >
                <option value="">열 선택</option>
                {columnLabels.map((lbl, idx) => (
                  <option key={idx} value={idx}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label htmlFor="col-amount" className={styles.label}>
                금액 열 (필수)
              </label>
              <select
                id="col-amount"
                className={styles.select}
                value={options.columns.amount === null ? "" : String(options.columns.amount)}
                onChange={(e) => {
                  const v = e.target.value === "" ? null : Number(e.target.value);
                  setOptions((prev) =>
                    prev
                      ? {
                          ...prev,
                          columns: { ...prev.columns, amount: v },
                          negativeIsExpense: isMostlyNegative(table, prev.headerIndex, v),
                        }
                      : prev,
                  );
                }}
                disabled={checking}
              >
                <option value="">열 선택</option>
                {columnLabels.map((lbl, idx) => (
                  <option key={idx} value={idx}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label htmlFor="col-memo" className={styles.label}>
                내용 열 (선택)
              </label>
              <select
                id="col-memo"
                className={styles.select}
                value={options.columns.memo === null ? "" : String(options.columns.memo)}
                onChange={(e) => {
                  const v = e.target.value === "" ? null : Number(e.target.value);
                  setOptions((prev) =>
                    prev ? { ...prev, columns: { ...prev.columns, memo: v } } : prev,
                  );
                }}
                disabled={checking}
              >
                <option value="">없음</option>
                {columnLabels.map((lbl, idx) => (
                  <option key={idx} value={idx}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label htmlFor="col-status" className={styles.label}>
                취소 여부 열 (선택)
              </label>
              <select
                id="col-status"
                className={styles.select}
                value={options.columns.status === null ? "" : String(options.columns.status)}
                onChange={(e) => {
                  const v = e.target.value === "" ? null : Number(e.target.value);
                  setOptions((prev) =>
                    prev ? { ...prev, columns: { ...prev.columns, status: v } } : prev,
                  );
                }}
                disabled={checking}
              >
                <option value="">없음</option>
                {columnLabels.map((lbl, idx) => (
                  <option key={idx} value={idx}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={options.negativeIsExpense}
              onChange={(e) =>
                setOptions((prev) =>
                  prev ? { ...prev, negativeIsExpense: e.target.checked } : prev,
                )
              }
              disabled={checking}
            />
            <span>출금이 음수(-)로 적힌 파일이에요 (부호 바꿔 읽기)</span>
          </label>

          {/* 미리보기 5줄 */}
          <div className={styles.previewWrap}>
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th>날짜</th>
                  <th>금액</th>
                  <th>내용</th>
                  {options.columns.status !== null && <th>상태</th>}
                </tr>
              </thead>
              <tbody>
                {previewRows.map((r, idx) => (
                  <tr key={idx}>
                    <td>{options.columns.date !== null ? (r[options.columns.date] ?? "") : "—"}</td>
                    <td>
                      {options.columns.amount !== null ? (r[options.columns.amount] ?? "") : "—"}
                    </td>
                    <td>{options.columns.memo !== null ? (r[options.columns.memo] ?? "") : "—"}</td>
                    {options.columns.status !== null && (
                      <td>{r[options.columns.status] ?? ""}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {checkProgress && <Alert variant="info">{checkProgress}</Alert>}

          <div className={styles.actionsRow}>
            <Button variant="secondary" onClick={() => setStep("pick")} disabled={checking}>
              다른 파일 고르기
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleProceedToReview()}
              disabled={
                checking || options.columns.date === null || options.columns.amount === null
              }
            >
              {checking ? "확인하는 중..." : "다음: 내역 확인"}
            </Button>
          </div>
        </section>
      )}

      {/* ====================================================================
          STEP 3: 확인하고 저장
          ==================================================================== */}
      {step === "review" && (
        <>
          <section className={styles.card} aria-label="불러온 내역 확인">
            <div className={styles.actionsRow}>
              <strong style={{ overflowWrap: "anywhere" }}>{fileName}</strong>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStep("columns")}
                disabled={saving || retryLocked || hasSavedAny}
              >
                열 다시 맞추기
              </Button>
            </div>

            {reviewError && (
              <Alert variant="danger">
                {reviewError}
                {reviewErrorCode === "unauthorized" && (
                  <a
                    href="/login"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.inlineLink}
                  >
                    새 탭에서 로그인하기
                  </a>
                )}
              </Alert>
            )}

            {saveProgress && <Alert variant="info">{saveProgress}</Alert>}

            {existingCancelledCount > 0 && (
              <Alert variant="warning">
                이미 저장한 지출 {existingCancelledCount.toLocaleString("ko-KR")}건이 취소됐어요. 지출 내역에서 지워 주세요.
              </Alert>
            )}

            {statusCounts.ready === 0 && selectedCount === 0 && !reviewError && (
              <Alert variant="info">
                새로 저장할 지출이 없어요. 이미 저장된 내역이나 제외된 줄만 있어요.
              </Alert>
            )}

            {hasShortenedMemo && (
              <Alert variant="info">100자를 넘는 내용은 앞 100자까지만 저장해요.</Alert>
            )}

            {hasUnpairedCancel && (
              <Alert variant="info">
                짝이 되는 원래 결제가 없는 취소 내역이 있어요. 원래 지출을 직접 고쳐 주세요.
              </Alert>
            )}

            {/* 상태별 필터 칩 */}
            <div className={styles.chipRow} role="group" aria-label="상태별 보기">
              {(
                [
                  ["all", "전체"],
                  ["ready", "새 지출"],
                  ["existing", "이미 있음"],
                  ["cancelled", "취소"],
                  ["ignored", "저장 안 함"],
                  ["unreadable", "읽을 수 없음"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.chip} ${filter === key ? styles.chipActive : ""}`}
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    setPage(1);
                  }}
                >
                  {label} ({statusCounts[key].toLocaleString("ko-KR")})
                </button>
              ))}
            </div>

            {/* 한꺼번에 항목 고르기 */}
            <div className={styles.bulkBar}>
              <label htmlFor="bulk-cat-select" className={styles.label}>
                한꺼번에 항목 고르기
              </label>
              <select
                id="bulk-cat-select"
                className={styles.bulkSelect}
                value={bulkCatKey}
                onChange={(e) => setBulkCatKey(e.target.value)}
                disabled={saving || retryLocked}
              >
                <option value="">항목 선택</option>
                {categoryOptions.map((opt) => (
                  <option key={optionKey(opt)} value={optionKey(opt)}>
                    {opt.name}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleBulkApply(true)}
                disabled={saving || retryLocked || !bulkCatKey}
              >
                빈 줄에 채우기
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleBulkApply(false)}
                disabled={saving || retryLocked || !bulkCatKey}
              >
                선택 전체 적용
              </Button>
            </div>

            {/* 페이지 단위 내역 목록 (5,000줄에서도 빠름) */}
            <ul className={styles.rowList}>
              {visibleRows.map((row) => {
                const kind = rowCategoryStatus(row, existingIds);
                const isSaved = savedRowIds.has(row.id);
                const isExistingCancelled =
                  row.status === "cancelled_original" && existingIds.has(row.id);
                const selectable = isSelectable(row, existingIds, savedRowIds);
                const checked = selectedIds.has(row.id) && !isSaved;
                const isMissing = missingRowId === row.id;

                return (
                  <li key={row.id} className={styles.rowItem}>
                    <input
                      type="checkbox"
                      className={styles.checkbox}
                      checked={checked}
                      disabled={!selectable || saving || retryLocked}
                      aria-label={`${row.line}번째 줄 ${row.memo || "내역"} 선택`}
                      onChange={() => toggleRow(row.id)}
                    />

                    <div className={styles.rowMain}>
                      <div className={styles.rowTop}>
                        <span className={styles.rowMemo}>
                          {row.memo || "(내용 없음)"}
                        </span>
                        <span className={styles.rowAmount}>
                          {row.amount !== null ? formatWon(row.amount) : row.raw.amount || "—"}
                        </span>
                      </div>

                      <div className={styles.rowMeta}>
                        <span
                          className={`${styles.badge} ${
                            isSaved
                              ? styles.badgeSaved
                              : isExistingCancelled
                                ? styles.badgeWarning
                                : kind === "ready"
                                  ? styles.badgeReady
                                  : kind === "unreadable"
                                    ? styles.badgeDanger
                                    : ""
                          }`}
                        >
                          {statusLabel(row, kind, isSaved)}
                        </span>
                        <span>{row.line}줄</span>
                        <span>{row.date ?? (row.raw.date || "날짜 없음")}</span>
                      </div>

                      {isExistingCancelled && (
                        <p className={styles.rowReason}>
                          이미 저장한 지출이 취소됐어요. 지출 내역에서 지워 주세요.
                        </p>
                      )}

                      {row.status === "skipped" && (
                        <p
                          className={`${styles.rowReason} ${
                            kind === "unreadable" ? styles.rowReasonDanger : ""
                          }`}
                        >
                          {SKIP_REASON_MESSAGES[row.reason]}
                          {kind === "unreadable" &&
                            ` (원본: 날짜 "${row.raw.date}", 금액 "${row.raw.amount}")`}
                        </p>
                      )}

                      {row.status === "cancelled" && row.originalId === null && (
                        <p className={styles.rowReason}>
                          짝이 되는 결제가 없어요. 원래 지출을 직접 고쳐 주세요.
                        </p>
                      )}
                    </div>

                    <div className={styles.rowCatWrap}>
                      {(selectable || isSaved) && (
                        <select
                          id={`row-cat-${row.id}`}
                          className={`${styles.rowCatSelect} ${
                            isMissing ? styles.selectHighlight : ""
                          }`}
                          aria-label={`${row.line}번째 줄 항목`}
                          value={catMap[row.id] ?? ""}
                          onChange={(e) => handleRowCategoryChange(row, e.target.value)}
                          disabled={isSaved || saving || retryLocked}
                        >
                          <option value="">항목 선택</option>
                          {categoryOptions.map((opt) => (
                            <option key={optionKey(opt)} value={optionKey(opt)}>
                              {opt.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {totalPages > 1 && (
              <div className={styles.pager}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  이전
                </Button>
                <span>
                  {safePage} / {totalPages} 페이지
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  다음
                </Button>
              </div>
            )}
          </section>

          {/* 하단 고정 요약 & 저장 바 */}
          <div className={styles.stickyBar}>
            <div className={styles.stickyInner}>
              <div className={styles.stickySummary}>
                <span className={styles.stickyLabel}>
                  선택 {selectedCount.toLocaleString("ko-KR")}건
                </span>
                <span className={styles.stickyValue}>{formatWon(selectedTotal)}</span>
              </div>

              <Button
                variant="primary"
                size="lg"
                onClick={() => void handleSaveClick()}
                disabled={saving || (!retryLocked && selectedCount === 0)}
              >
                {saving
                  ? "저장 중..."
                  : retryLocked
                    ? `남은 ${pendingItems.length.toLocaleString("ko-KR")}건 다시 시도`
                    : `${selectedCount.toLocaleString("ko-KR")}건 저장`}
              </Button>
            </div>
          </div>
        </>
      )}

      {/* ====================================================================
          STEP 4: 완료
          ==================================================================== */}
      {step === "done" && (
        <section className={styles.doneCard} aria-labelledby="csv-done-title">
          <h2 id="csv-done-title" className={styles.dropTitle}>
            {savedSoFar.toLocaleString("ko-KR")}건을 저장했어요
          </h2>
          <p className={styles.doneAmount}>{formatWon(savedAmountSoFar)}</p>
          <p className={styles.dropDesc}>
            저장한 내역은 지출 내역과 홈 대시보드에 바로 반영됐어요.
          </p>
          <div className={styles.doneActions}>
            <Link href="/expenses" className={styles.primaryLink}>
              지출 내역 보기
            </Link>
            <Button variant="secondary" size="md" onClick={resetToPick}>
              다른 파일 올리기
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
