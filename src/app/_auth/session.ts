import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { findSessionUser } from "@/server/auth/session";
import type { SessionUser } from "@/shared/auth";

/** 로그인한 사용자를 데이터베이스에서 확인합니다. 로그인하지 않았으면 `null`입니다. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  return findSessionUser(await headers());
});

/** 로그인한 사용자를 돌려줍니다. 로그인하지 않았으면 `/login`으로 이동합니다. */
export async function requireUser(): Promise<SessionUser> {
  return (await getUser()) ?? redirect("/login");
}
