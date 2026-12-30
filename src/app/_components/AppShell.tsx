import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import styles from "./AppShell.module.css";

export interface AppShellProps {
  activePath: "/" | "/expenses" | "/budget" | "/assets" | "/settings";
  children: ReactNode;
}

export function AppShell({ activePath, children }: AppShellProps) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brandLink} aria-label="Velt 홈">
            <BrandMark />
          </Link>

          <nav className={styles.nav} aria-label="주요 메뉴">
            <Link
              href="/"
              className={`${styles.navLink} ${activePath === "/" ? styles.navLinkActive : ""}`}
              aria-current={activePath === "/" ? "page" : undefined}
            >
              홈
            </Link>
            <Link
              href="/expenses"
              className={`${styles.navLink} ${activePath === "/expenses" ? styles.navLinkActive : ""}`}
              aria-current={activePath === "/expenses" ? "page" : undefined}
            >
              지출
            </Link>
            <Link
              href="/budget"
              className={`${styles.navLink} ${activePath === "/budget" ? styles.navLinkActive : ""}`}
              aria-current={activePath === "/budget" ? "page" : undefined}
            >
              예산
            </Link>
            <Link
              href="/assets"
              className={`${styles.navLink} ${activePath === "/assets" ? styles.navLinkActive : ""}`}
              aria-current={activePath === "/assets" ? "page" : undefined}
            >
              자산
            </Link>
            <Link
              href="/settings"
              className={`${styles.navLink} ${activePath === "/settings" ? styles.navLinkActive : ""}`}
              aria-current={activePath === "/settings" ? "page" : undefined}
            >
              설정
            </Link>
          </nav>
        </div>
      </header>

      <main className={styles.main}>{children}</main>
    </div>
  );
}
