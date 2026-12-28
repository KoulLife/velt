CREATE TABLE "budget_category" (
	"user_id" text NOT NULL,
	"month" text NOT NULL,
	"category_id" text NOT NULL,
	"position" integer NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "budget_category_user_id_month_category_id_pk" PRIMARY KEY("user_id","month","category_id"),
	CONSTRAINT "budget_category_amount_check" CHECK ("budget_category"."amount" between 0 and 999999999999)
);
--> statement-breakpoint
CREATE TABLE "budget_fixed_cost" (
	"user_id" text NOT NULL,
	"month" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "budget_fixed_cost_user_id_month_position_pk" PRIMARY KEY("user_id","month","position"),
	CONSTRAINT "budget_fixed_cost_name_unique" UNIQUE("user_id","month","name"),
	CONSTRAINT "budget_fixed_cost_amount_check" CHECK ("budget_fixed_cost"."amount" between 0 and 999999999999)
);
--> statement-breakpoint
CREATE TABLE "budget_month" (
	"user_id" text NOT NULL,
	"month" text NOT NULL,
	"start_day" integer NOT NULL,
	"income" bigint NOT NULL,
	"saving" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_month_user_id_month_pk" PRIMARY KEY("user_id","month"),
	CONSTRAINT "budget_month_month_check" CHECK ("budget_month"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "budget_month_start_day_check" CHECK ("budget_month"."start_day" between 1 and 31),
	CONSTRAINT "budget_month_income_check" CHECK ("budget_month"."income" between 0 and 999999999999),
	CONSTRAINT "budget_month_saving_check" CHECK ("budget_month"."saving" between 0 and 999999999999)
);
--> statement-breakpoint
CREATE TABLE "category" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_user_id_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "category_user_id_id_unique" UNIQUE("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "budget_category" ADD CONSTRAINT "budget_category_month_fk" FOREIGN KEY ("user_id","month") REFERENCES "public"."budget_month"("user_id","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_category" ADD CONSTRAINT "budget_category_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."category"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_fixed_cost" ADD CONSTRAINT "budget_fixed_cost_month_fk" FOREIGN KEY ("user_id","month") REFERENCES "public"."budget_month"("user_id","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_month" ADD CONSTRAINT "budget_month_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_category_category_idx" ON "budget_category" USING btree ("user_id","category_id");