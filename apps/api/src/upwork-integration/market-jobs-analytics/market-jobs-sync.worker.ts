import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Worker } from "bullmq";
import { PrismaService } from "../../common/prisma/prisma.service";
import { getRedisConnection, QUEUE_NAMES } from "../../common/queue/redis-connection";
import { MarketJobsSyncService } from "./market-jobs-sync.service";

/** Consumes MarketJobsSyncQueue's repeatable tick (Part: Job Market
 *  Analytics, 2026-12-01) -- same "walk every CONNECTED connection
 *  sequentially, one failure doesn't block the rest" shape as every other
 *  Upwork sync worker. */
@Injectable()
export class MarketJobsSyncWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MarketJobsSyncWorker.name);
  private worker?: Worker;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: MarketJobsSyncService,
  ) {}

  onModuleInit() {
    this.worker = new Worker(QUEUE_NAMES.UPWORK_MARKET_JOBS_SYNC, () => this.tick(), {
      connection: getRedisConnection(),
      concurrency: 1,
    });
    this.worker.on("failed", (job, err) => {
      this.logger.error(`upwork-market-jobs-sync tick failed: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  private async tick() {
    const connections = await this.prisma.upworkApiConnection.findMany({ where: { status: "CONNECTED" } });
    for (const connection of connections) {
      try {
        await this.sync.syncConnection(connection);
      } catch (err) {
        this.logger.warn(`Job market sync failed for org ${connection.orgId}: ${(err as Error).message}`);
      }
    }
  }
}
