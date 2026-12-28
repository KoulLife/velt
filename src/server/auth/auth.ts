import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDatabase, type Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/shared/auth";
import { readAuthConfig, type AuthConfig } from "./config";
import { logAuthError } from "./log";

const DAY = 60 * 60 * 24;

export function createAuth({ db }: Database, config: AuthConfig) {
  return betterAuth({
    baseURL: config.origin,
    basePath: "/api/auth",
    secret: config.secret,
    telemetry: { enabled: false },
    // 가입 도중 실패하면 회원만 남고 비밀번호가 없는 상태가 되지 않도록 한 번에 저장합니다.
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
    },
    session: {
      expiresIn: 30 * DAY,
      updateAge: DAY,
      cookieCache: { enabled: false },
    },
    // Next.js는 실제 접속 주소를 알려주지 않고, X-Forwarded-For는 누구나 꾸며낼 수 있습니다.
    // 그래서 헤더를 믿지 않고 모든 접속을 한 묶음으로 셉니다.
    // 앞단 프록시가 생기면 그 프록시가 덮어쓰는 헤더만 ipAddressHeaders에 넣습니다.
    advanced: { ipAddress: { ipAddressHeaders: [] } },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/sign-in/email": { window: 60, max: 30 },
        "/sign-up/email": { window: 10 * 60, max: 10 },
      },
    },
    logger: {
      level: "error",
      log: (_level, message, ...args) => logAuthError(message, args[0]),
    },
    onAPIError: { onError: (error) => logAuthError("요청 처리 실패", error) },
  });
}

export type Auth = ReturnType<typeof createAuth>;

const instances = new WeakMap<Database, Auth>();

export function getAuth(): Auth {
  const database = getDatabase();
  let auth = instances.get(database);
  if (!auth) {
    auth = createAuth(database, readAuthConfig(process.env));
    instances.set(database, auth);
  }
  return auth;
}
