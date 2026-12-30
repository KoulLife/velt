CREATE TABLE "asset" (
	"user_id" text NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_user_id_id_pk" PRIMARY KEY("user_id","id"),
	CONSTRAINT "asset_user_id_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "asset_user_id_id_type_unique" UNIQUE("user_id","id","type"),
	CONSTRAINT "asset_type_check" CHECK ("asset"."type" in ('cash', 'saving', 'invest', 'other', 'debt')),
	CONSTRAINT "asset_name_check" CHECK (char_length("asset"."name") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "asset_record" (
	"user_id" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"asset_type" text NOT NULL,
	"recorded_on" date NOT NULL,
	"value" bigint NOT NULL,
	"principal" bigint,
	CONSTRAINT "asset_record_user_id_asset_id_recorded_on_pk" PRIMARY KEY("user_id","asset_id","recorded_on"),
	CONSTRAINT "asset_record_value_check" CHECK ("asset_record"."value" between 0 and 999999999999),
	CONSTRAINT "asset_record_principal_check" CHECK ("asset_record"."principal" between 0 and 999999999999),
	CONSTRAINT "asset_record_principal_type_check" CHECK ("asset_record"."principal" is null or "asset_record"."asset_type" in ('saving', 'invest', 'other')),
	CONSTRAINT "asset_record_recorded_on_check" CHECK ("asset_record"."recorded_on" >= '2000-01-01')
);
--> statement-breakpoint
CREATE TABLE "deleted_asset" (
	"user_id" text NOT NULL,
	"id" uuid NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deleted_asset_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_record" ADD CONSTRAINT "asset_record_asset_fk" FOREIGN KEY ("user_id","asset_id","asset_type") REFERENCES "public"."asset"("user_id","id","type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deleted_asset" ADD CONSTRAINT "deleted_asset_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;