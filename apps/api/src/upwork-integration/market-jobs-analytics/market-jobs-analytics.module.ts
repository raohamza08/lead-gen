import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { UpworkSharedModule } from "../shared/upwork-shared.module";
import { UpworkConnectionModule } from "../connection/connection.module";
import { MarketJobsAnalyticsController } from "./market-jobs-analytics.controller";
import { MarketJobsAnalyticsService } from "./market-jobs-analytics.service";
import { MarketJobsSyncQueue } from "./market-jobs-sync.queue";
import { MarketJobsSyncWorker } from "./market-jobs-sync.worker";
import { MarketJobsSyncService } from "./market-jobs-sync.service";
import { MarketJobsSearchService } from "./market-jobs-search.service";
import { JobMarketPasswordService } from "./job-market-password.service";
import { JobMarketUnlockGuard } from "./job-market-unlock.guard";
import { MarketJobsKeywordSnapshotService } from "./market-jobs-keyword-snapshot.service";
import { MarketJobsKeywordSnapshotQueue } from "./market-jobs-keyword-snapshot.queue";
import { MarketJobsKeywordSnapshotWorker } from "./market-jobs-keyword-snapshot.worker";

/** Job Market Analytics domain (Part: Job Market Analytics, 2026-12-01,
 *  explicit user request) -- LIVE. Self-contained, same shape as every
 *  other live domain module (compare UpworkTransactionsModule).
 *  JwtModule.register({}) (Part: password-gate, 2026-12-02) -- same
 *  per-call-secret shape AuthModule/RealtimeModule already register their
 *  own copy of, needed here for JobMarketPasswordService's unlock token. */
@Module({
  imports: [UpworkSharedModule, UpworkConnectionModule, JwtModule.register({})],
  controllers: [MarketJobsAnalyticsController],
  providers: [
    MarketJobsAnalyticsService,
    MarketJobsSyncQueue,
    MarketJobsSyncWorker,
    MarketJobsSyncService,
    MarketJobsSearchService,
    JobMarketPasswordService,
    JobMarketUnlockGuard,
    MarketJobsKeywordSnapshotService,
    MarketJobsKeywordSnapshotQueue,
    MarketJobsKeywordSnapshotWorker,
  ],
  exports: [MarketJobsAnalyticsService],
})
export class MarketJobsAnalyticsModule {}
