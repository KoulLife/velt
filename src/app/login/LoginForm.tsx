"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { signIn } from "@/app/_auth/client";
import { Alert } from "@/app/_components/Alert";
import { AuthCardLayout } from "@/app/_components/AuthCardLayout";
import formStyles from "@/app/_components/AuthForm.module.css";
import { AUTH_ERROR_MESSAGES } from "@/app/_components/authMessages";
import { Button } from "@/app/_components/Button";
import { TextField } from "@/app/_components/TextField";

type LoginErrors = {
  email?: string;
  form?: string;
};

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<LoginErrors>({});
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setErrors({});
    setSubmitting(true);

    const result = await signIn({ email, password });
    if (result.ok) {
      router.replace("/");
      router.refresh();
      return;
    }

    setSubmitting(false);
    if (result.code === "invalid_email") {
      setErrors({ email: AUTH_ERROR_MESSAGES.invalid_email });
      return;
    }
    setErrors({ form: AUTH_ERROR_MESSAGES[result.code] });
  }

  return (
    <AuthCardLayout
      title="로그인"
      subtitle="가입한 이메일과 비밀번호로 로그인해 주세요."
      footer={
        <>
          아직 계정이 없나요?
          <Link href="/signup">회원가입</Link>
        </>
      }
    >
      <form method="post" noValidate onSubmit={handleSubmit} className={formStyles.form}>
        {errors.form && <Alert variant="danger">{errors.form}</Alert>}

        <TextField
          id="login-email"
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
          id="login-password"
          label="비밀번호"
          type="password"
          autoComplete="current-password"
          placeholder="비밀번호를 입력해 주세요"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.form) setErrors({});
          }}
          showPasswordToggle
          disabled={submitting}
          required
        />

        <div className={formStyles.actions}>
          <Button type="submit" size="lg" fullWidth disabled={submitting}>
            {submitting ? "로그인하는 중..." : "로그인"}
          </Button>
        </div>
      </form>
    </AuthCardLayout>
  );
}
