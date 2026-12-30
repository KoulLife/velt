import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { ASSET_TYPES, hasPrincipal, MAX_ASSET_NAME_LENGTH } from "@/shared/asset";
import { MAX_AMOUNT } from "@/shared/budget";
import { MAX_MEMO_LENGTH, MIN_EXPENSE_DATE } from "@/shared/expense";
import { MAX_MCP_KEY_NAME_LENGTH, MCP_PERMISSIONS } from "@/shared/mcp-key";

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

/** 지출. 달은 저장하지 않고, 조회할 때 기간에 맞는 날짜를 찾습니다. */
export const expense = pgTable(
  "expense",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 화면이 만든 값입니다. 다른 사용자와 겹쳐도 서로 영향이 없도록 사용자와 함께 구분합니다. */
    id: uuid("id").notNull(),
    categoryId: text("category_id").notNull(),
    amount: won("amount"),
    /** 시간대에 따라 하루 밀리지 않도록 Date가 아닌 문자열로 다룹니다. */
    spentOn: date("spent_on", { mode: "string" }).notNull(),
    memo: text("memo").notNull(),
    createdAt: time("created_at").notNull().default(sql`clock_timestamp()`),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("expense_user_id_spent_on_idx").on(table.userId, table.spentOn, table.createdAt),
    // 지출이 있는 항목은 지울 수 없습니다. 계정을 지울 때는 지출이 먼저 지워집니다.
    foreignKey({
      name: "expense_category_fk",
      columns: [table.userId, table.categoryId],
      foreignColumns: [category.userId, category.id],
    }),
    check("expense_amount_check", sql`${table.amount} between 1 and ${sql.raw(String(MAX_AMOUNT))}`),
    check("expense_spent_on_check", sql`${table.spentOn} >= ${sql.raw(`'${MIN_EXPENSE_DATE}'`)}`),
    check("expense_memo_check", sql`char_length(${table.memo}) <= ${sql.raw(String(MAX_MEMO_LENGTH))}`),
  ],
);

/** 지운 지출의 `id`. 늦게 도착한 저장 요청이 지운 지출을 되살리지 않게 합니다. */
export const deletedExpense = pgTable(
  "deleted_expense",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: uuid("id").notNull(),
    deletedAt: time("deleted_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

const quoted = (values: string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const asset = pgTable(
  "asset",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 화면이 만든 값입니다. 다른 사용자와 겹쳐도 서로 영향이 없도록 사용자와 함께 구분합니다. */
    id: uuid("id").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: ASSET_TYPES }).notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    unique("asset_user_id_name_unique").on(table.userId, table.name),
    // 기록이 자산의 종류까지 함께 가리켜, 현금과 빚에 원금을 적을 수 없게 합니다.
    unique("asset_user_id_id_type_unique").on(table.userId, table.id, table.type),
    check("asset_type_check", sql`${table.type} in (${quoted([...ASSET_TYPES])})`),
    check(
      "asset_name_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(MAX_ASSET_NAME_LENGTH))}`,
    ),
  ],
);

/** 자산의 날짜별 기록. 어느 날의 금액은 그날까지의 마지막 기록입니다. */
export const assetRecord = pgTable(
  "asset_record",
  {
    userId: text("user_id").notNull(),
    assetId: uuid("asset_id").notNull(),
    assetType: text("asset_type", { enum: ASSET_TYPES }).notNull(),
    recordedOn: date("recorded_on", { mode: "string" }).notNull(),
    value: won("value"),
    /** 지금까지 넣은 돈. 적지 않았거나 현금과 빚이면 비어 있습니다. */
    principal: bigint("principal", { mode: "number" }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.assetId, table.recordedOn] }),
    foreignKey({
      name: "asset_record_asset_fk",
      columns: [table.userId, table.assetId, table.assetType],
      foreignColumns: [asset.userId, asset.id, asset.type],
    }).onDelete("cascade"),
    check("asset_record_value_check", isAmount(table.value)),
    check("asset_record_principal_check", isAmount(table.principal)),
    check(
      "asset_record_principal_type_check",
      sql`${table.principal} is null or ${table.assetType} in (${quoted(ASSET_TYPES.filter(hasPrincipal))})`,
    ),
    check("asset_record_recorded_on_check", sql`${table.recordedOn} >= ${sql.raw(`'${MIN_EXPENSE_DATE}'`)}`),
  ],
);

/** 지운 자산의 `id`. 늦게 도착한 저장 요청이 지운 자산을 되살리지 않게 합니다. */
export const deletedAsset = pgTable(
  "deleted_asset",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: uuid("id").notNull(),
    deletedAt: time("deleted_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

/** AI 앱을 연결하는 키. 키 값은 저장하지 않고 SHA-256 값만 저장합니다. */
export const mcpKey = pgTable(
  "mcp_key",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    permission: text("permission", { enum: MCP_PERMISSIONS }).notNull(),
    keyHash: text("key_hash").notNull(),
    createdAt: time("created_at").notNull(),
    expiresAt: time("expires_at").notNull(),
    lastUsedOn: date("last_used_on", { mode: "string" }),
    /** 1분 요청 횟수 */
    windowStartedAt: time("window_started_at").notNull(),
    windowCount: integer("window_count").notNull().default(0),
  },
  (table) => [
    unique("mcp_key_key_hash_unique").on(table.keyHash),
    index("mcp_key_user_id_idx").on(table.userId),
    check("mcp_key_permission_check", sql`${table.permission} in (${quoted([...MCP_PERMISSIONS])})`),
    check(
      "mcp_key_name_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(MAX_MCP_KEY_NAME_LENGTH))}`,
    ),
    check("mcp_key_key_hash_check", sql`${table.keyHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/** AI가 읽은 내용을 사용자가 확인할 때까지 잠시 두는 곳. 만료되면 지웁니다. */
export const mcpPrepared = pgTable(
  "mcp_prepared",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    content: jsonb("content").notNull(),
    createdAt: time("created_at").notNull().default(sql`clock_timestamp()`),
    expiresAt: time("expires_at").notNull(),
    savedAt: time("saved_at"),
  },
  (table) => [index("mcp_prepared_user_id_idx").on(table.userId, table.createdAt)],
);
