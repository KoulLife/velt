"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  createAsset,
  deleteAsset,
  deleteRecord,
  renameAsset,
  saveRecord,
} from "@/app/_asset/client";
import { Alert } from "@/app/_components/Alert";
import {
  ASSET_ERROR_MESSAGES,
  ASSET_TYPE_LABELS,
  formatFullDotDate,
} from "@/app/_components/assetMessages";
import { formatWon } from "@/app/_components/budgetMessages";
import { Button } from "@/app/_components/Button";
import { generateExpenseId } from "@/app/_components/expenseMessages";
import { WonInput } from "@/app/_components/WonInput";
import {
  ASSET_TYPES,
  hasPrincipal,
  MAX_ASSET_NAME_LENGTH,
  type Asset,
  type AssetErrorCode,
  type AssetInput,
  type AssetType,
} from "@/shared/asset";
import { validateAsset, validateRecord } from "@/shared/asset-calc";
import { MAX_AMOUNT } from "@/shared/budget";
import { MIN_EXPENSE_DATE } from "@/shared/expense";
import styles from "./AssetDialogs.module.css";

function OptionalWonInput({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: number | null;
  onChange: (next: number | null) => void;
  disabled?: boolean;
}) {
  const formatted = value === null ? "" : value.toLocaleString("ko-KR");

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, "");
    if (digits === "") {
      onChange(null);
      return;
    }
    const parsed = Math.min(MAX_AMOUNT, Number.parseInt(digits, 10));
    onChange(parsed);
  }

  return (
    <div className={styles.wonWrap}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={styles.wonInput}
        placeholder="안 적어도 돼요"
        value={formatted}
        onChange={handleChange}
        disabled={disabled}
      />
      <span className={styles.wonUnit} aria-hidden="true">
        원
      </span>
    </div>
  );
}

/* ============================================================================
   1. 자산 추가 Dialog
   ============================================================================ */
export interface AddAssetDialogProps {
  open: boolean;
  onClose: () => void;
  today: string;
}

export function AddAssetDialog(props: AddAssetDialogProps) {
  if (!props.open) return null;
  return <AddAssetDialogInner {...props} />;
}

function AddAssetDialogInner({ onClose, today }: AddAssetDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const draftIdRef = useRef<string>(generateExpenseId());
  const needsRefreshRef = useRef<boolean>(false);

  const [assetType, setAssetType] = useState<AssetType | "">("");
  const [name, setName] = useState("");
  const [date, setDate] = useState(today);
  const [value, setValue] = useState<number>(0);
  const [principal, setPrincipal] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<AssetErrorCode | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    const raf = window.requestAnimationFrame(() => {
      dialog.querySelector<HTMLInputElement>('input[name="asset-type"]')?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (dialog.open) dialog.close();
      triggerRef.current?.focus();
    };
  }, []);

  const isDirty =
    assetType !== "" || name.trim().length > 0 || value > 0 || principal !== null || date !== today;

  function finishClose() {
    if (needsRefreshRef.current) {
      needsRefreshRef.current = false;
      router.refresh();
    }
    onClose();
  }

  function requestClose() {
    if (submitting) return;
    if (isDirty && !window.confirm("적던 내용이 있어요. 닫을까요?")) return;
    finishClose();
  }

  function clearError() {
    if (errorCode) setErrorCode(null);
    if (errorMessage) setErrorMessage(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    clearError();

    if (!assetType) {
      setErrorMessage("자산 종류를 골라 주세요.");
      dialogRef.current?.querySelector<HTMLInputElement>('input[name="asset-type"]')?.focus();
      return;
    }

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage("자산 이름을 입력해 주세요.");
      dialogRef.current?.querySelector<HTMLInputElement>("#asset-name")?.focus();
      return;
    }

    const input: AssetInput = {
      name: trimmedName,
      type: assetType,
      record: {
        date,
        value,
        principal: hasPrincipal(assetType) ? principal : null,
      },
    };

    const validation = validateAsset(input, today);
    if (validation) {
      setErrorCode(validation);
      setErrorMessage(ASSET_ERROR_MESSAGES[validation]);
      if (validation === "future_date") {
        dialogRef.current?.querySelector<HTMLInputElement>("#asset-date")?.focus();
      }
      return;
    }

    setSubmitting(true);
    const result = await createAsset(draftIdRef.current, input);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "already_saved") {
        router.refresh();
      } else if (result.code === "unavailable") {
        needsRefreshRef.current = true;
      }
      setErrorCode(result.code);
      setErrorMessage(ASSET_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshRef.current = false;
    router.refresh();
    onClose();
  }

  const showPrincipal = assetType !== "" && hasPrincipal(assetType);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="add-asset-title"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) requestClose();
      }}
    >
      <div className={styles.header}>
        <h2 id="add-asset-title" className={styles.title}>
          자산 추가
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
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <form method="post" noValidate onSubmit={handleSubmit} className={styles.form}>
        <div className={styles.body}>
          {errorMessage && (
            <Alert variant="danger">
              {errorMessage}
              {errorCode === "unauthorized" && (
                <Link href="/login" className={styles.inlineLink}>
                  로그인으로 이동
                </Link>
              )}
            </Alert>
          )}

          <div className={styles.field}>
            <span id="asset-type-label" className={styles.label}>
              종류
            </span>
            <div className={styles.typeGrid} role="radiogroup" aria-labelledby="asset-type-label">
              {ASSET_TYPES.map((t) => {
                const id = `asset-type-${t}`;
                return (
                  <label key={t} htmlFor={id} className={styles.typeOption}>
                    <input
                      id={id}
                      type="radio"
                      name="asset-type"
                      className={styles.typeRadio}
                      checked={assetType === t}
                      onChange={() => {
                        setAssetType(t);
                        if (!hasPrincipal(t)) setPrincipal(null);
                        clearError();
                      }}
                      disabled={submitting}
                    />
                    <span className={styles.typeChip}>{ASSET_TYPE_LABELS[t]}</span>
                  </label>
                );
              })}
            </div>
            <p className={styles.hint}>만든 뒤에는 종류를 바꿀 수 없어요.</p>
          </div>

          <div className={styles.field}>
            <label htmlFor="asset-name" className={styles.label}>
              이름
            </label>
            <input
              id="asset-name"
              type="text"
              className={styles.textInput}
              maxLength={MAX_ASSET_NAME_LENGTH}
              placeholder="예: 비상금 통장, 국내 주식"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                clearError();
              }}
              disabled={submitting}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="asset-date" className={styles.label}>
              확인한 날짜
            </label>
            <input
              id="asset-date"
              type="date"
              className={styles.textInput}
              min={MIN_EXPENSE_DATE}
              max={today}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                clearError();
              }}
              disabled={submitting}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="asset-value" className={styles.label}>
              {assetType === "debt" ? "남은 빚" : "현재 금액"}
            </label>
            <WonInput
              id="asset-value"
              size="lg"
              value={value}
              onChange={(next) => {
                setValue(next);
                clearError();
              }}
              disabled={submitting}
            />
            {assetType === "debt" && (
              <p className={styles.hint}>남은 빚을 양수로 적으면 순자산에서 빼서 계산해요.</p>
            )}
          </div>

          {showPrincipal && (
            <div className={styles.field}>
              <label htmlFor="asset-principal" className={styles.label}>
                원금 (선택)
              </label>
              <OptionalWonInput
                id="asset-principal"
                value={principal}
                onChange={(next) => {
                  setPrincipal(next);
                  clearError();
                }}
                disabled={submitting}
              />
              <p className={styles.hint}>지금까지 넣은 돈 전부</p>
            </div>
          )}
        </div>

        <div className={styles.footer}>
          <Button type="submit" variant="primary" size="lg" fullWidth disabled={submitting}>
            {submitting ? "저장하는 중..." : "저장"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

/* ============================================================================
   2. 자산 상세 Dialog (새 금액 적기, 지난 기록 고치기/지우기, 이름 바꾸기, 자산 지우기)
   ============================================================================ */
export interface AssetDetailDialogProps {
  asset: Asset | null;
  onClose: () => void;
  today: string;
}

export function AssetDetailDialog(props: AssetDetailDialogProps) {
  if (!props.asset) return null;
  return <AssetDetailDialogInner key={props.asset.id} asset={props.asset} onClose={props.onClose} today={props.today} />;
}

function AssetDetailDialogInner({
  asset,
  onClose,
  today,
}: {
  asset: Asset;
  onClose: () => void;
  today: string;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const needsRefreshRef = useRef<boolean>(false);

  const latest = asset.records[0];
  const allowPrincipal = hasPrincipal(asset.type);

  const [recordDate, setRecordDate] = useState<string>(today);
  const [recordValue, setRecordValue] = useState<number>(latest?.value ?? 0);
  const [recordPrincipal, setRecordPrincipal] = useState<number | null>(
    allowPrincipal ? (latest?.principal ?? null) : null,
  );
  const [renameValue, setRenameValue] = useState<string>(asset.name);
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<AssetErrorCode | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    const raf = window.requestAnimationFrame(() => {
      dialog.querySelector<HTMLInputElement>("#record-value")?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (dialog.open) dialog.close();
      triggerRef.current?.focus();
    };
  }, []);

  const willOverwrite = useMemo(
    () => asset.records.some((r) => r.date === recordDate),
    [asset.records, recordDate],
  );

  const isDirty =
    recordValue !== (latest?.value ?? 0) ||
    (allowPrincipal && recordPrincipal !== (latest?.principal ?? null)) ||
    recordDate !== today ||
    renameValue.trim() !== asset.name;

  function finishClose() {
    if (needsRefreshRef.current) {
      needsRefreshRef.current = false;
      router.refresh();
    }
    onClose();
  }

  function requestClose() {
    if (submitting) return;
    if (isDirty && !window.confirm("적던 내용이 있어요. 닫을까요?")) return;
    finishClose();
  }

  function clearFeedback() {
    if (errorCode) setErrorCode(null);
    if (errorMessage) setErrorMessage(null);
    if (successMsg) setSuccessMsg(null);
  }

  async function handleSaveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    clearFeedback();

    const recInput = {
      value: recordValue,
      principal: allowPrincipal ? recordPrincipal : null,
    };
    const validation = validateRecord({ ...recInput, date: recordDate }, today, asset.type);
    if (validation) {
      setErrorCode(validation);
      setErrorMessage(ASSET_ERROR_MESSAGES[validation]);
      return;
    }

    setSubmitting(true);
    const result = await saveRecord(asset.id, recordDate, recInput);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "not_found") router.refresh();
      if (result.code === "unavailable") needsRefreshRef.current = true;
      setErrorCode(result.code);
      setErrorMessage(ASSET_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshRef.current = false;
    router.refresh();
    onClose();
  }

  async function handleDeleteRecord(targetDate: string) {
    if (submitting) return;
    if (!window.confirm(`${formatFullDotDate(targetDate)} 기록을 지울까요?`)) return;
    clearFeedback();

    setSubmitting(true);
    const result = await deleteRecord(asset.id, targetDate);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "not_found") router.refresh();
      if (result.code === "unavailable") needsRefreshRef.current = true;
      setErrorCode(result.code);
      setErrorMessage(ASSET_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshRef.current = false;
    setSuccessMsg(`${formatFullDotDate(targetDate)} 기록을 지웠어요.`);
    router.refresh();
  }

  async function handleRename() {
    if (submitting) return;
    clearFeedback();

    const trimmed = renameValue.trim();
    if (!trimmed || trimmed.length > MAX_ASSET_NAME_LENGTH) {
      setErrorMessage("이름은 1자 이상 30자 이하로 입력해 주세요.");
      return;
    }

    setSubmitting(true);
    const result = await renameAsset(asset.id, trimmed);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "not_found") router.refresh();
      if (result.code === "unavailable") needsRefreshRef.current = true;
      setErrorCode(result.code);
      setErrorMessage(ASSET_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshRef.current = false;
    setSuccessMsg("이름을 바꿨어요.");
    router.refresh();
  }

  async function handleDeleteAsset() {
    if (submitting) return;
    if (!window.confirm("이 자산을 지우면 지난 기록까지 모두 사라져요. 지울까요?")) return;
    clearFeedback();

    setSubmitting(true);
    const result = await deleteAsset(asset.id);
    setSubmitting(false);

    if (!result.ok) {
      if (result.code === "not_found") router.refresh();
      if (result.code === "unavailable") needsRefreshRef.current = true;
      setErrorCode(result.code);
      setErrorMessage(ASSET_ERROR_MESSAGES[result.code]);
      return;
    }

    needsRefreshRef.current = false;
    router.refresh();
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="asset-detail-title"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) requestClose();
      }}
    >
      <div className={styles.header}>
        <div className={styles.titleWrap}>
          <h2 id="asset-detail-title" className={styles.title}>
            {asset.name}
          </h2>
          <p className={styles.subtitle}>{ASSET_TYPE_LABELS[asset.type]}</p>
        </div>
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
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className={styles.body}>
        {errorMessage && (
          <Alert variant="danger">
            {errorMessage}
            {errorCode === "unauthorized" && (
              <Link href="/login" className={styles.inlineLink}>
                로그인으로 이동
              </Link>
            )}
          </Alert>
        )}
        {successMsg && <Alert variant="positive">{successMsg}</Alert>}

        {/* 1. 새 금액 적기 / 기록 고치기 */}
        <form method="post" noValidate onSubmit={handleSaveRecord} className={styles.section}>
          <h3 className={styles.sectionTitle}>새 금액 적기</h3>

          <div className={styles.field}>
            <label htmlFor="record-date" className={styles.label}>
              날짜
            </label>
            <input
              id="record-date"
              type="date"
              className={styles.textInput}
              min={MIN_EXPENSE_DATE}
              max={today}
              value={recordDate}
              onChange={(e) => {
                setRecordDate(e.target.value);
                clearFeedback();
              }}
              disabled={submitting}
            />
          </div>

          {willOverwrite && (
            <Alert variant="info">
              {formatFullDotDate(recordDate)}에 이미 기록이 있어요. 저장하면 그날 기록을 덮어써요.
            </Alert>
          )}

          <div className={styles.field}>
            <label htmlFor="record-value" className={styles.label}>
              {asset.type === "debt" ? "남은 빚" : "현재 금액"}
            </label>
            <WonInput
              id="record-value"
              size="lg"
              value={recordValue}
              onChange={(next) => {
                setRecordValue(next);
                clearFeedback();
              }}
              disabled={submitting}
            />
          </div>

          {allowPrincipal && (
            <div className={styles.field}>
              <label htmlFor="record-principal" className={styles.label}>
                원금 (선택)
              </label>
              <OptionalWonInput
                id="record-principal"
                value={recordPrincipal}
                onChange={(next) => {
                  setRecordPrincipal(next);
                  clearFeedback();
                }}
                disabled={submitting}
              />
              <p className={styles.hint}>지금까지 넣은 돈 전부</p>
            </div>
          )}

          <Button type="submit" variant="primary" size="md" fullWidth disabled={submitting}>
            {submitting ? "저장 중..." : willOverwrite ? "이 날짜 기록 덮어쓰기" : "금액 저장"}
          </Button>
        </form>

        {/* 2. 지난 기록 */}
        <section className={`${styles.section} ${styles.sectionDivider}`}>
          <h3 className={styles.sectionTitle}>지난 기록 ({asset.records.length}건)</h3>
          <ul className={styles.recordList}>
            {asset.records.map((rec) => (
              <li key={rec.date} className={styles.recordItem}>
                <div className={styles.recordInfo}>
                  <span className={styles.recordDate}>{formatFullDotDate(rec.date)}</span>
                  <span className={styles.recordValue}>{formatWon(rec.value)}</span>
                  {allowPrincipal && rec.principal !== null && (
                    <span className={styles.recordPrincipal}>원금 {formatWon(rec.principal)}</span>
                  )}
                </div>
                <div className={styles.recordActions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={submitting}
                    onClick={() => {
                      clearFeedback();
                      setRecordDate(rec.date);
                      setRecordValue(rec.value);
                      setRecordPrincipal(allowPrincipal ? rec.principal : null);
                      dialogRef.current?.querySelector<HTMLInputElement>("#record-value")?.focus();
                    }}
                  >
                    고치기
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={submitting || asset.records.length <= 1}
                    onClick={() => void handleDeleteRecord(rec.date)}
                  >
                    지우기
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {asset.records.length <= 1 && (
            <p className={styles.hint}>
              마지막 기록은 지울 수 없어요. 필요 없으면 아래에서 자산을 지워 주세요.
            </p>
          )}
        </section>

        {/* 3. 이름 바꾸기 & 자산 지우기 */}
        <section className={`${styles.section} ${styles.sectionDivider}`}>
          <h3 className={styles.sectionTitle}>자산 관리</h3>
          <div className={styles.field}>
            <label htmlFor="asset-rename" className={styles.label}>
              이름 바꾸기
            </label>
            <div className={styles.inlineRow}>
              <input
                id="asset-rename"
                type="text"
                className={styles.textInput}
                maxLength={MAX_ASSET_NAME_LENGTH}
                value={renameValue}
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  clearFeedback();
                }}
                disabled={submitting}
              />
              <Button variant="secondary" size="md" onClick={handleRename} disabled={submitting}>
                변경
              </Button>
            </div>
          </div>

          <div>
            <Button variant="secondary" size="sm" onClick={handleDeleteAsset} disabled={submitting}>
              자산 지우기
            </Button>
          </div>
        </section>
      </div>
    </dialog>
  );
}
