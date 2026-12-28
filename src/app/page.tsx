import Link from "next/link";
import { requireUser } from "@/app/_auth/session";
import { loadBudget } from "@/app/_budget/data";
import { Alert } from "@/app/_components/Alert";
import { AppShell } from "@/app/_components/AppShell";
import {
  formatMonthLabel,
  formatPeriodLabel,
  formatWon,
} from "@/app/_components/budgetMessages";
import { summarize } from "@/shared/budget-calc";
import styles from "./page.module.css";

export default async function HomePage() {
  await requireUser();
  const budget = await loadBudget();
  const summary = summarize(budget);

  return (
    <AppShell activePath="/">
      <div className={styles.headerRow}>
        <div className={styles.headerText}>
          <p className={styles.period}>
            {formatMonthLabel(budget.month)} · {formatPeriodLabel(budget.period)}
          </p>
          <h1 className={styles.title}>이번 달 예산</h1>
        </div>

        {budget.source !== "default" && (
          <Link href="/budget" className={styles.secondaryLink}>
            예산 수정
          </Link>
        )}
      </div>

      {budget.source === "default" ? (
        <section className={styles.emptyCard} aria-labelledby="empty-budget-title">
          <div className={styles.iconWrap} aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="7" y1="9" x2="17" y2="9" />
              <line x1="7" y1="13" x2="13" y2="13" />
            </svg>
          </div>

          <h2 id="empty-budget-title" className={styles.emptyTitle}>
            아직 이번 달 예산을 만들지 않았어요
          </h2>
          <p className={styles.emptyDesc}>
            수입, 고정지출, 저축을 입력하면 이번 달 생활비와 항목별 예산을 한눈에 볼 수 있어요.
          </p>

          <Link href="/budget" className={styles.actionLink}>
            예산 만들기
          </Link>
        </section>
      ) : (
        <>
          {budget.source === "copied" && (
            <Alert variant="info">
              저장해 둔 예산을 가져왔어요. 이번 달에 맞게 확인하고 저장해 주세요.
            </Alert>
          )}

          <section
            className={`${styles.heroCard} ${summary.living < 0 ? styles.heroCardDanger : ""}`}
            aria-labelledby="home-living-label"
          >
            <div>
              <span id="home-living-label" className={styles.heroLabel}>
                이번 달 생활비
              </span>
              <p
                className={`${styles.heroAmount} ${
                  summary.living < 0 ? styles.heroAmountDanger : ""
                }`}
              >
                {formatWon(summary.living)}
              </p>
            </div>

            <div className={styles.flowGrid}>
              <div className={styles.flowCell}>
                <span className={styles.flowLabel}>수입</span>
                <strong className={styles.flowValue}>{formatWon(budget.income)}</strong>
              </div>
              <div className={styles.flowCell}>
                <span className={styles.flowLabel}>고정지출</span>
                <strong className={styles.flowValue}>{formatWon(summary.fixedTotal)}</strong>
              </div>
              <div className={styles.flowCell}>
                <span className={styles.flowLabel}>저축</span>
                <strong className={styles.flowValue}>{formatWon(budget.saving)}</strong>
              </div>
            </div>

            {summary.living < 0 && (
              <Alert variant="danger" role="status">
                수입보다 고정지출과 저축이 {formatWon(Math.abs(summary.living))} 많아요.
              </Alert>
            )}
          </section>

          <section className={styles.listCard} aria-labelledby="home-categories-title">
            <div className={styles.listHeader}>
              <h2 id="home-categories-title" className={styles.listTitle}>
                항목별 예산
              </h2>
              <span className={styles.period}>총 {formatWon(summary.allocated)}</span>
            </div>

            {budget.categories.length === 0 ? (
              <p className={styles.emptyDesc}>등록된 지출 항목이 없어요.</p>
            ) : (
              <ul className={styles.catList}>
                {budget.categories.map((cat, idx) => (
                  <li key={cat.id ?? `cat-${idx}-${cat.name}`} className={styles.catRow}>
                    <span className={styles.catName}>{cat.name}</span>
                    <span className={styles.catAmount}>{formatWon(cat.amount)}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className={styles.unallocatedRow}>
              <span className={styles.unallocatedLabel}>아직 배정하지 않은 돈</span>
              <span
                className={`${styles.unallocatedValue} ${
                  summary.unallocated < 0 ? styles.unallocatedDanger : ""
                }`}
              >
                {formatWon(summary.unallocated)}
              </span>
            </div>

            {summary.unallocated < 0 && (
              <Alert variant="danger" role="status">
                생활비보다 {formatWon(Math.abs(summary.unallocated))} 넘게 배정했어요.
              </Alert>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}
