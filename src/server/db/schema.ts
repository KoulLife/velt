import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { MAX_AMOUNT } from "@/shared/budget";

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

/** 원 단위 정수 */
const won = (name: string) => bigint(name, { mode: "number" }).notNull();
const isAmount = (column: AnyPgColumn) => sql`${column} between 0 and ${sql.raw(String(MAX_AMOUNT))}`;

/** 사용자가 저장한 한 달의 예산. 저장하지 않은 달은 행이 없습니다. */
export const budgetMonth = pgTable(
  "budget_month",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 시작하는 달. 예: 2026-12 */
    month: text("month").notNull(),
    startDay: integer("start_day").notNull(),
    income: won("income"),
    saving: won("saving"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.month] }),
    check("budget_month_month_check", sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("budget_month_start_day_check", sql`${table.startDay} between 1 and 31`),
    check("budget_month_income_check", isAmount(table.income)),
    check("budget_month_saving_check", isAmount(table.saving)),
  ],
);

export const budgetFixedCost = pgTable(
  "budget_fixed_cost",
  {
    userId: text("user_id").notNull(),
    month: text("month").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    amount: won("amount"),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.month, table.position] }),
    unique("budget_fixed_cost_name_unique").on(table.userId, table.month, table.name),
    foreignKey({
      name: "budget_fixed_cost_month_fk",
      columns: [table.userId, table.month],
      foreignColumns: [budgetMonth.userId, budgetMonth.month],
    }).onDelete("cascade"),
    check("budget_fixed_cost_amount_check", isAmount(table.amount)),
  ],
);

/** 지출 항목. 어느 달에서도 쓰지 않게 돼도 지우지 않고, 같은 이름을 추가하면 다시 씁니다. */
export const category = pgTable(
  "category",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    unique("category_user_id_name_unique").on(table.userId, table.name),
    // 다른 표가 (사용자, 항목)을 함께 가리켜 남의 항목을 연결할 수 없게 합니다.
    unique("category_user_id_id_unique").on(table.userId, table.id),
  ],
);

export const budgetCategory = pgTable(
  "budget_category",
  {
    userId: text("user_id").notNull(),
    month: text("month").notNull(),
    categoryId: text("category_id").notNull(),
    position: integer("position").notNull(),
    amount: won("amount"),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.month, table.categoryId] }),
    index("budget_category_category_idx").on(table.userId, table.categoryId),
    foreignKey({
      name: "budget_category_month_fk",
      columns: [table.userId, table.month],
      foreignColumns: [budgetMonth.userId, budgetMonth.month],
    }).onDelete("cascade"),
    foreignKey({
      name: "budget_category_category_fk",
      columns: [table.userId, table.categoryId],
      foreignColumns: [category.userId, category.id],
    }).onDelete("cascade"),
    check("budget_category_amount_check", isAmount(table.amount)),
  ],
);
