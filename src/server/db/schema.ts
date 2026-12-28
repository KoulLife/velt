import { bigint, boolean, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });

// user, session, account, verification, rateLimit은 Better Auth가 요구하는 표입니다.
// 속성 이름은 Better Auth가 찾는 이름이라 바꾸지 않습니다.

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  /** Better Auth의 필수 항목입니다. Velt는 이름을 받지 않아 빈 값으로 둡니다. */
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: time("access_token_expires_at"),
    refreshTokenExpiresAt: time("refresh_token_expires_at"),
    scope: text("scope"),
    /** 비밀번호 원문이 아니라 scrypt 해시입니다. */
    password: text("password"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: time("expires_at").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

/** 가입과 로그인 요청 수 제한 */
export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/** 이메일별 로그인 잠금. 가입되지 않은 이메일도 기록되므로 원문 대신 해시를 저장합니다. */
export const loginLock = pgTable(
  "login_lock",
  {
    emailHash: text("email_hash").primaryKey(),
    failedAt: timestamp("failed_at", { withTimezone: true, mode: "string" }).array().notNull(),
    lockedUntil: time("locked_until"),
    /** 이 시각이 지나면 지워도 되는 기록입니다. */
    expiresAt: time("expires_at").notNull(),
  },
  (table) => [index("login_lock_expires_at_idx").on(table.expiresAt)],
);
