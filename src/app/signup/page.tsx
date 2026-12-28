import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/app/_auth/session";
import { SignUpForm } from "./SignUpForm";

export const metadata: Metadata = {
  title: "회원가입 · Velt",
};

export default async function SignUpPage() {
  if (await getUser()) {
    redirect("/");
  }

  return <SignUpForm />;
}
