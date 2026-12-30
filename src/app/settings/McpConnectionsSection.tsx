"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert } from "@/app/_components/Alert";
import { Button } from "@/app/_components/Button";
import { deleteMcpKey } from "@/app/_mcp/client";
import { MAX_MCP_KEYS, type McpKey, type McpKeyErrorCode } from "@/shared/mcp-key";
import { McpKeyDialog } from "./McpKeyDialog";
import styles from "./McpConnectionsSection.module.css";

const DELETE_ERROR_MESSAGES: Record<McpKeyErrorCode, string> = {
  invalid_input: "연결을 끊지 못했어요. 다시 시도해 주세요.",
  too_many: "연결은 최대 10개까지 만들 수 있어요.",
  not_found: "이미 끊어진 연결이에요.",
  unauthorized: "로그인이 풀렸어요. 다시 로그인해 주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export interface McpConnectionsSectionProps {
  initialKeys: McpKey[];
  mcpUrl: string;
}

export function McpConnectionsSection({ initialKeys, mcpUrl }: McpConnectionsSectionProps) {
  const router = useRouter();
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const [keys, setKeys] = useState<McpKey[]>(initialKeys);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<McpKeyErrorCode | null>(null);

  const isAtLimit = keys.length >= MAX_MCP_KEYS;

  function handleCreated(newKey: McpKey) {
    setErrorCode(null);
    setKeys((prev) => [newKey, ...prev.filter((k) => k.id !== newKey.id)]);
    router.refresh();
  }

  function handleCloseDialog() {
    setDialogOpen(false);
    window.requestAnimationFrame(() => {
      addButtonRef.current?.focus();
    });
  }

  async function handleDelete(key: McpKey) {
    if (deletingId) return;
    const confirmed = window.confirm(
      `"${key.name}" 연결을 끊을까요? 끊으면 이 키로 더 이상 Velt에 연결할 수 없어요.`,
    );
    if (!confirmed) return;

    setDeletingId(key.id);
    setErrorCode(null);

    const res = await deleteMcpKey(key.id);
    setDeletingId(null);

    if (res.ok || res.code === "not_found") {
      setKeys((prev) => prev.filter((item) => item.id !== key.id));
      router.refresh();
      return;
    }

    setErrorCode(res.code);
  }

  return (
    <section className={styles.card} aria-labelledby="mcp-section-title">
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 id="mcp-section-title" className={styles.sectionTitle}>
            AI 연결
          </h2>
          <p className={styles.desc}>
            Claude Code나 Antigravity(agy)에서 이번 달 남은 예산과 순자산을 묻고, 확인한 뒤 지출이나
            자산을 적을 수 있어요.
          </p>
          <p className={styles.subNote}>Claude 웹과 휴대폰 앱은 아직 연결할 수 없어요.</p>
        </div>

        <Button
          ref={addButtonRef}
          variant="primary"
          size="md"
          disabled={isAtLimit}
          onClick={() => {
            setErrorCode(null);
            setDialogOpen(true);
          }}
        >
          새 연결 만들기
        </Button>
      </div>

      {isAtLimit && (
        <Alert variant="info">
          연결은 최대 {MAX_MCP_KEYS}개까지 만들 수 있어요. 새 연결을 만들려면 쓰지 않는 연결을
          먼저 끊어 주세요.
        </Alert>
      )}

      {errorCode && (
        <Alert variant="danger">
          {DELETE_ERROR_MESSAGES[errorCode]}
          {errorCode === "unauthorized" && (
            <Link href="/login" className={styles.inlineLink}>
              로그인으로 이동
            </Link>
          )}
        </Alert>
      )}

      {keys.length === 0 ? (
        <div className={styles.emptyBox}>
          <p className={styles.emptyTitle}>연결된 AI 앱이 없어요</p>
          <p className={styles.emptyDesc}>
            새 연결을 만들어 Claude Code나 Antigravity(agy)에서 Velt를 사용해 보세요.
          </p>
        </div>
      ) : (
        <ul className={styles.keyList}>
          {keys.map((item) => (
            <li key={item.id} className={styles.keyItem}>
              <div className={styles.keyMain}>
                <div className={styles.keyTop}>
                  <span className={styles.keyName}>{item.name}</span>
                  <span
                    className={`${styles.badge} ${
                      item.permission === "write" ? styles.badgeWrite : ""
                    }`}
                  >
                    {item.permission === "write" ? "보기와 적기" : "보기만"}
                  </span>
                  {item.expired && (
                    <span className={`${styles.badge} ${styles.badgeExpired}`}>만료됨</span>
                  )}
                </div>

                <dl className={styles.metaList}>
                  <div className={styles.metaItem}>
                    <dt className={styles.metaLabel}>만든 날</dt>
                    <dd className={styles.metaValue} style={{ margin: 0 }}>
                      {item.createdOn}
                    </dd>
                  </div>
                  <div className={styles.metaItem}>
                    <dt className={styles.metaLabel}>마지막 사용</dt>
                    <dd className={styles.metaValue} style={{ margin: 0 }}>
                      {item.lastUsedOn ?? "아직 안 씀"}
                    </dd>
                  </div>
                  <div className={styles.metaItem}>
                    <dt className={styles.metaLabel}>만료</dt>
                    <dd className={styles.metaValue} style={{ margin: 0 }}>
                      {item.expired ? "만료됨" : item.expiresOn}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className={styles.keyActions}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={deletingId !== null}
                  onClick={() => void handleDelete(item)}
                >
                  {deletingId === item.id ? "끊는 중..." : "끊기"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialogOpen && (
        <McpKeyDialog
          mcpUrl={mcpUrl}
          onCreated={handleCreated}
          onClose={handleCloseDialog}
        />
      )}
    </section>
  );
}
