"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { saveBudget } from "@/app/_budget/client";
import { Alert } from "@/app/_components/Alert";
import {
  BUDGET_ERROR_MESSAGES,
  formatMonthLabel,
  formatPeriodLabel,
  formatWon,
} from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import { WonInput } from "@/app/_components/WonInput";
import {
  MAX_LINES,
  MAX_NAME_LENGTH,
  type BudgetErrorCode,
  type BudgetInput,
  type BudgetView,
} from "@/shared/budget";
import { summarize, validateBudget } from "@/shared/budget-calc";
import styles from "./BudgetEditor.module.css";

type FixedRow = { key: string; name: string; amount: number };
type CategoryRow = { key: string; id: string | null; name: string; amount: number };

const UNSAVED_CONFIRM_MESSAGE = "저장하지 않은 변경 사항이 있어요. 저장하지 않고 이동할까요?";
const MOBILE_STACK_THRESHOLD = 10_000_000;

function addOneMonth(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isInteger(y) || !Number.isInteger(m)) return ym;
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

function createInitialFixed(view: BudgetView): FixedRow[] {
  return view.fixedCosts.map((item, idx) => ({
    key: `fixed-${idx}-${item.name}`,
    name: item.name,
    amount: item.amount,
  }));
}

function createInitialCategories(view: BudgetView): CategoryRow[] {
  return view.categories.map((item, idx) => ({
    key: item.id ?? `cat-${idx}-${item.name}`,
    id: item.id,
    name: item.name,
    amount: item.amount,
  }));
}

function serializeDraft(input: BudgetInput): string {
  return JSON.stringify(input);
}

export interface BudgetEditorProps {
  initialView: BudgetView;
}

export function BudgetEditor({ initialView }: BudgetEditorProps) {
  const router = useRouter();
  const [view, setView] = useState<BudgetView>(initialView);
  const [startDay, setStartDay] = useState<number>(initialView.startDay);
  const [income, setIncome] = useState<number>(initialView.income);
  const [fixedCosts, setFixedCosts] = useState<FixedRow[]>(() => createInitialFixed(initialView));
  const [saving, setSaving] = useState<number>(initialView.saving);
  const [categories, setCategories] = useState<CategoryRow[]>(() =>
    createInitialCategories(initialView),
  );

  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<BudgetErrorCode | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [shiftedCurrentMonth, setShiftedCurrentMonth] = useState<string | null>(null);

  const nextKeyRef = useRef(1);
  const guardPushedRef = useRef(false);
  const allowNextPopRef = useRef(false);
  const fixedInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const catInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const addFixedBtnRef = useRef<HTMLButtonElement | null>(null);
  const addCatBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<{ group: "fixed" | "cat"; key: string | "ADD" } | null>(null);

  const currentInput: BudgetInput = useMemo(
    () => ({
      startDay,
      income,
      fixedCosts: fixedCosts.map((row) => ({ name: row.name.trim(), amount: row.amount })),
      saving,
      categories: categories.map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        name: row.name.trim(),
        amount: row.amount,
      })),
    }),
    [startDay, income, fixedCosts, saving, categories],
  );

  const baselineSerialized = useMemo(
    () =>
      serializeDraft({
        startDay: view.startDay,
        income: view.income,
        fixedCosts: view.fixedCosts.map((row) => ({ name: row.name.trim(), amount: row.amount })),
        saving: view.saving,
        categories: view.categories.map((row) => ({
          ...(row.id ? { id: row.id } : {}),
          name: row.name.trim(),
          amount: row.amount,
        })),
      }),
    [view],
  );

  const isDirty = view.editable && serializeDraft(currentInput) !== baselineSerialized;
  const summary = useMemo(() => summarize(currentInput), [currentInput]);

  const maxAllowedMonth = addOneMonth(view.currentMonth);
  const canGoNext = view.month < maxAllowedMonth;

  // Apply pending focus after add/delete renders
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.key === "ADD") {
      const btn = target.group === "fixed" ? addFixedBtnRef.current : addCatBtnRef.current;
      btn?.focus();
      return;
    }
    const map = target.group === "fixed" ? fixedInputRefs.current : catInputRefs.current;
    map.get(target.key)?.focus();
  }, [fixedCosts, categories]);

  // Warn before closing tab, clicking in-app links, or pressing browser Back when dirty
  useEffect(() => {
    if (!isDirty) return;

    if (!guardPushedRef.current) {
      window.history.pushState({ budgetGuard: true }, "", window.location.href);
      guardPushedRef.current = true;
    }

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    function handleDocumentClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      if (!window.confirm(UNSAVED_CONFIRM_MESSAGE)) {
        event.preventDefault();
        event.stopPropagation();
      } else {
        guardPushedRef.current = false;
      }
    }

    function handlePopState() {
      if (allowNextPopRef.current) {
        allowNextPopRef.current = false;
        return;
      }
      if (!window.confirm(UNSAVED_CONFIRM_MESSAGE)) {
        window.history.pushState({ budgetGuard: true }, "", window.location.href);
      } else {
        guardPushedRef.current = false;
        allowNextPopRef.current = true;
        window.setTimeout(() => {
          window.history.back();
        }, 0);
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleDocumentClick, true);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleDocumentClick, true);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [isDirty]);

  function clearFeedback() {
    if (saveError) setSaveError(null);
    if (savedNotice) setSavedNotice(false);
    if (shiftedCurrentMonth) setShiftedCurrentMonth(null);
  }

  function navigateMonth(targetMonth: string) {
    if (isDirty && !window.confirm(UNSAVED_CONFIRM_MESSAGE)) return;
    guardPushedRef.current = false;
    router.push(`/budget?month=${targetMonth}`);
  }

  function handleAddFixed() {
    if (!view.editable || fixedCosts.length >= MAX_LINES) return;
    clearFeedback();
    const key = `fixed-new-${nextKeyRef.current++}`;
    pendingFocusRef.current = { group: "fixed", key };
    setFixedCosts((prev) => [...prev, { key, name: "", amount: 0 }]);
  }

  function handleRemoveFixed(index: number) {
    if (!view.editable) return;
    clearFeedback();
    setFixedCosts((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      const focusItem = next[index] ?? next[index - 1];
      pendingFocusRef.current = { group: "fixed", key: focusItem ? focusItem.key : "ADD" };
      return next;
    });
  }

  function handleAddCategory() {
    if (!view.editable || categories.length >= MAX_LINES) return;
    clearFeedback();
    const key = `cat-new-${nextKeyRef.current++}`;
    pendingFocusRef.current = { group: "cat", key };
    setCategories((prev) => [...prev, { key, id: null, name: "", amount: 0 }]);
  }

  function handleRemoveCategory(index: number) {
    if (!view.editable) return;
    clearFeedback();
    setCategories((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      const focusItem = next[index] ?? next[index - 1];
      pendingFocusRef.current = { group: "cat", key: focusItem ? focusItem.key : "ADD" };
      return next;
    });
  }

  async function handleSave() {
    if (!view.editable || submitting) return;
    setSaveError(null);
    setSavedNotice(false);
    setShiftedCurrentMonth(null);

    const validationCode = validateBudget(currentInput);
    if (validationCode) {
      setSaveError(validationCode);
      return;
    }

    setSubmitting(true);
    const prevCurrentMonth = view.currentMonth;
    const result = await saveBudget(view.month, currentInput);
    setSubmitting(false);

    if (!result.ok) {
      setSaveError(result.code);
      return;
    }

    guardPushedRef.current = false;
    setView(result.view);
    setStartDay(result.view.startDay);
    setIncome(result.view.income);
    setFixedCosts(createInitialFixed(result.view));
    setSaving(result.view.saving);
    setCategories(createInitialCategories(result.view));
    setSavedNotice(true);
    if (result.view.currentMonth !== prevCurrentMonth) {
      setShiftedCurrentMonth(result.view.currentMonth);
    } else {
      router.refresh();
    }
  }

  const renderFeedback = () => (
    <>
      {saveError && (
        <Alert variant="danger">
          {BUDGET_ERROR_MESSAGES[saveError]}
          {saveError === "unauthorized" && (
            <Link href="/login" className={styles.inlineLink}>
              로그인으로 이동
            </Link>
          )}
        </Alert>
      )}
      {savedNotice && (
        <Alert variant="positive">
          {shiftedCurrentMonth ? (
            <>
              저장했어요. 시작일이 바뀌어 이번 달이 {formatMonthLabel(shiftedCurrentMonth)}로
              바뀌었어요({formatMonthLabel(view.month)} 기간: {formatPeriodLabel(view.period)}).
              <Link href={`/budget?month=${shiftedCurrentMonth}`} className={styles.inlineLink}>
                {formatMonthLabel(shiftedCurrentMonth)} 예산으로 이동
              </Link>
            </>
          ) : (
            "저장했어요."
          )}
        </Alert>
      )}
    </>
  );

  return (
    <div className={styles.wrapper}>
      {/* 달 이동 & 기간 헤더 */}
      <div className={styles.monthBar}>
        <button
          type="button"
          className={styles.monthNavBtn}
          onClick={() => navigateMonth(view.previousMonth)}
          aria-label="이전 달"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <div className={styles.monthCenter}>
          <h1 className={styles.monthTitle}>{formatMonthLabel(view.month)} 예산</h1>
          <p className={styles.periodText}>{formatPeriodLabel(view.period)}</p>
        </div>

        <button
          type="button"
          className={styles.monthNavBtn}
          onClick={() => navigateMonth(view.nextMonth)}
          disabled={!canGoNext}
          aria-label="다음 달"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      {/* 안내 배너 */}
      {!view.editable && (
        <Alert variant="info">지난달 예산은 볼 수만 있어요. 이번 달과 다음 달만 고칠 수 있어요.</Alert>
      )}
      {view.editable && view.source === "copied" && (
        <Alert variant="info">
          {view.month === view.currentMonth
            ? "저장해 둔 예산을 가져왔어요. 이번 달에 맞게 확인하고 저장해 주세요."
            : "저장해 둔 예산을 가져왔어요. 이 달에 맞게 확인하고 저장해 주세요."}
        </Alert>
      )}

      {renderFeedback()}

      <div className={styles.layout}>
        <div className={styles.mainCol}>
          {/* 1. 시작일과 기간 */}
          <section className={styles.card} aria-labelledby="sec-start-day">
            <div className={styles.cardHeader}>
              <h2 id="sec-start-day" className={styles.cardTitle}>
                시작일과 기간
              </h2>
              <span className={styles.cardTotal}>{formatPeriodLabel(view.period)}</span>
            </div>

            <div className={styles.startDayRow}>
              <label htmlFor="budget-start-day" className={styles.startDayLabel}>
                한 달 시작일
              </label>
              <select
                id="budget-start-day"
                className={styles.select}
                value={startDay}
                onChange={(e) => {
                  clearFeedback();
                  setStartDay(Number(e.target.value));
                }}
                disabled={!view.editable || submitting}
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                  <option key={day} value={day}>
                    매월 {day}일
                  </option>
                ))}
              </select>
            </div>

            {startDay !== view.startDay && (
              <p className={styles.helperText}>
                시작일을 바꾸면 저장한 뒤 새 기간으로 다시 계산돼요.
              </p>
            )}
          </section>

          {/* 2. 수입 */}
          <section className={styles.card} aria-labelledby="sec-income">
            <div className={styles.cardHeader}>
              <label htmlFor="budget-income" id="sec-income" className={styles.cardTitle}>
                수입
              </label>
            </div>
            <WonInput
              id="budget-income"
              size="lg"
              value={income}
              onChange={(next) => {
                clearFeedback();
                setIncome(next);
              }}
              disabled={!view.editable || submitting}
            />
          </section>

          {/* 3. 고정지출 */}
          <section className={styles.card} aria-labelledby="sec-fixed">
            <div className={styles.cardHeader}>
              <h2 id="sec-fixed" className={styles.cardTitle}>
                고정지출
              </h2>
              <span className={styles.cardTotal}>합계 {formatWon(summary.fixedTotal)}</span>
            </div>

            <p className={styles.helperText}>
              고정지출과 저축은 여기서 한 번만 빼요. 고정지출은 지출 내역에 다시 적지 않아도 돼요.
            </p>

            <div className={styles.lineList}>
              {fixedCosts.map((row, index) => (
                <div
                  key={row.key}
                  className={`${styles.lineRow} ${
                    row.amount >= MOBILE_STACK_THRESHOLD ? styles.lineRowStacked : ""
                  }`}
                >
                  <input
                    ref={(el) => {
                      if (el) fixedInputRefs.current.set(row.key, el);
                      else fixedInputRefs.current.delete(row.key);
                    }}
                    type="text"
                    className={`${styles.nameInput} ${styles.lineName}`}
                    value={row.name}
                    maxLength={MAX_NAME_LENGTH}
                    placeholder="고정지출 이름"
                    aria-label={`고정지출 ${index + 1} 이름`}
                    onChange={(e) => {
                      clearFeedback();
                      const val = e.target.value;
                      setFixedCosts((prev) =>
                        prev.map((item, i) => (i === index ? { ...item, name: val } : item)),
                      );
                    }}
                    disabled={!view.editable || submitting}
                  />
                  <div className={styles.lineAmount}>
                    <WonInput
                      value={row.amount}
                      aria-label={`${row.name.trim() || `고정지출 ${index + 1}`} 금액`}
                      onChange={(next) => {
                        clearFeedback();
                        setFixedCosts((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, amount: next } : item)),
                        );
                      }}
                      disabled={!view.editable || submitting}
                    />
                  </div>
                  <button
                    type="button"
                    className={`${styles.deleteBtn} ${styles.lineDelete}`}
                    aria-label={`${row.name.trim() || `고정지출 ${index + 1}`} 삭제`}
                    onClick={() => handleRemoveFixed(index)}
                    disabled={!view.editable || submitting}
                  >
                    <svg
                      width="18"
                      height="18"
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
              ))}
            </div>

            {view.editable && (
              <div>
                <Button
                  ref={addFixedBtnRef}
                  variant="secondary"
                  size="sm"
                  onClick={handleAddFixed}
                  disabled={submitting || fixedCosts.length >= MAX_LINES}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  고정지출 추가 ({fixedCosts.length}/{MAX_LINES})
                </Button>
              </div>
            )}
          </section>

          {/* 4. 저축 */}
          <section className={styles.card} aria-labelledby="sec-saving">
            <div className={styles.cardHeader}>
              <label htmlFor="budget-saving" id="sec-saving" className={styles.cardTitle}>
                저축
              </label>
            </div>
            <WonInput
              id="budget-saving"
              size="lg"
              value={saving}
              onChange={(next) => {
                clearFeedback();
                setSaving(next);
              }}
              disabled={!view.editable || submitting}
            />
          </section>

          {/* 5. 생활비 */}
          <section
            className={`${styles.summaryCard} ${summary.living < 0 ? styles.summaryCardDanger : ""}`}
            aria-labelledby="sec-living"
          >
            <span id="sec-living" className={styles.summaryLabel}>
              생활비
            </span>
            <p
              className={`${styles.summaryAmount} ${
                summary.living < 0 ? styles.summaryAmountDanger : ""
              }`}
            >
              {formatWon(summary.living)}
            </p>
            <p className={styles.summarySub}>
              수입 {formatWon(income)} − 고정지출 {formatWon(summary.fixedTotal)} − 저축{" "}
              {formatWon(saving)}
            </p>
            {summary.living < 0 && (
              <Alert variant="danger" role="status">
                수입보다 고정지출과 저축이 {formatWon(Math.abs(summary.living))} 많아요. 이대로도
                저장할 수 있어요.
              </Alert>
            )}
          </section>

          {/* 6. 항목별 예산 */}
          <section className={styles.card} aria-labelledby="sec-categories">
            <div className={styles.cardHeader}>
              <h2 id="sec-categories" className={styles.cardTitle}>
                항목별 예산
              </h2>
              <span className={styles.cardTotal}>합계 {formatWon(summary.allocated)}</span>
            </div>

            <div className={styles.lineList}>
              {categories.map((row, index) => (
                <div
                  key={row.key}
                  className={`${styles.lineRow} ${
                    row.amount >= MOBILE_STACK_THRESHOLD ? styles.lineRowStacked : ""
                  }`}
                >
                  <input
                    ref={(el) => {
                      if (el) catInputRefs.current.set(row.key, el);
                      else catInputRefs.current.delete(row.key);
                    }}
                    type="text"
                    className={`${styles.nameInput} ${styles.lineName}`}
                    value={row.name}
                    maxLength={MAX_NAME_LENGTH}
                    placeholder="지출 항목 이름"
                    aria-label={`지출 항목 ${index + 1} 이름`}
                    onChange={(e) => {
                      clearFeedback();
                      const val = e.target.value;
                      setCategories((prev) =>
                        prev.map((item, i) => (i === index ? { ...item, name: val } : item)),
                      );
                    }}
                    disabled={!view.editable || submitting}
                  />
                  <div className={styles.lineAmount}>
                    <WonInput
                      value={row.amount}
                      aria-label={`${row.name.trim() || `지출 항목 ${index + 1}`} 예산`}
                      onChange={(next) => {
                        clearFeedback();
                        setCategories((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, amount: next } : item)),
                        );
                      }}
                      disabled={!view.editable || submitting}
                    />
                  </div>
                  <button
                    type="button"
                    className={`${styles.deleteBtn} ${styles.lineDelete}`}
                    aria-label={`${row.name.trim() || `지출 항목 ${index + 1}`} 삭제`}
                    onClick={() => handleRemoveCategory(index)}
                    disabled={!view.editable || submitting}
                  >
                    <svg
                      width="18"
                      height="18"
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
              ))}
            </div>

            {view.editable && (
              <div>
                <Button
                  ref={addCatBtnRef}
                  variant="secondary"
                  size="sm"
                  onClick={handleAddCategory}
                  disabled={submitting || categories.length >= MAX_LINES}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  항목 추가 ({categories.length}/{MAX_LINES})
                </Button>
              </div>
            )}
          </section>

          {/* 7. 아직 배정하지 않은 돈 */}
          <section
            className={`${styles.summaryCard} ${
              summary.unallocated < 0 ? styles.summaryCardDanger : ""
            }`}
            aria-labelledby="sec-unallocated"
          >
            <span id="sec-unallocated" className={styles.summaryLabel}>
              아직 배정하지 않은 돈
            </span>
            <p
              className={`${styles.summaryAmount} ${
                summary.unallocated < 0 ? styles.summaryAmountDanger : ""
              }`}
            >
              {formatWon(summary.unallocated)}
            </p>
            <p className={styles.summarySub}>
              생활비 {formatWon(summary.living)} − 항목별 예산 {formatWon(summary.allocated)}
            </p>
            {summary.unallocated < 0 && (
              <Alert variant="danger" role="status">
                생활비보다 {formatWon(Math.abs(summary.unallocated))} 넘게 배정했어요. 이대로도
                저장할 수 있어요.
              </Alert>
            )}
            {summary.unallocated === 0 && summary.living > 0 && (
              <p className={styles.helperText}>생활비를 빠짐없이 배정했어요.</p>
            )}
          </section>
        </div>

        {/* PC 우측 고정 요약 & 저장 */}
        <aside className={styles.sideCol} aria-label="예산 요약 및 저장">
          <div className={styles.card}>
            <div className={styles.sideRow}>
              <span className={styles.summaryLabel}>생활비</span>
              <span
                className={`${styles.sideAmount} ${
                  summary.living < 0 ? styles.sideAmountDanger : ""
                }`}
              >
                {formatWon(summary.living)}
              </span>
              {summary.living < 0 && (
                <span className={styles.sideWarn}>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  {formatWon(Math.abs(summary.living))} 초과
                </span>
              )}
            </div>

            <div className={styles.sideRow}>
              <span className={styles.summaryLabel}>아직 배정하지 않은 돈</span>
              <span
                className={`${styles.sideAmount} ${
                  summary.unallocated < 0 ? styles.sideAmountDanger : ""
                }`}
              >
                {formatWon(summary.unallocated)}
              </span>
              {summary.unallocated < 0 && (
                <span className={styles.sideWarn}>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  {formatWon(Math.abs(summary.unallocated))} 초과
                </span>
              )}
            </div>

            {renderFeedback()}

            {view.editable ? (
              <Button size="lg" fullWidth onClick={handleSave} disabled={submitting}>
                {submitting ? "저장하는 중..." : "저장"}
              </Button>
            ) : (
              <p className={styles.helperText}>지난달 예산은 보기 전용이에요.</p>
            )}
          </div>
        </aside>
      </div>

      {/* 휴대폰 하단 고정 바 */}
      <div className={styles.mobileBarWrap}>
        {(saveError || savedNotice) && (
          <div className={styles.mobileFeedback}>{renderFeedback()}</div>
        )}
        <div className={styles.mobileBar}>
          <div className={styles.mobileBarInfo}>
            <span className={styles.mobileBarLabel}>
              {summary.unallocated < 0 ? "예산 초과" : "아직 배정하지 않은 돈"}
            </span>
            <span
              className={`${styles.mobileBarValue} ${
                summary.unallocated < 0 ? styles.mobileBarValueDanger : ""
              }`}
            >
              {summary.unallocated < 0
                ? `${formatWon(Math.abs(summary.unallocated))} 초과`
                : formatWon(summary.unallocated)}
            </span>
          </div>

          {view.editable && (
            <Button
              size="md"
              className={styles.mobileBarBtn}
              onClick={handleSave}
              disabled={submitting}
            >
              {submitting ? "저장 중..." : "저장"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
