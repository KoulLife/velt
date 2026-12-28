import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/app/_auth/session";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = {
  title: "로그인 · Velt",
};

export default async function LoginPage() {
  if (await getUser()) {
    redirect("/");
  }

  return <LoginForm />;
}
