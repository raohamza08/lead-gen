import { Module } from "@nestjs/common";
import { UpworkSharedModule } from "../shared/upwork-shared.module";
import { UpworkConnectionModule } from "../connection/connection.module";
import { MarketJobsAnalyticsController } from "./market-jobs-analytics.controller";
import { MarketJobsAnalyticsService } from "./market-jobs-analytics.service";
import { MarketJobsSyncQueue } from "./market-jobs-sync.queue";
import { MarketJobsSyncWorker } from "./market-jobs-sync.worker";
import { MarketJobsSyncService } from "./market-jobs-sync.service";

/** Job Market Analytics domain (Part: Job Market Analytics, 2026-12-01,
 *  explicit user request) -- LIVE. Self-contained, same shape as every
 *  other live domain module (compare UpworkTransactionsModule). */
@Module({
  imports: [UpworkSharedModule, UpworkConnectionModule],
  controllers: [MarketJobsAnalyticsController],
  providers: [MarketJobsAnalyticsService, MarketJobsSyncQueue, MarketJobsSyncWorker, MarketJobsSyncService],
  exports: [MarketJobsAnalyticsService],
})
export class MarketJobsAnalyticsModule {}
