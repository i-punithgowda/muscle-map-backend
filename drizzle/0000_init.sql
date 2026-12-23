CREATE TABLE "app_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"schema_version" integer DEFAULT 2 NOT NULL,
	"active_version_id" text,
	"settings" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_state_single_row" CHECK ("app_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "custom_exercises" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"equipment" text NOT NULL,
	"primary_muscles" text[] NOT NULL,
	"secondary_muscles" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "planned_exercises" (
	"id" serial PRIMARY KEY NOT NULL,
	"day_id" integer NOT NULL,
	"position" smallint NOT NULL,
	"client_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"target_sets" smallint NOT NULL,
	"rep_min" smallint NOT NULL,
	"rep_max" smallint NOT NULL,
	"target_weight_kg" double precision
);
--> statement-breakpoint
CREATE TABLE "programme_days" (
	"id" serial PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"day_index" smallint NOT NULL,
	"rest" boolean NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "programme_days_day_index_range" CHECK ("programme_days"."day_index" BETWEEN 0 AND 6)
);
--> statement-breakpoint
CREATE TABLE "programme_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"programme_id" text NOT NULL,
	"number" integer NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_versions_number_positive" CHECK ("programme_versions"."number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "programmes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"split" text,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_exercises" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"position" smallint NOT NULL,
	"client_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"target_sets" smallint,
	"target_rep_min" smallint,
	"target_rep_max" smallint,
	"target_weight_kg" double precision
);
--> statement-breakpoint
CREATE TABLE "set_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_exercise_id" integer NOT NULL,
	"position" smallint NOT NULL,
	"client_id" text NOT NULL,
	"weight_kg" double precision,
	"reps" smallint,
	"completed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workout_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"programme_id" text,
	"programme_name" text,
	"version_id" text,
	"version_number" integer,
	"day_index" smallint,
	"notes" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workout_sessions_status_valid" CHECK ("workout_sessions"."status" IN ('in_progress', 'completed'))
);
--> statement-breakpoint
ALTER TABLE "app_state" ADD CONSTRAINT "app_state_active_version_id_programme_versions_id_fk" FOREIGN KEY ("active_version_id") REFERENCES "public"."programme_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planned_exercises" ADD CONSTRAINT "planned_exercises_day_id_programme_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."programme_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_days" ADD CONSTRAINT "programme_days_version_id_programme_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."programme_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_versions" ADD CONSTRAINT "programme_versions_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_exercises" ADD CONSTRAINT "session_exercises_session_id_workout_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."workout_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_logs" ADD CONSTRAINT "set_logs_session_exercise_id_session_exercises_id_fk" FOREIGN KEY ("session_exercise_id") REFERENCES "public"."session_exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "planned_exercises_day_idx" ON "planned_exercises" USING btree ("day_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_days_version_day_uq" ON "programme_days" USING btree ("version_id","day_index");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_versions_programme_number_uq" ON "programme_versions" USING btree ("programme_id","number");--> statement-breakpoint
CREATE INDEX "session_exercises_session_idx" ON "session_exercises" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "session_exercises_exercise_idx" ON "session_exercises" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "set_logs_session_exercise_idx" ON "set_logs" USING btree ("session_exercise_id");--> statement-breakpoint
CREATE INDEX "workout_sessions_date_idx" ON "workout_sessions" USING btree ("date");