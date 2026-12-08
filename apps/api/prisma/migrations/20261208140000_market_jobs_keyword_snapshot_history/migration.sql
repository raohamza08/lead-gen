-- CreateTable
CREATE TABLE "market_jobs_keyword_snapshot_history" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "range_key" TEXT NOT NULL,
    "range_from" TIMESTAMP(3) NOT NULL,
    "range_to" TIMESTAMP(3) NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "total_job_count" INTEGER NOT NULL,
    "category_count" INTEGER NOT NULL,
    "subcategory_count" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "market_jobs_keyword_snapshot_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "market_jobs_keyword_snapshot_history_org_id_range_key_gen_idx" ON "market_jobs_keyword_snapshot_history"("org_id", "range_key", "generated_at");

-- AddForeignKey
ALTER TABLE "market_jobs_keyword_snapshot_history" ADD CONSTRAINT "market_jobs_keyword_snapshot_history_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
