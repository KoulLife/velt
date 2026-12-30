"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/app/_components/Alert";
import { formatSignedWon } from "@/app/_components/assetMessages";
import {
  formatMonthLabel,
  formatPeriodLabel,
  formatWon,
} from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import { ExpenseDialog } from "@/app/_components/ExpenseDialog";
import { formatExpenseDate } from "@/app/_components/expenseMessages";
import { SpendingTrendCard } from "@/app/_components/SpendingTrendCard";
import type { AssetSummary } from "@/shared/asset";
import type { CategoryUsage, Expense, HomeView } from "@/shared/expense";
import styles from "./page.module.css";

function getBarPercent(spent: number, budget: number | null): number {
  if (budget === null) return spent > 0 ? 100 : 0;
  if (budget <= 0) return spent > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((spent / budget) * 100)));
}

function isCategoryOver(cat: CategoryUsage): boolean {
  return cat.remaining < 0;
}

export function HomeDashboard({
  data,
  assetSummary,
}: {
  data: HomeView;
  assetSummary: AssetSummary;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);

  const hasBudget = data.budgetSource !== "default";
  const overCategories = data.usage.categories.filter(isCategoryOver);
  const totalBarPct = getBarPercent(data.usage.spentTotal, data.usage.budgetTotal);
  const isTotalOver = hasBudget && data.usage.remaining < 0;

  function openCreate() {
    setEditingExpense(null);
    setDialogOpen(true);
  }

  function openEdit(expense: Expense) {
    setEditingExpense(expense);
    setDialogOpen(true);
  }

  return (
    <>
      <div className={styles.headerRow}>
        <div className={styles.headerText}>
          <p className={styles.period}>
            {formatMonthLabel(data.month)} · {formatPeriodLabel(data.period)}
          </p>
          <h1 className={styles.title}>이번 달 현황</h1>
        </div>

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

      {data.budgetSource === "copied" && (
        <Alert variant="info">
          저장해 둔 예산을 가져왔어요. 이번 달에 맞게 확인하고 저장해 주세요.
          <Link href="/budget" className={styles.inlineLink}>
            예산 확인
          </Link>
        </Alert>
      )}

      <div className={styles.grid}>
        <div className={styles.leftCol}>
          {/* 1. 히어로: 이번 달 더 쓸 수 있는 돈 (또는 예산 미설정 시 쓴 돈) */}
          <section
            className={`${styles.heroCard} ${styles.areaHero} ${
              isTotalOver ? styles.heroCardDanger : ""
            }`}
            aria-labelledby="home-hero-label"
          >
          {hasBudget ? (
            <>
              <div>
                <div className={styles.heroTop}>
                  <span id="home-hero-label" className={styles.heroLabel}>
                    이번 달 더 쓸 수 있는 돈
                  </span>
                  <span className={`${styles.pill} ${styles.pillAccent}`}>
                    {data.daysLeft}일 남음
                    {data.dailyAvailable !== null && ` · 하루 ${formatWon(data.dailyAvailable)}`}
                  </span>
                </div>

                <p
                  className={`${styles.heroAmount} ${
                    isTotalOver ? styles.heroAmountDanger : ""
                  }`}
                >
                  {formatWon(data.usage.remaining)}
                </p>

                <p className={styles.heroSub}>
                  {isTotalOver
                    ? `예산 ${formatWon(data.usage.budgetTotal)}보다 ${formatWon(
                        Math.abs(data.usage.remaining),
                      )} 더 썼어요.`
                    : `예산 ${formatWon(data.usage.budgetTotal)} 중 ${formatWon(
                        data.usage.spentTotal,
                      )}을 썼어요.`}
                </p>
              </div>

              <div className={styles.meterWrap}>
                <div
                  className={styles.track}
                  role="progressbar"
                  aria-label={`전체 예산 ${formatWon(data.usage.budgetTotal)} 중 ${formatWon(
                    data.usage.spentTotal,
                  )} 사용${isTotalOver ? ", 예산 초과" : ""}`}
                  aria-valuenow={totalBarPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`${styles.fill} ${isTotalOver ? styles.fillDanger : ""}`}
                    style={{ width: `${totalBarPct}%` }}
                  />
                </div>
                <div className={styles.meterLabels}>
                  <span>사용 {formatWon(data.usage.spentTotal)}</span>
                  <span>예산 {formatWon(data.usage.budgetTotal)}</span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className={styles.heroTop}>
                  <span id="home-hero-label" className={styles.heroLabel}>
                    이번 달 쓴 돈
                  </span>
                  <span className={styles.pill}>{data.daysLeft}일 남음</span>
                </div>
                <p className={styles.heroAmount}>{formatWon(data.usage.spentTotal)}</p>
                <p className={styles.heroSub}>
                  아직 이번 달 예산을 만들지 않았어요. 예산을 정하면 더 쓸 수 있는 돈을 바로 볼 수
                  있어요.
                </p>
              </div>

              <div className={styles.heroActions}>
                <Link href="/budget" className={styles.secondaryLink}>
                  예산 만들기
                </Link>
              </div>
            </>
          )}
        </section>

        {/* 2. 초과 항목 안내 */}
        {overCategories.length > 0 && (
          <div className={styles.areaOver}>
            <Alert variant="danger" role="status">
              {overCategories.length === 1 ? (
                <>
                  <strong>{overCategories[0]?.name}</strong> 예산을{" "}
                  {formatWon(Math.abs(overCategories[0]?.remaining ?? 0))} 넘겼어요.
                </>
              ) : (
                <>
                  {overCategories
                    .map((c) => `${c.name} ${formatWon(Math.abs(c.remaining))}`)
                    .join(", ")}{" "}
                  예산을 넘겼어요.
                </>
              )}
            </Alert>
          </div>
        )}

          {/* 3. 쓴 돈의 흐름 (PC 왼쪽 열, 모바일 항목별 사용량 다음) */}
          <SpendingTrendCard
            trend={data.trend}
            period={data.period}
            previousMonth={data.previousMonth}
            className={styles.areaTrend}
          />
        </div>

        <div className={styles.rightCol}>
          {/* 3. 항목별 사용량 */}
          <section
            className={`${styles.card} ${styles.areaUsage}`}
            aria-labelledby="home-usage-title"
          >
          <div className={styles.cardHeader}>
            <h2 id="home-usage-title" className={styles.cardTitle}>
              항목별 사용량
            </h2>
            <Link href="/budget" className={styles.textLink}>
              예산 설정
            </Link>
          </div>

          {data.usage.categories.length === 0 ? (
            <p className={styles.emptyText}>표시할 항목이 없어요.</p>
          ) : (
            <div className={styles.usageList}>
              {data.usage.categories.map((cat, idx) => {
                const over = isCategoryOver(cat);
                const pct = getBarPercent(cat.spent, cat.budget);
                const barLabel =
                  cat.budget === null
                    ? `${cat.name}: 예산 없음, ${formatWon(cat.spent)} 사용`
                    : `${cat.name}: 예산 ${formatWon(cat.budget)} 중 ${formatWon(cat.spent)} 사용${
                        over ? `, ${formatWon(Math.abs(cat.remaining))} 초과` : ""
                      }`;

                return (
                  <div key={cat.id ?? `usage-${idx}-${cat.name}`} className={styles.usageItem}>
                    <div className={styles.usageTop}>
                      <span className={styles.usageNameWrap}>
                        <span className={styles.usageName}>{cat.name}</span>
                        {cat.budget === null && <span className={styles.pill}>예산 없음</span>}
                        {over && (
                          <span className={`${styles.pill} ${styles.pillDanger}`}>
                            <svg
                              width="12"
                              height="12"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                              <line x1="12" y1="9" x2="12" y2="13" />
                              <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                            초과
                          </span>
                        )}
                      </span>

                      <span
                        className={`${styles.usageAmounts} ${
                          over ? styles.usageAmountsDanger : ""
                        }`}
                      >
                        <strong>{formatWon(cat.spent)}</strong>
                        {cat.budget !== null ? ` / ${formatWon(cat.budget)}` : ""}
                      </span>
                    </div>

                    <div
                      className={styles.track}
                      role="progressbar"
                      aria-label={barLabel}
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className={`${styles.fill} ${over ? styles.fillDanger : ""}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className={`${styles.usageSub} ${over ? styles.usageSubDanger : ""}`}>
                      <span>
                        {cat.budget === null
                          ? "예산이 없는 항목이에요"
                          : over
                            ? `${formatWon(Math.abs(cat.remaining))} 초과`
                            : `${formatWon(cat.remaining)} 남음`}
                      </span>
                      {cat.budget !== null && cat.budget > 0 && (
                        <span>{Math.round((cat.spent / cat.budget) * 100)}%</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

          {/* 4. 아직 배정하지 않은 돈 */}
          {hasBudget && (
            <section
              className={`${styles.card} ${styles.areaUnalloc}`}
              aria-labelledby="home-unalloc-title"
            >
              <div className={styles.cardHeader}>
                <h2 id="home-unalloc-title" className={styles.cardTitle}>
                  아직 배정하지 않은 돈
                </h2>
                <Link href="/budget" className={styles.textLink}>
                  배정하기
                </Link>
              </div>
              <p
                className={`${styles.unallocAmount} ${
                  data.unallocated < 0 ? styles.unallocDanger : ""
                }`}
              >
                {formatWon(data.unallocated)}
              </p>
              <p className={styles.unallocDesc}>
                {data.unallocated < 0
                  ? `생활비보다 ${formatWon(Math.abs(data.unallocated))} 넘게 배정했어요.`
                  : "더 쓸 수 있는 돈에는 포함되지 않아요."}
              </p>
            </section>
          )}

          {/* 5. 순자산 요약 카드 (휴대폰에서 최근 지출 앞) */}
          <section
            className={`${styles.card} ${styles.areaNetWorth}`}
            aria-labelledby="home-networth-title"
          >
            <div className={styles.cardHeader}>
              <h2 id="home-networth-title" className={styles.cardTitle}>
                순자산
              </h2>
              <Link href="/assets" className={styles.textLink}>
                {assetSummary.netWorth === null ? "자산 적기" : "자세히 보기"}
              </Link>
            </div>

            {assetSummary.netWorth === null ? (
              <p className={styles.emptyText}>
                자산을 적으면 순자산과 지난달 말보다 달라진 금액을 한눈에 볼 수 있어요.
              </p>
            ) : (
              <>
                <p className={styles.unallocAmount}>{formatWon(assetSummary.netWorth)}</p>
                {assetSummary.change && (
                  <p
                    className={`${styles.netWorthChange} ${
                      assetSummary.change.total > 0 ? styles.netWorthPositive : ""
                    }`}
                  >
                    {assetSummary.change.total > 0
                      ? `지난달 말보다 ${formatSignedWon(assetSummary.change.total)} 늘었어요`
                      : assetSummary.change.total < 0
                        ? `지난달 말보다 ${formatSignedWon(assetSummary.change.total)} 줄었어요`
                        : "지난달 말과 같아요"}
                  </p>
                )}
              </>
            )}
          </section>

          {/* 6. 최근 지출 5건 (PC 오른쪽 열, 모바일 맨 아래) */}
          <section
            className={`${styles.card} ${styles.areaRecent}`}
            aria-labelledby="home-recent-title"
          >
            <div className={styles.cardHeader}>
              <h2 id="home-recent-title" className={styles.cardTitle}>
                최근 지출
              </h2>
              <Link href="/expenses" className={styles.textLink}>
                전체 내역
              </Link>
            </div>

            {data.recent.length === 0 ? (
              <p className={styles.emptyText}>아직 이번 달에 적은 지출이 없어요.</p>
            ) : (
              <ul className={styles.recentList}>
                {data.recent.map((item) => (
                  <li key={item.id} className={styles.recentItem}>
                    <button
                      type="button"
                      className={styles.recentBtn}
                      onClick={() => openEdit(item)}
                    >
                      <span className={styles.recentLeft}>
                        <span className={styles.recentTitle}>
                          {item.memo || item.category.name}
                        </span>
                        <span className={styles.recentMeta}>
                          {item.category.name} · {formatExpenseDate(item.date)}
                        </span>
                      </span>
                      <span className={styles.recentAmount}>{formatWon(item.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <ExpenseDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        today={data.today}
        categoryOptions={data.categoryOptions}
        expense={editingExpense}
      />
    </>
  );
}
