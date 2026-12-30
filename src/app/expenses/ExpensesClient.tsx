"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  formatMonthLabel,
  formatPeriodLabel,
  formatWon,
} from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import { ExpenseDialog } from "@/app/_components/ExpenseDialog";
import { formatExpenseDate } from "@/app/_components/expenseMessages";
import type { Expense, ExpensesView } from "@/shared/expense";
import styles from "./ExpensesClient.module.css";

type DayGroup = {
  date: string;
  total: number;
  items: Expense[];
};

export function ExpensesClient({ data }: { data: ExpensesView }) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);

  const canGoNext = data.month < data.currentMonth;

  const filterCategories = useMemo(() => {
    const list = data.usage.categories
      .filter((c): c is typeof c & { id: string } => c.id !== null)
      .map((c) => ({ id: c.id, name: c.name }));
    if (data.categoryId && !list.some((c) => c.id === data.categoryId)) {
      const fromOpt = data.categoryOptions.find((o) => o.id === data.categoryId);
      list.push({ id: data.categoryId, name: fromOpt?.name ?? "선택한 항목" });
    }
    return list;
  }, [data.usage.categories, data.categoryId, data.categoryOptions]);

  const selectedCategory = useMemo(
    () => (data.categoryId ? filterCategories.find((c) => c.id === data.categoryId) ?? null : null),
    [data.categoryId, filterCategories],
  );

  const filteredTotal = useMemo(
    () => data.expenses.reduce((sum, item) => sum + item.amount, 0),
    [data.expenses],
  );

  const dayGroups = useMemo<DayGroup[]>(() => {
    const groups: DayGroup[] = [];
    for (const item of data.expenses) {
      const last = groups[groups.length - 1];
      if (last && last.date === item.date) {
        last.items.push(item);
        last.total += item.amount;
      } else {
        groups.push({ date: item.date, total: item.amount, items: [item] });
      }
    }
    return groups;
  }, [data.expenses]);

  function buildUrl(targetMonth: string, targetCategoryId: string | null): string {
    const params = new URLSearchParams();
    params.set("month", targetMonth);
    if (targetCategoryId) params.set("category", targetCategoryId);
    return `/expenses?${params.toString()}`;
  }

  function openCreate() {
    setEditingExpense(null);
    setDialogOpen(true);
  }

  function openEdit(expense: Expense) {
    setEditingExpense(expense);
    setDialogOpen(true);
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.topRow}>
        <div className={styles.monthBar}>
          <button
            type="button"
            className={styles.monthNavBtn}
            aria-label="이전 달"
            onClick={() => router.push(buildUrl(data.previousMonth, data.categoryId))}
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
            <h1 className={styles.monthTitle}>{formatMonthLabel(data.month)} 지출</h1>
            <p className={styles.periodText}>{formatPeriodLabel(data.period)}</p>
          </div>

          <button
            type="button"
            className={styles.monthNavBtn}
            aria-label="다음 달"
            disabled={!canGoNext}
            onClick={() => router.push(buildUrl(data.nextMonth, data.categoryId))}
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

        <div className={styles.topActions}>
          <Link href="/expenses/import" className={styles.csvLink}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            CSV 올리기
          </Link>

          <Button variant="primary" size="md" onClick={openCreate}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            지출 적기
          </Button>
        </div>
      </div>

      {/* 항목 필터 칩 */}
      <nav className={styles.chipRow} aria-label="항목 거르기">
        <Link
          href={buildUrl(data.month, null)}
          className={`${styles.chip} ${data.categoryId === null ? styles.chipActive : ""}`}
          aria-current={data.categoryId === null ? "true" : undefined}
        >
          전체
        </Link>
        {filterCategories.map((cat) => (
          <Link
            key={cat.id}
            href={buildUrl(data.month, cat.id)}
            className={`${styles.chip} ${data.categoryId === cat.id ? styles.chipActive : ""}`}
            aria-current={data.categoryId === cat.id ? "true" : undefined}
          >
            {cat.name}
          </Link>
        ))}
      </nav>

      {/* 합계 요약 */}
      <div className={styles.summaryStrip}>
        <span className={styles.summaryLabel}>
          {selectedCategory
            ? `${selectedCategory.name} 합계 (${data.expenses.length}건)`
            : `총 지출 (${data.expenses.length}건)`}
        </span>
        <span className={styles.summaryAmount}>{formatWon(filteredTotal)}</span>
      </div>

      {/* 날짜별 지출 목록 */}
      {dayGroups.length === 0 ? (
        <section className={styles.emptyCard} aria-labelledby="empty-expenses-title">
          <h2 id="empty-expenses-title" className={styles.emptyTitle}>
            {selectedCategory
              ? `${selectedCategory.name}에 기록한 지출이 없어요`
              : "이 달에 기록한 지출이 없어요"}
          </h2>
          <p className={styles.emptyDesc}>쓴 돈을 적으면 날짜별로 정리해 보여드려요.</p>
          <Button variant="primary" size="md" onClick={openCreate}>
            지출 적기
          </Button>
        </section>
      ) : (
        <div className={styles.groupList}>
          {dayGroups.map((group) => (
            <section
              key={group.date}
              className={styles.dayCard}
              aria-label={`${formatExpenseDate(group.date)} 지출`}
            >
              <div className={styles.dayHeader}>
                <h2 className={styles.dayTitle}>{formatExpenseDate(group.date)}</h2>
                <span className={styles.dayTotal}>{formatWon(group.total)}</span>
              </div>

              <ul className={styles.expenseList}>
                {group.items.map((item) => (
                  <li key={item.id} className={styles.expenseItem}>
                    <button
                      type="button"
                      className={styles.expenseBtn}
                      onClick={() => openEdit(item)}
                    >
                      <span className={styles.expenseLeft}>
                        <span className={styles.expenseMemo}>
                          {item.memo || item.category.name}
                        </span>
                        <span className={styles.expenseCat}>{item.category.name}</span>
                      </span>
                      <span className={styles.expenseAmount}>{formatWon(item.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <ExpenseDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        today={data.today}
        categoryOptions={data.categoryOptions}
        expense={editingExpense}
        pastPeriod={!editingExpense && data.month < data.currentMonth ? data.period : null}
      />
    </div>
  );
}
