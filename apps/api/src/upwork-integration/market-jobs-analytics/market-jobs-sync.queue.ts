import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Queue } from "bullmq";
import { DEFAULT_QUEUE_JOB_OPTIONS, getRedisConnection, QUEUE_NAMES } from "../../common/queue/redis-connection";

/** Hourly (Part: Job Market Analytics, 2026-12-01, explicit user choice
 *  between 15-minute and hourly cadence). */
export const UPWORK_MARKET_JOBS_SYNC_INTERVAL_MS = 60 * 60 * 1000;

@Injectable()
export class MarketJobsSyncQueue implements OnModuleInit, OnModuleDestroy {
  private readonly queue: Queue;

  constructor() {
    this.queue = new Queue(QUEUE_NAMES.UPWORK_MARKET_JOBS_SYNC, { connection: getRedisConnection(), defaultJobOptions: DEFAULT_QUEUE_JOB_OPTIONS });
  }

  async onModuleInit() {
    await this.queue.add(
      "tick",
      {},
      { repeat: { every: UPWORK_MARKET_JOBS_SYNC_INTERVAL_MS }, jobId: "upwork-market-jobs-sync-tick" },
    );
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
