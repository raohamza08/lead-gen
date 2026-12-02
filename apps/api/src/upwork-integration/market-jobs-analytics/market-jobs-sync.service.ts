import { Injectable, Logger } from "@nestjs/common";
import { UpworkApiConnection } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { UpworkGraphQLClient } from "../shared/upwork-graphql.client";
import { UpworkApiConnectionService } from "../connection/upwork-api-connection.service";

/** Safety overlap on the incremental walk (Part: Job Market Analytics,
 *  2026-12-01) -- RECENCY-sorted pagination against a live, constantly
 *  -changing marketplace uses a plain numeric offset cursor, not a stable
 *  opaque one (confirmed live: the same offset can point at a slightly
 *  different job between two requests a few seconds apart, as new postings
 *  stream in ahead of it). Re-walking a few minutes of overlap on every
 *  tick is harmless -- every row is upserted on the real Upwork job id --
 *  and far safer than trusting the offset to be exactly stable. */
const OVERLAP_MS = 10 * 60 * 1000;

/** Hard ceiling on pages walked per tick -- a genuine safety valve, not an
 *  expected limit. At 100/page this is 5,000 postings/hour; if the real
 *  marketplace ever posts faster than that this sync falls behind by
 *  design rather than looping indefinitely on one tick. */
const MAX_PAGES_PER_TICK = 50;
const PAGE_SIZE = 100;

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Job Market Analytics sync (Part: Job Market Analytics, 2026-12-01,
 * explicit user request — "store every new job posted on Upwork" across
 * all categories, for a dashboard analyzing posting volume by week/month,
 * niche, skill demand, and time-of-day). Same per-connection sync shape as
 * every other upwork-integration domain, driven by
 * MarketJobsSyncWorker's hourly tick.
 *
 * Deliberately separate from UpworkMarketplaceJobsService (the existing
 * live, no-storage search) — that service's own docblock explains why bulk
 * sync was ruled out for ITS purpose (an always-fresh on-demand search has
 * no use for stale stored rows). This sync exists for the opposite need:
 * historical trend analysis genuinely requires persisted history a live
 * search can never provide ("what was posted last month" has no live-query
 * answer). Both read the same real `marketplaceJobPostingsSearch` query via
 * the same shared UpworkGraphQLClient.searchMarketplaceJobs method, just
 * with RECENCY sort here instead of relevance.
 */
@Injectable()
export class MarketJobsSyncService {
  private readonly logger = new Logger(MarketJobsSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connection: UpworkApiConnectionService,
    private readonly graphql: UpworkGraphQLClient,
  ) {}

  async syncConnection(connectionRow: UpworkApiConnection): Promise<void> {
    try {
      await this.connection.withFreshTokenOnAuthFailure(connectionRow.orgId, async ({ accessToken, organizationId }) => {
        const mostRecent = await this.prisma.upworkMarketJobPosting.findFirst({
          where: { orgId: connectionRow.orgId },
          orderBy: { publishedDateTime: "desc" },
          select: { publishedDateTime: true },
        });
        // No overlap floor on the very first sync -- there's nothing to
        // overlap with, and a floor of "now minus 10 minutes" would make
        // the first run only ever capture ~10 minutes of history instead
        // of walking back to build real initial coverage.
        const stopAt = mostRecent ? new Date(mostRecent.publishedDateTime.getTime() - OVERLAP_MS) : null;

        let after: string | null = null;
        let pagesWalked = 0;
        let upserted = 0;
        let reachedStop = false;

        while (pagesWalked < MAX_PAGES_PER_TICK && !reachedStop) {
          const page = await this.graphql.searchMarketplaceJobs(accessToken, organizationId, null, PAGE_SIZE, after, "RECENCY");
          pagesWalked++;

          if (page.edges.length === 0) break;

          await this.prisma.$transaction(
            page.edges.map((e) => {
              const node = e.node;
              const published = toDate(node.publishedDateTime) ?? new Date();
              // hourlyBudgetType's presence, not amount's (Part: Job Market
              // Analytics, 2026-12-01) -- the same real discriminator
              // UpworkMarketplaceJobsService.search's own docblock already
              // confirmed live: a fixed-price job's `amount.rawValue` comes
              // back as the misleading non-null string "0.0" for an hourly
              // job too.
              const isHourly = node.hourlyBudgetType != null;
              // Same "0.0" placeholder problem UpworkMarketplaceJobsService.
              // search's own docblock documents for the live search path --
              // weeklyBudget comes back as the literal string "0.0" for
              // every job regardless of type, never a real figure, so it's
              // stored as "not actually provided" rather than a fabricated
              // $0.0/week (Part: Job Search filter overhaul, 2026-12-02).
              const weeklyBudgetRaw =
                node.weeklyBudget?.rawValue != null && node.weeklyBudget.rawValue !== "0.0" ? node.weeklyBudget.rawValue : null;
              const toNum = (v: string | null | undefined): number | null => {
                if (v == null) return null;
                const n = Number(v);
                return Number.isFinite(n) ? n : null;
              };
              const data = {
                recordNumber: node.recordNumber ?? null,
                title: node.title,
                description: node.description,
                category: node.category,
                subcategory: node.subcategory,
                skills: node.skills.map((s) => s.name),
                experienceLevel: node.experienceLevel,
                pricingType: isHourly ? "HOURLY" : "FIXED",
                duration: node.duration,
                durationLabel: node.durationLabel,
                engagement: node.engagement,
                fixedAmountRaw: isHourly ? null : (node.amount?.rawValue ?? null),
                fixedAmountCurrency: isHourly ? null : (node.amount?.currency ?? null),
                fixedAmountValue: isHourly ? null : toNum(node.amount?.rawValue),
                hourlyBudgetMinRaw: node.hourlyBudgetMin?.rawValue ?? null,
                hourlyBudgetMaxRaw: node.hourlyBudgetMax?.rawValue ?? null,
                hourlyBudgetMinValue: toNum(node.hourlyBudgetMin?.rawValue),
                hourlyBudgetMaxValue: toNum(node.hourlyBudgetMax?.rawValue),
                hourlyBudgetType: node.hourlyBudgetType,
                weeklyBudgetRaw,
                ciphertext: node.ciphertext ?? null,
                preferredFreelancerLocation: node.preferredFreelancerLocation ?? [],
                preferredFreelancerLocationMandatory: node.preferredFreelancerLocationMandatory ?? false,
                applied: node.applied ?? false,
                invitesSent: node.job?.activityStat?.jobActivity?.invitesSent ?? null,
                totalInvitedToInterview: node.job?.activityStat?.jobActivity?.totalInvitedToInterview ?? null,
                totalUnansweredInvites: node.job?.activityStat?.jobActivity?.totalUnansweredInvites ?? null,
                avgBidRateDisplay: node.job?.activityStat?.applicationsBidStats?.avgRateBid?.displayValue ?? null,
                minBidRateDisplay: node.job?.activityStat?.applicationsBidStats?.minRateBid?.displayValue ?? null,
                maxBidRateDisplay: node.job?.activityStat?.applicationsBidStats?.maxRateBid?.displayValue ?? null,
                totalApplicants: node.totalApplicants,
                freelancersToHire: node.freelancersToHire,
                enterprise: node.enterprise,
                premium: node.premium,
                clientCountry: node.client?.location?.country ?? null,
                clientTotalSpentDisplay: node.client?.totalSpent?.displayValue ?? null,
                clientTotalHires: node.client?.totalHires ?? null,
                clientTotalPostedJobs: node.client?.totalPostedJobs ?? null,
                clientTotalReviews: node.client?.totalReviews ?? null,
                clientTotalFeedback: node.client?.totalFeedback ?? null,
                clientVerificationStatus: node.client?.verificationStatus ?? null,
                createdDateTime: toDate(node.createdDateTime) ?? published,
                publishedDateTime: published,
                renewedDateTime: toDate(node.renewedDateTime),
              };
              return this.prisma.upworkMarketJobPosting.upsert({
                where: { orgId_upworkJobId: { orgId: connectionRow.orgId, upworkJobId: node.id } },
                create: { orgId: connectionRow.orgId, upworkJobId: node.id, ...data },
                update: data,
              });
            }),
          );
          upserted += page.edges.length;

          const oldestOnPage = page.edges.reduce<Date | null>((min, e) => {
            const d = toDate(e.node.publishedDateTime);
            if (!d) return min;
            return !min || d < min ? d : min;
          }, null);
          if (stopAt && oldestOnPage && oldestOnPage <= stopAt) {
            reachedStop = true;
          }
          if (!page.pageInfo?.hasNextPage) break;
          after = page.pageInfo.endCursor;
        }

        this.logger.log(`Job market sync for org ${connectionRow.orgId}: ${upserted} posting(s) upserted across ${pagesWalked} page(s)`);
      });
      await this.prisma.upworkApiConnection.update({
        where: { id: connectionRow.id },
        data: { lastSyncAt: new Date(), lastSyncError: null },
      });
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      this.logger.warn(`Job market sync failed for org ${connectionRow.orgId}: ${message}`);
      await this.prisma.upworkApiConnection.update({
        where: { id: connectionRow.id },
        data: { lastSyncError: message },
      });
      throw err;
    }
  }
}
