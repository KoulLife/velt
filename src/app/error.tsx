"use client";

import { BrandMark } from "@/app/_components/BrandMark";
import { Button } from "@/app/_components/Button";
import styles from "./error.module.css";

export default function AppError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <div className={styles.brandRow}>
          <BrandMark />
        </div>

        <section className={styles.card} role="alert" aria-labelledby="error-page-title">
          <div className={styles.iconWrap} aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>

          <h1 id="error-page-title" className={styles.title}>
            지금은 연결할 수 없어요.
          </h1>
          <p className={styles.desc}>잠시 후 다시 해주세요.</p>

          <div className={styles.actions}>
            <Button variant="primary" size="lg" fullWidth onClick={() => retry()}>
              다시 시도
            </Button>
          </div>
        </section>
      </div>
    </main>
  );
}
