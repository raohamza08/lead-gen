-- AlterTable
ALTER TABLE "users" ADD COLUMN "job_market_analytics_access" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "upwork_market_job_postings"
  ADD COLUMN "duration" TEXT,
  ADD COLUMN "fixed_amount_value" DOUBLE PRECISION,
  ADD COLUMN "hourly_budget_min_value" DOUBLE PRECISION,
  ADD COLUMN "hourly_budget_max_value" DOUBLE PRECISION,
  ADD COLUMN "ciphertext" TEXT,
  ADD COLUMN "hourly_budget_type" TEXT,
  ADD COLUMN "weekly_budget_raw" TEXT,
  ADD COLUMN "preferred_freelancer_location" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "preferred_freelancer_location_mandatory" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "applied" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "invites_sent" INTEGER,
  ADD COLUMN "total_invited_to_interview" INTEGER,
  ADD COLUMN "total_unanswered_invites" INTEGER,
  ADD COLUMN "avg_bid_rate_display" TEXT,
  ADD COLUMN "min_bid_rate_display" TEXT,
  ADD COLUMN "max_bid_rate_display" TEXT;

-- Backfill the numeric mirrors for rows synced before this migration, so
-- existing data is immediately usable by the new price-slider filter
-- instead of showing as "no budget" until their next hourly re-sync.
UPDATE "upwork_market_job_postings" SET "fixed_amount_value" = "fixed_amount_raw"::DOUBLE PRECISION
  WHERE "fixed_amount_raw" IS NOT NULL AND "fixed_amount_raw" ~ '^[0-9]+(\.[0-9]+)?$';
UPDATE "upwork_market_job_postings" SET "hourly_budget_min_value" = "hourly_budget_min_raw"::DOUBLE PRECISION
  WHERE "hourly_budget_min_raw" IS NOT NULL AND "hourly_budget_min_raw" ~ '^[0-9]+(\.[0-9]+)?$';
UPDATE "upwork_market_job_postings" SET "hourly_budget_max_value" = "hourly_budget_max_raw"::DOUBLE PRECISION
  WHERE "hourly_budget_max_raw" IS NOT NULL AND "hourly_budget_max_raw" ~ '^[0-9]+(\.[0-9]+)?$';

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_experience_level_idx" ON "upwork_market_job_postings"("org_id", "experience_level");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_fixed_amount_value_idx" ON "upwork_market_job_postings"("org_id", "fixed_amount_value");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_hourly_budget_min_value_idx" ON "upwork_market_job_postings"("org_id", "hourly_budget_min_value");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_total_applicants_idx" ON "upwork_market_job_postings"("org_id", "total_applicants");
