"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/app/_components/Alert";
import { Button } from "@/app/_components/Button";
import { createMcpKey } from "@/app/_mcp/client";
import {
  MAX_MCP_KEY_NAME_LENGTH,
  type McpKey,
  type McpKeyErrorCode,
  type McpPermission,
} from "@/shared/mcp-key";
import styles from "./McpKeyDialog.module.css";

type CliTab = "claude" | "agy" | "gemini";

const MCP_ERROR_MESSAGES: Record<McpKeyErrorCode, string> = {
  invalid_input: "연결 이름은 1~30자로 입력해 주세요.",
  too_many: "연결은 최대 10개까지 만들 수 있어요.",
  not_found: "이미 끊어진 연결이에요.",
  unauthorized: "로그인이 풀렸어요. 다시 로그인해 주세요.",
  unavailable: "지금은 연결할 수 없어요. 잠시 후 다시 해주세요.",
};

export interface McpKeyDialogProps {
  mcpUrl: string;
  onCreated: (key: McpKey) => void;
  onClose: () => void;
}

function buildCommand(tab: CliTab, mcpUrl: string, secret: string): string {
  if (tab === "agy") {
    return `agy mcp add --type http --header "Authorization: Bearer ${secret}" velt ${mcpUrl}`;
  }
  const cli = tab === "claude" ? "claude" : "gemini";
  return `${cli} mcp add --transport http --scope user velt ${mcpUrl} --header "Authorization: Bearer ${secret}"`;
}

export function McpKeyDialog({ mcpUrl, onCreated, onClose }: McpKeyDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const secretInputRef = useRef<HTMLInputElement | null>(null);
  const cmdTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [name, setName] = useState("");
  const [permission, setPermission] = useState<McpPermission>("read");
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<McpKeyErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Only kept in memory while dialog is open; cleared immediately on close.
  const [secret, setSecret] = useState<string>("");
  const [createdName, setCreatedName] = useState<string>("");
  const [cliTab, setCliTab] = useState<CliTab>("claude");
  const [keyCopyMsg, setKeyCopyMsg] = useState<{ text: string; failed: boolean } | null>(null);
  const [cmdCopyMsg, setCmdCopyMsg] = useState<{ text: string; failed: boolean } | null>(null);

  const isRevealPhase = secret.length > 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }
    nameInputRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  function requestClose() {
    if (submitting) return;
    if (isRevealPhase) {
      const ok = window.confirm(
        "창을 닫으면 이 키를 다시 볼 수 없어요. 키나 연결 명령을 복사하셨나요?",
      );
      if (!ok) return;
      setSecret("");
      setCreatedName("");
    }
    onClose();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = name.trim();
    if (trimmed.length === 0 || [...trimmed].length > MAX_MCP_KEY_NAME_LENGTH) {
      setNameError("연결 이름은 1~30자로 입력해 주세요.");
      nameInputRef.current?.focus();
      return;
    }

    setNameError(null);
    setSubmitError(null);
    setSubmitting(true);

    const res = await createMcpKey({ name: trimmed, permission });
    setSubmitting(false);

    if (!res.ok) {
      setSubmitError(res.code);
      return;
    }

    setCreatedName(res.key.name);
    setSecret(res.secret);
    onCreated(res.key);
  }

  async function handleCopyKey() {
    try {
      await navigator.clipboard.writeText(secret);
      setKeyCopyMsg({ text: "키를 복사했어요.", failed: false });
    } catch {
      secretInputRef.current?.focus();
      secretInputRef.current?.select();
      setKeyCopyMsg({
        text: "자동 복사가 안 돼요. 위 칸을 눌러 직접 복사해 주세요.",
        failed: true,
      });
    }
  }

  const commandText = isRevealPhase ? buildCommand(cliTab, mcpUrl, secret) : "";

  async function handleCopyCommand() {
    try {
      await navigator.clipboard.writeText(commandText);
      setCmdCopyMsg({ text: "명령을 복사했어요.", failed: false });
    } catch {
      cmdTextareaRef.current?.focus();
      cmdTextareaRef.current?.select();
      setCmdCopyMsg({
        text: "자동 복사가 안 돼요. 위 명령을 직접 선택해 복사해 주세요.",
        failed: true,
      });
    }
  }

  const nameLength = [...name.trim()].length;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="mcp-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
    >
      <div className={styles.header}>
        <h2 id="mcp-dialog-title" className={styles.title}>
          {isRevealPhase ? "연결 키가 만들어졌어요" : "새 AI 연결 만들기"}
        </h2>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label="닫기"
          onClick={requestClose}
          disabled={submitting}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {!isRevealPhase ? (
        <form method="post" className={styles.form} onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className={styles.body}>
            {submitError && (
              <Alert variant="danger">
                {MCP_ERROR_MESSAGES[submitError]}
                {submitError === "unauthorized" && (
                  <Link href="/login" className={styles.inlineLink}>
                    로그인으로 이동
                  </Link>
                )}
              </Alert>
            )}

            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label htmlFor="mcp-key-name" className={styles.label}>
                  연결 이름
                </label>
                <span className={styles.counter}>
                  {nameLength} / {MAX_MCP_KEY_NAME_LENGTH}
                </span>
              </div>
              <input
                ref={nameInputRef}
                id="mcp-key-name"
                type="text"
                className={`${styles.input} ${nameError ? styles.inputError : ""}`}
                value={name}
                maxLength={MAX_MCP_KEY_NAME_LENGTH}
                placeholder="예: 내 노트북 Claude Code"
                autoComplete="off"
                aria-invalid={nameError ? "true" : undefined}
                aria-describedby={nameError ? "mcp-key-name-error" : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError(null);
                }}
                disabled={submitting}
              />
              {nameError && (
                <p id="mcp-key-name-error" className={styles.fieldError} role="alert">
                  {nameError}
                </p>
              )}
            </div>

            <fieldset className={styles.fieldset} disabled={submitting}>
              <legend className={styles.legend}>권한</legend>
              <div className={styles.radioList}>
                <label
                  className={`${styles.radioCard} ${
                    permission === "read" ? styles.radioCardSelected : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="mcp-permission"
                    value="read"
                    className={styles.radioInput}
                    checked={permission === "read"}
                    onChange={() => setPermission("read")}
                  />
                  <span className={styles.radioText}>
                    <span className={styles.radioTitle}>보기만</span>
                    <span className={styles.radioDesc}>
                      남은 예산, 지출 내역, 순자산을 물어볼 수 있어요.
                    </span>
                  </span>
                </label>

                <label
                  className={`${styles.radioCard} ${
                    permission === "write" ? styles.radioCardSelected : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="mcp-permission"
                    value="write"
                    className={styles.radioInput}
                    checked={permission === "write"}
                    onChange={() => setPermission("write")}
                  />
                  <span className={styles.radioText}>
                    <span className={styles.radioTitle}>보기와 적기</span>
                    <span className={styles.radioDesc}>
                      조회에 더해 지출과 자산을 저장할 수 있어요.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            {permission === "write" && (
              <Alert variant="warning">
                AI가 지출과 자산을 저장할 수 있어요. 저장하기 전에 AI가 보여주는 내용을 꼭 확인해
                주세요.
              </Alert>
            )}
          </div>

          <div className={styles.footer}>
            <Button variant="secondary" onClick={requestClose} disabled={submitting}>
              취소
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? "만드는 중..." : "연결 키 만들기"}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className={styles.body}>
            <Alert variant="warning">
              <strong>{createdName}</strong> 연결 키는 지금 한 번만 볼 수 있어요. 창을 닫으면
              다시 볼 수 없어요.
            </Alert>

            <Alert variant="info">
              이 키를 아는 사람은 내 내역을 볼 수 있어요. 다른 사람과 공유하거나 공개된 곳에 올리지
              마세요.
            </Alert>

            <div className={styles.secretBlock}>
              <label htmlFor="mcp-created-secret" className={styles.label}>
                연결 키
              </label>
              <div className={styles.secretRow}>
                <input
                  ref={secretInputRef}
                  id="mcp-created-secret"
                  type="text"
                  readOnly
                  className={styles.monoInput}
                  value={secret}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button variant="secondary" size="md" onClick={() => void handleCopyKey()}>
                  키 복사
                </Button>
              </div>
              {keyCopyMsg && (
                <p
                  className={`${styles.copyStatus} ${
                    keyCopyMsg.failed ? styles.copyStatusError : ""
                  }`}
                  role={keyCopyMsg.failed ? "alert" : "status"}
                >
                  {keyCopyMsg.text}
                </p>
              )}
            </div>

            <div className={styles.secretBlock}>
              <span className={styles.label}>터미널에 붙여 넣어 연결하기</span>
              <div className={styles.tabList} role="tablist" aria-label="AI 앱 선택">
                <button
                  type="button"
                  role="tab"
                  aria-selected={cliTab === "claude"}
                  className={`${styles.tabBtn} ${
                    cliTab === "claude" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => {
                    setCliTab("claude");
                    setCmdCopyMsg(null);
                  }}
                >
                  Claude Code
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={cliTab === "agy"}
                  className={`${styles.tabBtn} ${
                    cliTab === "agy" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => {
                    setCliTab("agy");
                    setCmdCopyMsg(null);
                  }}
                >
                  Antigravity(agy)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={cliTab === "gemini"}
                  className={`${styles.tabBtn} ${
                    cliTab === "gemini" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => {
                    setCliTab("gemini");
                    setCmdCopyMsg(null);
                  }}
                >
                  Gemini CLI
                </button>
              </div>

              {cliTab === "gemini" && (
                <Alert variant="info">
                  개인 구글 계정은 Gemini CLI 지원이 끝났어요. Antigravity(agy)를 써 주세요.
                </Alert>
              )}

              <textarea
                ref={cmdTextareaRef}
                readOnly
                rows={4}
                aria-label={
                  cliTab === "claude"
                    ? "Claude Code 연결 명령"
                    : cliTab === "agy"
                      ? "Antigravity(agy) 연결 명령"
                      : "Gemini CLI 연결 명령"
                }
                className={styles.cmdArea}
                value={commandText}
                onFocus={(e) => e.currentTarget.select()}
              />

              <div className={styles.copyActions}>
                <p
                  className={`${styles.copyStatus} ${
                    cmdCopyMsg?.failed ? styles.copyStatusError : ""
                  }`}
                  role={cmdCopyMsg?.failed ? "alert" : "status"}
                >
                  {cmdCopyMsg ? cmdCopyMsg.text : "명령을 복사해 터미널에서 실행해 주세요."}
                </p>
                <Button variant="primary" size="sm" onClick={() => void handleCopyCommand()}>
                  명령 복사
                </Button>
              </div>
            </div>
          </div>

          <div className={styles.footer}>
            <Button variant="secondary" onClick={requestClose}>
              닫기
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
