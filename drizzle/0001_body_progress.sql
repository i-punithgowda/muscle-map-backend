CREATE TABLE "body_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"weight_kg" double precision,
	"body_fat_pct" double precision,
	"measurements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "body_profile" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"sex" text,
	"birth_year" smallint,
	"height_cm" double precision,
	"activity_level" text,
	"bmi_scale" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "body_profile_single_row" CHECK ("body_profile"."id" = 1),
	CONSTRAINT "body_profile_sex_valid" CHECK ("body_profile"."sex" IS NULL OR "body_profile"."sex" IN ('male', 'female'))
);
--> statement-breakpoint
CREATE INDEX "body_logs_date_idx" ON "body_logs" USING btree ("date");