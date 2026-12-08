import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Worker } from "bullmq";
import { PrismaService } from "../../common/prisma/prisma.service";
import { getRedisConnection, QUEUE_NAMES } from "../../common/queue/redis-connection";
import { MarketJobsKeywordSnapshotService } from "./market-jobs-keyword-snapshot.service";

/** Consumes MarketJobsKeywordSnapshotQueue's daily 12pm-PKT tick (Part:
 *  all-categories keyword research rebuild, 2026-12-08) -- same "walk
 *  every CONNECTED connection sequentially, one failure doesn't block the
 *  rest" shape as every other Upwork sync worker (e.g.
 *  MarketJobsSyncWorker). */
@Injectable()
export class MarketJobsKeywordSnapshotWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MarketJobsKeywordSnapshotWorker.name);
  private worker?: Worker;

  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: MarketJobsKeywordSnapshotService,
  ) {}

  onModuleInit() {
    this.worker = new Worker(QUEUE_NAMES.MARKET_JOBS_KEYWORD_SNAPSHOT, () => this.tick(), {
      connection: getRedisConnection(),
      concurrency: 1,
    });
    this.worker.on("failed", (job, err) => {
      this.logger.error(`market-jobs-keyword-snapshot tick failed: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  private async tick() {
    const connections = await this.prisma.upworkApiConnection.findMany({ where: { status: "CONNECTED" } });
    for (const connection of connections) {
      try {
        await this.snapshots.refreshAllForOrg(connection.orgId);
      } catch (err) {
        this.logger.warn(`Keyword snapshot refresh failed for org ${connection.orgId}: ${(err as Error).message}`);
      }
    }
  }
}
