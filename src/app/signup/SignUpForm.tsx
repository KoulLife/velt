"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { signUp } from "@/app/_auth/client";
import { validateSignUp } from "@/shared/auth";
import { Alert } from "@/app/_components/Alert";
import { AuthCardLayout } from "@/app/_components/AuthCardLayout";
import formStyles from "@/app/_components/AuthForm.module.css";
import {
  AUTH_ERROR_MESSAGES,
  PASSWORD_MISMATCH_MESSAGE,
} from "@/app/_components/authMessages";
import { Button } from "@/app/_components/Button";
import { TextField } from "@/app/_components/TextField";

type FieldErrors = {
  email?: string;
  password?: string;
  confirmPassword?: string;
  form?: string;
};

export function SignUpForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const validationError = validateSignUp({ email, password });
    if (validationError === "invalid_email") {
      setErrors({ email: AUTH_ERROR_MESSAGES.invalid_email });
      return;
    }
    if (
      validationError === "password_too_short" ||
      validationError === "password_too_long"
    ) {
      setErrors({ password: AUTH_ERROR_MESSAGES[validationError] });
      return;
    }
    if (password !== confirmPassword) {
      setErrors({ confirmPassword: PASSWORD_MISMATCH_MESSAGE });
      return;
    }

    setErrors({});
    setSubmitting(true);

    const result = await signUp({ email, password });
    if (result.ok) {
      router.replace("/");
      router.refresh();
      return;
    }

    setSubmitting(false);
    if (result.code === "invalid_email" || result.code === "email_taken") {
      setErrors({ email: AUTH_ERROR_MESSAGES[result.code] });
      return;
    }
    if (result.code === "password_too_short" || result.code === "password_too_long") {
      setErrors({ password: AUTH_ERROR_MESSAGES[result.code] });
      return;
    }
    setErrors({ form: AUTH_ERROR_MESSAGES[result.code] });
  }

  return (
    <AuthCardLayout
      title="회원가입"
      subtitle="이메일과 비밀번호만으로 바로 시작할 수 있어요."
      footer={
        <>
          이미 계정이 있나요?
          <Link href="/login">로그인</Link>
        </>
      }
    >
      <form method="post" noValidate onSubmit={handleSubmit} className={formStyles.form}>
        {errors.form && <Alert variant="danger">{errors.form}</Alert>}

        <TextField
          id="signup-email"
          label="이메일"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="name@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errors.email || errors.form) setErrors({});
          }}
          error={errors.email}
          disabled={submitting}
          required
        />

        <TextField
          id="signup-password"
          label="비밀번호"
          type="password"
          autoComplete="new-password"
          placeholder="8자 이상 입력해 주세요"
          hint="8자 이상 128자 이하로 입력해 주세요."
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password || errors.confirmPassword || errors.form) setErrors({});
          }}
          error={errors.password}
          showPasswordToggle
          disabled={submitting}
          required
        />

        <TextField
          id="signup-password-confirm"
          label="비밀번호 확인"
          type="password"
          autoComplete="new-password"
          placeholder="비밀번호를 한 번 더 입력해 주세요"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (errors.confirmPassword || errors.form) setErrors({});
          }}
          error={errors.confirmPassword}
          showPasswordToggle
          disabled={submitting}
          required
        />

        <Alert variant="info">
          비밀번호를 잊으면 아직 되찾을 수 없어요. 안전한 곳에 기억해 두세요.
        </Alert>

        <div className={formStyles.actions}>
          <Button type="submit" size="lg" fullWidth disabled={submitting}>
            {submitting ? "가입하는 중..." : "가입하기"}
          </Button>
        </div>
      </form>
    </AuthCardLayout>
  );
}
