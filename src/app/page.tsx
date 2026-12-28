import Link from "next/link";
import { requireUser } from "@/app/_auth/session";
import { AppShell } from "@/app/_components/AppShell";
import styles from "./page.module.css";

export default async function HomePage() {
  const user = await requireUser();

  return (
    <AppShell activePath="/">
      <div className={styles.header}>
        <p className={styles.greeting}>{user.email}</p>
        <h1 className={styles.title}>홈</h1>
      </div>

      <section className={styles.card} aria-labelledby="empty-home-title">
        <div className={styles.iconWrap} aria-hidden="true">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <line x1="7" y1="9" x2="17" y2="9" />
            <line x1="7" y1="13" x2="13" y2="13" />
          </svg>
        </div>

        <h2 id="empty-home-title" className={styles.cardTitle}>
          아직 기록한 내역이 없어요
        </h2>
        <p className={styles.cardDesc}>
          예산과 지출, 자산 기록 기능을 준비하고 있어요. 계정 정보와 로그아웃은 설정에서 확인할 수 있어요.
        </p>

        <Link href="/settings" className={styles.settingsLink}>
          설정으로 이동
        </Link>
      </section>
    </AppShell>
  );
}
