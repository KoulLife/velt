"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createExpense, deleteExpense, updateExpense } from "@/app/_expense/client";
import { Alert } from "@/app/_components/Alert";
import { formatPeriodLabel } from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import {
  EXPENSE_ERROR_MESSAGES,
  generateExpenseId,
  getYesterdayIso,
} from "@/app/_components/expenseMessages";
import { WonInput } from "@/app/_components/WonInput";
import {
  MAX_MEMO_LENGTH,
  MIN_EXPENSE_DATE,
  type CategoryOption,
  type Expense,
  type ExpenseCategoryRef,
  type ExpenseErrorCode,
  type ExpenseInput,
} from "@/shared/expense";
import { validateExpense } from "@/shared/expense-calc";
import styles from "./ExpenseDialog.module.css";

export interface ExpenseDialogProps {
  open: boolean;
  onClose: () => void;
  today: string;
  categoryOptions: CategoryOption[];
  /** 수정 모드일 때 기존 지출, 새로 적을 때는 null */
  expense?: Expense | null;
  /** 지난 기간 내역에서 새 지출을 적을 때 해당 기간 */
  pastPeriod?: { start: string; end: string } | null;
}

/** 기본 항목은 처음 저장할 때 `id`가 생기므로, 고른 항목이 풀리지 않게 이름으로 구분합니다. */
function optionKey(opt: CategoryOption): string {
  return opt.name;
}

function toCategoryRef(opt: CategoryOption): ExpenseCategoryRef {
  return opt.id ? { id: opt.id } : { name: opt.name };
}

export function ExpenseDialog(props: ExpenseDialogProps) {
  if (!props.open) return null;
  return <ExpenseDialogInner key={props.expense?.id ?? "new"} {...props} />;
}

function ExpenseDialogInner({
  onClose,
  today,
  categoryOptions,
  expense = null,
  pastPeriod = null,
}: ExpenseDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const draftIdRef = useRef<string>(expense ? expense.id : generateExpenseId());
  const hadUnavailableCreateRef = useRef<boolean>(false);
  const needsRefreshOnCloseRef = useRef<boolean>(false);

  const isPastCreate = !expense && pastPeriod !== null;
  const dateMin = isPastCreate ? pastPeriod.start : MIN_EXPENSE_DATE;
  const dateMax = isPastCreate ? pastPeriod.end : today;

  const mergedOptions = useMemo<CategoryOption[]>(() => {
    if (!expense) return categoryOptions;
    const exists = categoryOptions.some((o) => o.id === expense.category.id);
    if (exists) return categoryOptions;
    return [{ id: expense.category.id, name: expense.category.name }, ...categoryOptions];
  }, [categoryOptions, expense]);

  const defaultCatKey = useMemo(() => {
    if (expense) return expense.category.name;
    return "";
  }, [expense]);

  const [amount, setAmount] = useState<number>(expense ? expense.amount : 0);
  const [selectedCatKey, setSelectedCatKey] = useState<string>(defaultCatKey);
  const [date, setDate] = useState<string>(expense ? expense.date : isPastCreate ? "" : today);
  const [memo, setMemo] = useState<string>(expense ? expense.memo : "");
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<ExpenseErrorCode | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState(false);

  const yesterday = useMemo(() => getYesterdayIso(today), [today]);

  // Open native modal on mount, focus amount input, restore trigger focus on unmount
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    triggerRef.current = prevActive;

    if (!dialog.open) {
      dialog.showModal();
    }
    const raf = window.requestAnimationFrame(() => {
      const input = dialog.querySelector<HTMLInputElement>("#expense-amount");
      input?.focus();
    });

    return () => {
      window.cancelAnimationFrame(raf);
      if (dialog.open) {
        dialog.close();
      }
      triggerRef.current?.focus();
    };
  }, []);

  const isDirty = useMemo(() => {
    if (expense) {
      return (
        amount !== expense.amount ||
        selectedCatKey !== expense.category.name ||
        date !== expense.date ||
        memo.trim() !== expense.memo
      );
    }
    return amount > 0 || memo.trim().length > 0 || selectedCatKey !== "" || (isPastCreate && date !== "");
  }, [expense, amount, selectedCatKey, date, memo, isPastCreate]);

  function finishClose() {
    if (needsRefreshOnCloseRef.current) {
      needsRefreshOnCloseRef.current = false;
      router.refresh();
    }
    onClose();
  }

  function requestClose() {
    if (submitting) return;
    if (isDirty && !window.confirm("적던 내용이 있어요. 닫을까요?")) {
      return;
    }
    finishClose();
  }

  function clearError() {
    if (errorCode) setErrorCode(null);
    if (errorMessage) setErrorMessage(null);
  }

  async function submitExpense(keepOpen: boolean) {
    if (submitting) return;
    setErrorCode(null);
    setErrorMessage(null);
    setAddedNotice(false);

    if (amount <= 0) {
      setErrorMessage("금액을 입력해 주세요.");
      dialogRef.current?.querySelector<HTMLInputElement>("#expense-amount")?.focus();
      return;
    }

    const opt = mergedOptions.find((o) => optionKey(o) === selectedCatKey);
    if (!opt) {
      setErrorMessage("항목을 골라 주세요.");
      dialogRef.current
        ?.querySelector<HTMLInputElement>('input[name="expense-category"]')
        ?.focus();
      return;
    }

    if (isPastCreate && (!date || date < pastPeriod.start || date > pastPeriod.end)) {
      setErrorMessage("이 기간 안의 날짜를 골라 주세요.");
      dialogRef.current?.querySelector<HTMLInputElement>("#expense-date")?.focus();
      return;
    }

    const input: ExpenseInput = {
      amount,
      category: toCategoryRef(opt),
      date,
      memo: memo.trim(),
    };

    const validation = validateExpense(input, today);
    if (validation) {
      setErrorCode(validation);
      setErrorMessage(EXPENSE_ERROR_MESSAGES[validation]);
      if (validation === "future_date") {
        dialogRef.current?.querySelector<HTMLInputElement>("#expense-date")?.focus();
      }
      return;
    }

    setSubmitting(true);

    if (expense) {
      const result = await updateExpense(expense.id, input);
      setSubmitting(false);
      if (!result.ok) {
        if (result.code === "unavailable") needsRefreshOnCloseRef.current = true;
        if (result.code === "not_found") router.refresh();
        setErrorCode(result.code);
        setErrorMessage(EXPENSE_ERROR_MESSAGES[result.code]);
        return;
      }
      needsRefreshOnCloseRef.current = false;
      router.refresh();
      onClose();
      return;
    }

    // Create flow: if a previous attempt with this id got `unavailable`, also send updateExpense
    // after createExpense succeeds so any edited amount/category/date/memo is saved cleanly.
    const createResult = await createExpense(draftIdRef.current, input);
    if (!createResult.ok) {
      setSubmitting(false);
      if (createResult.code === "unavailable") {
        hadUnavailableCreateRef.current = true;
        needsRefreshOnCloseRef.current = true;
      }
      setErrorCode(createResult.code);
      setErrorMessage(EXPENSE_ERROR_MESSAGES[createResult.code]);
      return;
    }

    if (hadUnavailableCreateRef.current) {
      const updateResult = await updateExpense(draftIdRef.current, input);
      if (!updateResult.ok) {
        setSubmitting(false);
        if (updateResult.code === "unavailable") needsRefreshOnCloseRef.current = true;
        if (updateResult.code === "not_found") router.refresh();
        setErrorCode(updateResult.code);
        setErrorMessage(EXPENSE_ERROR_MESSAGES[updateResult.code]);
        return;
      }
      hadUnavailableCreateRef.current = false;
    }

    setSubmitting(false);
    needsRefreshOnCloseRef.current = false;
    router.refresh();

    if (keepOpen) {
      draftIdRef.current = generateExpenseId();
      hadUnavailableCreateRef.current = false;
      setAmount(0);
      setMemo("");
      setAddedNotice(true);
      window.requestAnimationFrame(() => {
        const inputEl = dialogRef.current?.querySelector<HTMLInputElement>("#expense-amount");
        inputEl?.focus();
      });
      return;
    }

    onClose();
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitExpense(false);
  }

  async function handleDelete() {
    if (!expense || submitting) return;
    if (!window.confirm("이 지출을 지울까요?")) return;

    setErrorCode(null);
    setErrorMessage(null);
    setSubmitting(true);
    const result = await deleteExpense(expense.id);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "unavailable") needsRefreshOnCloseRef.current = true;
      if (result.code === "not_found") router.refresh();
      setErrorCode(result.code);
      setErrorMessage(EXPENSE_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshOnCloseRef.current = false;
    router.refresh();
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="expense-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          requestClose();
        }
      }}
    >
      <div className={styles.header}>
        <h2 id="expense-dialog-title" className={styles.title}>
          {expense ? "지출 수정" : "지출 적기"}
        </h2>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label="닫기"
          onClick={requestClose}
          disabled={submitting}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <form method="post" noValidate onSubmit={handleFormSubmit} className={styles.form}>
        <div className={styles.body}>
          {errorMessage && (
            <Alert variant="danger">
              {errorMessage}
              {errorCode === "unauthorized" && (
                <Link href="/login" className={styles.inlineLink}>
                  로그인으로 이동
                </Link>
              )}
            </Alert>
          )}
          {addedNotice && (
            <Alert variant="positive">저장했어요. 다음 지출을 바로 적어 보세요.</Alert>
          )}

          {/* 1. 금액 */}
          <div className={styles.field}>
            <label htmlFor="expense-amount" className={styles.label}>
              금액
            </label>
            <WonInput
              id="expense-amount"
              size="lg"
              value={amount}
              onChange={(next) => {
                setAmount(next);
                clearError();
                if (addedNotice) setAddedNotice(false);
              }}
              disabled={submitting}
            />
          </div>

          {/* 2. 항목 */}
          <div className={styles.field}>
            <span id="expense-cat-label" className={styles.label}>
              항목
            </span>
            <div className={styles.catGrid} role="radiogroup" aria-labelledby="expense-cat-label">
              {mergedOptions.map((opt) => {
                const key = optionKey(opt);
                const id = `expense-cat-${key}`;
                return (
                  <label key={key} htmlFor={id} className={styles.catOption}>
                    <input
                      id={id}
                      type="radio"
                      name="expense-category"
                      className={styles.catRadio}
                      checked={selectedCatKey === key}
                      onChange={() => {
                        setSelectedCatKey(key);
                        clearError();
                      }}
                      disabled={submitting}
                    />
                    <span className={styles.catChip}>{opt.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 3. 날짜 */}
          <div className={styles.field}>
            <label htmlFor="expense-date" className={styles.label}>
              날짜
            </label>
            <div className={styles.dateRow}>
              <input
                id="expense-date"
                type="date"
                className={styles.dateInput}
                min={dateMin}
                max={dateMax}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  clearError();
                }}
                disabled={submitting}
              />
              {!isPastCreate && (
                <>
                  <button
                    type="button"
                    className={`${styles.quickDateBtn} ${
                      date === today ? styles.quickDateBtnActive : ""
                    }`}
                    onClick={() => {
                      setDate(today);
                      clearError();
                    }}
                    disabled={submitting}
                  >
                    오늘
                  </button>
                  <button
                    type="button"
                    className={`${styles.quickDateBtn} ${
                      date === yesterday ? styles.quickDateBtnActive : ""
                    }`}
                    onClick={() => {
                      setDate(yesterday);
                      clearError();
                    }}
                    disabled={submitting}
                  >
                    어제
                  </button>
                </>
              )}
            </div>
            {isPastCreate && (
              <p className={styles.hint}>{formatPeriodLabel(pastPeriod)} 안에서 골라 주세요.</p>
            )}
          </div>

          {/* 4. 내용 */}
          <div className={styles.field}>
            <label htmlFor="expense-memo" className={styles.label}>
              내용 (선택)
            </label>
            <input
              id="expense-memo"
              type="text"
              className={styles.memoInput}
              maxLength={MAX_MEMO_LENGTH}
              placeholder="예: 점심 김치찌개"
              value={memo}
              onChange={(e) => {
                setMemo(e.target.value);
                clearError();
              }}
              disabled={submitting}
            />
          </div>

          <p className={styles.hint}>
            고정지출은 예산에서 이미 뺐으므로 다시 적지 않아도 돼요.
          </p>
        </div>

        <div className={styles.footer}>
          {expense ? (
            <div className={styles.footerRow}>
              <Button variant="secondary" size="lg" onClick={handleDelete} disabled={submitting}>
                삭제
              </Button>
              <Button type="submit" variant="primary" size="lg" disabled={submitting}>
                {submitting ? "저장 중..." : "저장"}
              </Button>
            </div>
          ) : (
            <div className={styles.footerRow}>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => void submitExpense(true)}
                disabled={submitting}
              >
                저장하고 하나 더
              </Button>
              <Button type="submit" variant="primary" size="lg" disabled={submitting}>
                {submitting ? "저장 중..." : "저장"}
              </Button>
            </div>
          )}
        </div>
      </form>
    </dialog>
  );
}
