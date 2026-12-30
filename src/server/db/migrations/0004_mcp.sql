CREATE TABLE "mcp_key" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"permission" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_on" date,
	"window_started_at" timestamp with time zone NOT NULL,
	"window_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "mcp_key_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "mcp_key_permission_check" CHECK ("mcp_key"."permission" in ('read', 'write')),
	CONSTRAINT "mcp_key_name_check" CHECK (char_length("mcp_key"."name") between 1 and 30),
	CONSTRAINT "mcp_key_key_hash_check" CHECK ("mcp_key"."key_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "mcp_prepared" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"saved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mcp_key" ADD CONSTRAINT "mcp_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_prepared" ADD CONSTRAINT "mcp_prepared_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_key_user_id_idx" ON "mcp_key" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_prepared_user_id_idx" ON "mcp_prepared" USING btree ("user_id","created_at");