-- CreateTable
CREATE TABLE "market_jobs_keyword_snapshots" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "range_key" TEXT NOT NULL,
    "range_from" TIMESTAMP(3) NOT NULL,
    "range_to" TIMESTAMP(3) NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data" JSONB NOT NULL,

    CONSTRAINT "market_jobs_keyword_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "market_jobs_keyword_snapshots_org_id_range_key_key" ON "market_jobs_keyword_snapshots"("org_id", "range_key");

-- AddForeignKey
ALTER TABLE "market_jobs_keyword_snapshots" ADD CONSTRAINT "market_jobs_keyword_snapshots_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
