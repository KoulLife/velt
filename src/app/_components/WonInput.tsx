"use client";

import { useLayoutEffect, useRef, type ChangeEvent, type FocusEvent, type MouseEvent } from "react";
import { MAX_AMOUNT } from "@/shared/budget";
import styles from "./WonInput.module.css";

export interface WonInputProps {
  id?: string;
  value: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  size?: "md" | "lg";
  "aria-label"?: string;
  "aria-describedby"?: string;
}

function formatNumber(n: number): string {
  return n.toLocaleString("ko-KR");
}

function countDigitsBefore(str: string, cursor: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(cursor, str.length); i++) {
    const ch = str[i];
    if (ch !== undefined && ch >= "0" && ch <= "9") count++;
  }
  return count;
}

function cursorIndexForDigits(formatted: string, targetDigits: number): number {
  if (targetDigits <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    const ch = formatted[i];
    if (ch !== undefined && ch >= "0" && ch <= "9") {
      seen++;
      if (seen === targetDigits) return i + 1;
    }
  }
  return formatted.length;
}

export function WonInput({
  id,
  value,
  onChange,
  disabled = false,
  size = "md",
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: WonInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);
  const selectOnMouseUpRef = useRef(false);

  const formatted = formatNumber(value);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || pendingCursorRef.current === null) return;
    const pos = pendingCursorRef.current;
    pendingCursorRef.current = null;
    if (document.activeElement === el) {
      el.setSelectionRange(pos, pos);
    }
  }, [formatted]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const cursor = event.target.selectionStart ?? raw.length;
    const digitsBefore = countDigitsBefore(raw, cursor);

    const digitsOnly = raw.replace(/\D/g, "");
    const parsed = digitsOnly === "" ? 0 : Math.min(MAX_AMOUNT, Number.parseInt(digitsOnly, 10));
    const nextFormatted = formatNumber(parsed);

    if (digitsOnly === "") {
      pendingCursorRef.current = nextFormatted.length;
    } else {
      // Leading zeros stripped (e.g. "05" -> "5") or clamped to MAX_AMOUNT
      const strippedBefore = countDigitsBefore(
        raw.slice(0, cursor).replace(/^0+(?=\d)/, ""),
        cursor,
      );
      const effectiveDigits = parsed === MAX_AMOUNT ? nextFormatted.replace(/\D/g, "").length : Math.min(strippedBefore || digitsBefore, nextFormatted.replace(/\D/g, "").length);
      pendingCursorRef.current = cursorIndexForDigits(nextFormatted, effectiveDigits);
    }

    onChange(parsed);
  }

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    if (value === 0) {
      event.currentTarget.select();
      selectOnMouseUpRef.current = true;
    }
  }

  function handleMouseUp(event: MouseEvent<HTMLInputElement>) {
    if (selectOnMouseUpRef.current) {
      event.preventDefault();
      selectOnMouseUpRef.current = false;
    }
  }

  return (
    <div
      className={[
        styles.wrap,
        size === "lg" ? styles.wrapLg : "",
        disabled ? styles.wrapDisabled : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={`${styles.input} ${size === "lg" ? styles.inputLg : ""}`}
        value={formatted}
        onChange={handleChange}
        onFocus={handleFocus}
        onMouseUp={handleMouseUp}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
      />
      <span className={styles.unit} aria-hidden="true">
        원
      </span>
    </div>
  );
}
