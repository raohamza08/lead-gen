import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { MarketJobsSearchQueryDto } from "./dto/market-jobs-search-query.dto";
import { humanizeSkill } from "./market-jobs-analytics.service";

const DEFAULT_PAGE_SIZE = 25;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Job Search (Part: Job Search filter overhaul, 2026-12-02, explicit user
 * request — the Marketplace Jobs page's old client-side filtering only ever
 * narrowed down whatever single page of ~25-50 jobs the live Upwork search
 * had already loaded, both missing real matches further back AND still
 * capped by Upwork's own 5,000-offset pagination ceiling on any one query
 * (see [[upwork-api-pagination-cap]]). This service queries the SAME
 * already-synced `UpworkMarketJobPosting` table Job Market Analytics reads
 * (hourly-synced, every category, no per-query offset cap since it's our
 * own Postgres) with real WHERE/COUNT/LIMIT/OFFSET, so every filter
 * combination — or no filter at all — can page through literally every
 * matching row, not just whatever happened to load first.
 */
@Injectable()
export class MarketJobsSearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(orgId: string, query: MarketJobsSearchQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;

    const and: Prisma.UpworkMarketJobPostingWhereInput[] = [];

    if (query.q?.trim()) {
      const term = query.q.trim();
      and.push({
        OR: [
          { title: { contains: term, mode: "insensitive" } },
          { description: { contains: term, mode: "insensitive" } },
          { skills: { has: term.toLowerCase() } },
        ],
      });
    }
    if (query.category?.length) and.push({ category: { in: query.category } });
    if (query.subcategory?.length) and.push({ subcategory: { in: query.subcategory } });
    if (query.experienceLevel?.length) and.push({ experienceLevel: { in: query.experienceLevel } });
    if (query.duration?.length) and.push({ duration: { in: query.duration } });
    if (query.engagement?.length) and.push({ engagement: { in: query.engagement } });
    if (query.country?.length) and.push({ clientCountry: { in: query.country } });
    if (query.skills?.length) and.push({ skills: { hasSome: query.skills.map((s) => s.toLowerCase()) } });
    if (query.pricingType && query.pricingType !== "ALL") and.push({ pricingType: query.pricingType });

    // Budget slider (Part: explicit user request — "jahan price hai wahan
    // slider ka option") -- a FIXED job's single value vs. an HOURLY job's
    // min/max range are different shapes, so this is an OR of two
    // range-aware conditions rather than one shared numeric column.
    if (query.priceMin != null || query.priceMax != null) {
      const fixedCond: Prisma.UpworkMarketJobPostingWhereInput = {
        pricingType: "FIXED",
        fixedAmountValue: {
          ...(query.priceMin != null ? { gte: query.priceMin } : {}),
          ...(query.priceMax != null ? { lte: query.priceMax } : {}),
        },
      };
      const hourlyCond: Prisma.UpworkMarketJobPostingWhereInput = {
        pricingType: "HOURLY",
        AND: [
          query.priceMax != null ? { hourlyBudgetMinValue: { lte: query.priceMax } } : {},
          query.priceMin != null ? { hourlyBudgetMaxValue: { gte: query.priceMin } } : {},
        ],
      };
      if (query.pricingType === "FIXED") and.push(fixedCond);
      else if (query.pricingType === "HOURLY") and.push(hourlyCond);
      else and.push({ OR: [fixedCond, hourlyCond] });
    }

    if (query.postedWithinHours != null) {
      and.push({ publishedDateTime: { gte: new Date(Date.now() - query.postedWithinHours * HOUR_MS) } });
    }
    if (query.postedAfter) and.push({ publishedDateTime: { gte: new Date(query.postedAfter) } });
    if (query.postedBefore) and.push({ publishedDateTime: { lte: new Date(query.postedBefore) } });

    if (query.paymentVerifiedOnly) and.push({ clientVerificationStatus: "VERIFIED" });
    if (query.enterpriseOnly) and.push({ enterprise: true });
    if (query.minClientHires != null) and.push({ clientTotalHires: { gte: query.minClientHires } });
    if (query.maxApplicants != null) and.push({ totalApplicants: { lte: query.maxApplicants } });

    const where: Prisma.UpworkMarketJobPostingWhereInput = { orgId, ...(and.length ? { AND: and } : {}) };

    const orderBy: Prisma.UpworkMarketJobPostingOrderByWithRelationInput[] = (() => {
      switch (query.sortBy) {
        case "OLDEST":
          return [{ publishedDateTime: "asc" }];
        case "BUDGET_HIGH":
          return [{ fixedAmountValue: "desc" }, { hourlyBudgetMaxValue: "desc" }];
        case "BUDGET_LOW":
          return [{ fixedAmountValue: "asc" }, { hourlyBudgetMinValue: "asc" }];
        case "APPLICANTS_LOW":
          return [{ totalApplicants: "asc" }];
        case "APPLICANTS_HIGH":
          return [{ totalApplicants: "desc" }];
        case "NEWEST":
        default:
          return [{ publishedDateTime: "desc" }];
      }
    })();

    const [total, rows] = await Promise.all([
      this.prisma.upworkMarketJobPosting.count({ where }),
      this.prisma.upworkMarketJobPosting.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      jobs: rows.map((j) => {
        const isHourly = j.pricingType === "HOURLY";
        const budgetDisplay = isHourly
          ? j.hourlyBudgetMinRaw || j.hourlyBudgetMaxRaw
            ? `$${j.hourlyBudgetMinRaw ?? "?"}-${j.hourlyBudgetMaxRaw ?? "?"}/hr`
            : null
          : j.fixedAmountRaw
            ? `$${j.fixedAmountRaw}`
            : null;
        const hasActivity = j.invitesSent != null || j.totalInvitedToInterview != null || j.avgBidRateDisplay != null;
        return {
          // `id` is the real Upwork job id (same value the live search's
          // `node.id` carries, and the same one GET
          // /marketplace-jobs/:id/client-insights expects) -- this field is
          // deliberately named `id`, not `upworkJobId`, so the frontend can
          // reuse every existing per-job action (client insights, copy
          // link, generate proposal) unchanged regardless of whether a job
          // came from this synced search or the old live one.
          id: j.upworkJobId,
          title: j.title,
          description: j.description,
          category: j.category,
          subcategory: j.subcategory,
          experienceLevel: j.experienceLevel,
          duration: j.duration,
          durationLabel: j.durationLabel,
          engagement: j.engagement,
          recordNumber: j.recordNumber,
          ciphertext: j.ciphertext,
          freelancersToHire: j.freelancersToHire,
          enterprise: j.enterprise,
          premium: j.premium,
          applied: j.applied,
          createdDateTime: j.createdDateTime.toISOString(),
          publishedDateTime: j.publishedDateTime.toISOString(),
          renewedDateTime: j.renewedDateTime?.toISOString() ?? null,
          totalApplicants: j.totalApplicants ?? 0,
          preferredFreelancerLocation: j.preferredFreelancerLocation,
          preferredFreelancerLocationMandatory: j.preferredFreelancerLocationMandatory,
          jobType: isHourly ? ("HOURLY" as const) : ("FIXED" as const),
          budgetDisplay,
          fixedAmount: isHourly ? null : budgetDisplay,
          fixedAmountRaw: j.fixedAmountValue,
          hourlyBudgetType: j.hourlyBudgetType,
          hourlyBudgetMin: j.hourlyBudgetMinRaw != null ? `$${j.hourlyBudgetMinRaw}` : null,
          hourlyBudgetMinRaw: j.hourlyBudgetMinValue,
          hourlyBudgetMax: j.hourlyBudgetMaxRaw != null ? `$${j.hourlyBudgetMaxRaw}` : null,
          hourlyBudgetMaxRaw: j.hourlyBudgetMaxValue,
          weeklyBudget: j.weeklyBudgetRaw && j.weeklyBudgetRaw !== "0.0" ? j.weeklyBudgetRaw : null,
          skills: j.skills.map((s) => ({ name: s, prettyName: humanizeSkill(s), highlighted: false })),
          client: {
            totalHires: j.clientTotalHires ?? 0,
            totalPostedJobs: j.clientTotalPostedJobs ?? 0,
            totalReviews: j.clientTotalReviews ?? 0,
            totalFeedback: j.clientTotalFeedback ?? 0,
            verificationStatus: j.clientVerificationStatus,
            hasFinancialPrivacy: false,
            totalSpentDisplay: j.clientTotalSpentDisplay,
            country: j.clientCountry,
          },
          activity: hasActivity
            ? {
                invitesSent: j.invitesSent ?? 0,
                totalInvitedToInterview: j.totalInvitedToInterview ?? 0,
                totalUnansweredInvites: j.totalUnansweredInvites ?? 0,
                avgBidRate: j.avgBidRateDisplay,
                minBidRate: j.minBidRateDisplay,
                maxBidRate: j.maxBidRateDisplay,
              }
            : null,
        };
      }),
    };
  }

  /** Powers every filter dropdown/checkbox list on the Job Search page --
   *  computed from the real distinct values actually present in this org's
   *  synced data, never a hardcoded guess at Upwork's taxonomy (Part: Job
   *  Search filter overhaul, 2026-12-02).
   *
   *  `category` (Part: category-scoped subcategories, 2026-12-02, explicit
   *  user request — "subcategories should only come out when a category is
   *  selected, and only relevant sub categories should be shown") scopes
   *  ONLY the subcategory list, not the other facets -- the category list
   *  itself must stay unscoped so there's always something to pick from,
   *  and nothing else here is meaningfully a child of "category" the way
   *  subcategory is. */
  async getFacets(orgId: string, category?: string[]) {
    const subcategoryWhere = category?.length
      ? { orgId, subcategory: { not: null }, category: { in: category } }
      : { orgId, subcategory: { not: null } };

    const [categories, subcategories, experienceLevels, durations, engagements, countries, priceBounds, skillRows] =
      await Promise.all([
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["category"],
          where: { orgId, category: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { category: "desc" } },
        }),
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["subcategory"],
          where: subcategoryWhere,
          _count: { _all: true },
          orderBy: { _count: { subcategory: "desc" } },
        }),
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["experienceLevel"],
          where: { orgId, experienceLevel: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["duration"],
          where: { orgId, duration: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["engagement"],
          where: { orgId, engagement: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.upworkMarketJobPosting.groupBy({
          by: ["clientCountry"],
          where: { orgId, clientCountry: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { clientCountry: "desc" } },
          take: 100,
        }),
        this.prisma.upworkMarketJobPosting.aggregate({
          where: { orgId },
          _min: { fixedAmountValue: true, hourlyBudgetMinValue: true },
          _max: { fixedAmountValue: true, hourlyBudgetMaxValue: true },
        }),
        this.prisma.$queryRaw<{ skill: string; count: bigint }[]>(
          Prisma.sql`SELECT skill, COUNT(*) AS count FROM (
            SELECT unnest(skills) AS skill FROM upwork_market_job_postings WHERE org_id = ${orgId}
          ) s GROUP BY skill ORDER BY count DESC LIMIT 150`,
        ),
      ]);

    const mins = [priceBounds._min.fixedAmountValue, priceBounds._min.hourlyBudgetMinValue].filter(
      (v): v is number => v != null,
    );
    const maxes = [priceBounds._max.fixedAmountValue, priceBounds._max.hourlyBudgetMaxValue].filter(
      (v): v is number => v != null,
    );

    return {
      categories: categories.map((c) => ({ value: c.category as string, count: c._count._all })),
      subcategories: subcategories.map((c) => ({ value: c.subcategory as string, count: c._count._all })),
      experienceLevels: experienceLevels.map((c) => ({ value: c.experienceLevel as string, count: c._count._all })),
      durations: durations.map((c) => ({ value: c.duration as string, count: c._count._all })),
      engagements: engagements.map((c) => ({ value: c.engagement as string, count: c._count._all })),
      countries: countries.map((c) => ({ value: c.clientCountry as string, count: c._count._all })),
      skills: skillRows.map((r) => ({ value: r.skill, label: humanizeSkill(r.skill), count: Number(r.count) })),
      priceBounds: {
        min: mins.length ? Math.min(...mins) : 0,
        max: maxes.length ? Math.max(...maxes) : 10000,
      },
    };
  }
}
