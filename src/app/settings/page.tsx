import type { Metadata } from "next";
import { requireUser } from "@/app/_auth/session";
import { AppShell } from "@/app/_components/AppShell";
import { loadMcpSettings } from "@/app/_mcp/data";
import { McpConnectionsSection } from "./McpConnectionsSection";
import { SignOutButton } from "./SignOutButton";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "설정 · Velt",
};

export default async function SettingsPage() {
  const user = await requireUser();
  const mcp = await loadMcpSettings();

  return (
    <AppShell activePath="/settings">
      <div className={styles.header}>
        <h1 className={styles.title}>설정</h1>
      </div>

      <section className={styles.card} aria-labelledby="account-section-title">
        <h2 id="account-section-title" className={styles.sectionTitle}>
          계정
        </h2>

        <div className={styles.row}>
          <span className={styles.rowLabel}>로그인된 이메일</span>
          <span className={styles.emailValue}>{user.email}</span>
        </div>

        <SignOutButton />
      </section>

      <McpConnectionsSection initialKeys={mcp.keys} mcpUrl={mcp.url} />
    </AppShell>
  );
}
