import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { loginLock } from "@/server/db/schema";
import { normalizeEmail } from "@/shared/auth";

export const LOGIN_MAX_FAILURES = 10;
const WINDOW = sql`interval '15 minutes'`;

export type LoginAttempt = { emailHash: string; at: string };

const hashEmail = (email: string) =>
  createHash("sha256").update(normalizeEmail(email)).digest("hex");

/**
 * 비밀번호를 확인하기 전에 실패 한 번을 미리 기록합니다. 잠겨 있으면 `null`입니다.
 * 확인과 기록이 한 문장이라 동시에 요청해도 정해진 횟수를 넘길 수 없습니다.
 * 비밀번호가 맞으면 `cancelLoginAttempt`로 이 기록만 지웁니다.
 */
export async function beginLoginAttempt(
  { db }: Database,
  email: string,
): Promise<LoginAttempt | null> {
  await db.execute(sql`
    delete from ${loginLock} where ${loginLock.emailHash} in (
      select ${loginLock.emailHash} from ${loginLock}
      where ${loginLock.expiresAt} < now() limit 100 for update skip locked
    )`);

  const emailHash = hashEmail(email);
  const recent = sql`array(
    select t from unnest(${loginLock.failedAt}) as t where t > clock_timestamp() - ${WINDOW}
  )`;
  const { rows } = await db.execute<{ at: string }>(sql`
    insert into ${loginLock} (email_hash, failed_at, expires_at)
    values (${emailHash}, array[clock_timestamp()], clock_timestamp() + ${WINDOW})
    on conflict (email_hash) do update set
      failed_at = ${recent} || excluded.failed_at,
      locked_until = case
        when cardinality(${recent}) + 1 >= ${LOGIN_MAX_FAILURES}
        then clock_timestamp() + ${WINDOW}
      end,
      expires_at = clock_timestamp() + ${WINDOW}
    where ${loginLock.lockedUntil} is null or ${loginLock.lockedUntil} <= clock_timestamp()
    returning failed_at[cardinality(failed_at)]::text as at`);

  const at = rows[0]?.at;
  return at ? { emailHash, at } : null;
}

/** 비밀번호가 틀린 것이 아니므로 미리 적은 기록을 지웁니다. 앞선 실패 기록은 그대로 둡니다. */
export async function cancelLoginAttempt(
  { db }: Database,
  { emailHash, at }: LoginAttempt,
): Promise<void> {
  await db.execute(sql`
    update ${loginLock} set
      failed_at = array_remove(failed_at, ${at}::timestamptz),
      locked_until = null
    where email_hash = ${emailHash} and ${at}::timestamptz = any(failed_at)`);
}
