import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Worker } from "bullmq";
import { NotificationCategory } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { getRedisConnection, QUEUE_NAMES } from "../../common/queue/redis-connection";
import { NotificationsService } from "../../notifications/notifications.service";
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
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.worker = new Worker(QUEUE_NAMES.MARKET_JOBS_KEYWORD_SNAPSHOT, () => this.tick(), {
      connection: getRedisConnection(),
      concurrency: 1,
      // Part: OOM incident #2/#3 resilience fix, 2026-12-16 -- a crashed
      // process (V8 heap OOM, a hard abort) never gets the chance to mark
      // its own job failed, so without this BullMQ's stalled-job recovery
      // handed the same unfinished job back on EVERY restart, forever
      // (1,479 then 352 then 315 restarts across three real incidents).
      // After 2 stalled-recovery attempts, BullMQ now marks the job
      // permanently failed instead of looping -- turns an unbounded crash
      // loop into one failed run, surfaced below, retried on the next
      // normal schedule. This is defense-in-depth independent of the
      // memory fix in MarketJobsKeywordSnapshotService -- it caps the
      // BLAST RADIUS of any future bug in this job, known or not.
      maxStalledCount: 2,
    });
    this.worker.on("failed", (job, err) => {
      this.logger.error(`market-jobs-keyword-snapshot tick failed: ${err.message}`);
      this.notifyFailure(err).catch((notifyErr) =>
        this.logger.error(`Failed to notify about keyword-snapshot failure: ${(notifyErr as Error).message}`),
      );
    });
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  /** Surfaces a permanently-failed tick to every org this job runs for --
   *  previously silent (only a log line nobody was watching), which is how
   *  three separate multi-hundred-restart crash loops went unnoticed for
   *  hours until a user reported the dashboard being down. */
  private async notifyFailure(err: Error): Promise<void> {
    const connections = await this.prisma.upworkApiConnection.findMany({
      where: { status: "CONNECTED" },
      select: { orgId: true },
    });
    for (const { orgId } of connections) {
      await this.notifications.notify(orgId, {
        category: NotificationCategory.UPWORK,
        type: "MARKET_JOBS_KEYWORD_SNAPSHOT_FAILED",
        severity: "ERROR",
        title: "Keyword Research refresh failed",
        message: `Today's Job Market Analytics keyword research refresh failed and won't retry until the next scheduled run: ${err.message}`,
        actionUrl: "/upwork-agency/job-market",
      });
    }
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
