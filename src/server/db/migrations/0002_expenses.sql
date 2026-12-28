CREATE TABLE "deleted_expense" (
	"user_id" text NOT NULL,
	"id" uuid NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deleted_expense_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "expense" (
	"user_id" text NOT NULL,
	"id" uuid NOT NULL,
	"category_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"spent_on" date NOT NULL,
	"memo" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "expense_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "expense_amount_check" CHECK ("expense"."amount" between 1 and 999999999999),
	CONSTRAINT "expense_spent_on_check" CHECK ("expense"."spent_on" >= '2000-01-01'),
	CONSTRAINT "expense_memo_check" CHECK (char_length("expense"."memo") <= 100)
);
--> statement-breakpoint
ALTER TABLE "deleted_expense" ADD CONSTRAINT "deleted_expense_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."category"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_user_id_spent_on_idx" ON "expense" USING btree ("user_id","spent_on","created_at");