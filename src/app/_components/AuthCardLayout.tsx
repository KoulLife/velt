import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import styles from "./AuthCardLayout.module.css";

export interface AuthCardLayoutProps {
  title: string;
  subtitle?: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function AuthCardLayout({ title, subtitle, footer, children }: AuthCardLayoutProps) {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <div className={styles.brandRow}>
          <BrandMark />
        </div>

        <section className={styles.card} aria-labelledby="auth-card-title">
          <div className={styles.header}>
            <h1 id="auth-card-title" className={styles.title}>
              {title}
            </h1>
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>

          {children}
        </section>

        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </main>
  );
}
