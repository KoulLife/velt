"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { signOut } from "@/app/_auth/client";
import { Alert } from "@/app/_components/Alert";
import { AUTH_ERROR_MESSAGES } from "@/app/_components/authMessages";
import { Button } from "@/app/_components/Button";
import styles from "./page.module.css";

export function SignOutButton() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    const result = await signOut();
    if (result.ok) {
      router.replace("/login");
      router.refresh();
      return;
    }

    setSubmitting(false);
    setError(AUTH_ERROR_MESSAGES[result.code]);
  }

  return (
    <div className={styles.signOutWrap}>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button variant="secondary" onClick={handleSignOut} disabled={submitting}>
        {submitting ? "로그아웃하는 중..." : "로그아웃"}
      </Button>
    </div>
  );
}
