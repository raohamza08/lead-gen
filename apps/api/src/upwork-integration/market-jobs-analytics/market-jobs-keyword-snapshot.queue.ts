import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Queue } from "bullmq";
import { DEFAULT_QUEUE_JOB_OPTIONS, getRedisConnection, QUEUE_NAMES } from "../../common/queue/redis-connection";

/** Once daily at 12:00 PM PKT (Part: all-categories keyword research
 *  rebuild, 2026-12-08, explicit user request). PKT (Asia/Karachi) is a
 *  fixed UTC+5 with no DST, so "12:00 PM PKT" converts to a single constant
 *  UTC cron expression -- "07:00 UTC" -- rather than needing an IANA
 *  timezone-aware cron library. BullMQ's `repeat.pattern` is evaluated in
 *  UTC by default, which is exactly what's wanted here. */
export const MARKET_JOBS_KEYWORD_SNAPSHOT_CRON_UTC = "0 7 * * *";

@Injectable()
export class MarketJobsKeywordSnapshotQueue implements OnModuleInit, OnModuleDestroy {
  private readonly queue: Queue;

  constructor() {
    this.queue = new Queue(QUEUE_NAMES.MARKET_JOBS_KEYWORD_SNAPSHOT, {
      connection: getRedisConnection(),
      defaultJobOptions: DEFAULT_QUEUE_JOB_OPTIONS,
    });
  }

  async onModuleInit() {
    await this.queue.add(
      "tick",
      {},
      { repeat: { pattern: MARKET_JOBS_KEYWORD_SNAPSHOT_CRON_UTC }, jobId: "market-jobs-keyword-snapshot-tick" },
    );
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
