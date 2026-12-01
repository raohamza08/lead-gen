-- CreateTable
CREATE TABLE "upwork_market_job_postings" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "upwork_job_id" TEXT NOT NULL,
    "record_number" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT,
    "subcategory" TEXT,
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "experience_level" TEXT,
    "pricing_type" TEXT NOT NULL,
    "duration_label" TEXT,
    "engagement" TEXT,
    "fixed_amount_raw" TEXT,
    "fixed_amount_currency" TEXT,
    "hourly_budget_min_raw" TEXT,
    "hourly_budget_max_raw" TEXT,
    "total_applicants" INTEGER,
    "freelancers_to_hire" INTEGER,
    "enterprise" BOOLEAN NOT NULL DEFAULT false,
    "premium" BOOLEAN NOT NULL DEFAULT false,
    "client_country" TEXT,
    "client_total_spent_display" TEXT,
    "client_total_hires" INTEGER,
    "client_total_posted_jobs" INTEGER,
    "client_total_reviews" INTEGER,
    "client_total_feedback" DOUBLE PRECISION,
    "client_verification_status" TEXT,
    "created_date_time" TIMESTAMP(3) NOT NULL,
    "published_date_time" TIMESTAMP(3) NOT NULL,
    "renewed_date_time" TIMESTAMP(3),
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "upwork_market_job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "upwork_market_job_postings_org_id_upwork_job_id_key" ON "upwork_market_job_postings"("org_id", "upwork_job_id");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_published_date_time_idx" ON "upwork_market_job_postings"("org_id", "published_date_time");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_category_idx" ON "upwork_market_job_postings"("org_id", "category");

-- CreateIndex
CREATE INDEX "upwork_market_job_postings_org_id_pricing_type_idx" ON "upwork_market_job_postings"("org_id", "pricing_type");

-- AddForeignKey
ALTER TABLE "upwork_market_job_postings" ADD CONSTRAINT "upwork_market_job_postings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
