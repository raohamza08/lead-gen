import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import { MarketJobsRangeName, resolveMarketJobsRange } from "./market-jobs-date-range";

export interface MarketJobsAnalyticsQuery {
  /** Hour/day/week/month/quarter/6-months/year/all-time trailing window,
   *  or CUSTOM with `from`/`to` (Part: Job Market Analytics filters,
   *  2026-12-02, explicit user request -- "each and every filter should be
   *  needed"). Defaults to LAST_90_DAYS-equivalent coverage via
   *  resolveMarketJobsRange's own ALL_TIME fallback being overridden by
   *  each endpoint's own default below -- see getOverview/listRecent.
   *  (Part: all-categories rebuild, 2026-12-08 -- keyword research moved
   *  to its own cached MarketJobsKeywordSnapshotService, see that file.) */
  range?: MarketJobsRangeName;
  from?: string;
  to?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Real fix, 2026-12-16 (supersedes the MAX_ROWS_FOR_OVERVIEW cap this
 *  replaced): getOverview previously loaded up to 40,000 raw rows and
 *  built 9 JS-side Maps over them -- the same shape of bug that OOM-
 *  crashed MarketJobsKeywordSnapshotService in a restart loop THREE
 *  times, just with a lighter per-row payload (no title/description) that
 *  happened to buy more headroom. A bigger cap only delays the day this
 *  table (synced hourly, no retention window) outgrows it again. Every
 *  breakdown below is now computed DB-side (Prisma `groupBy` where
 *  possible, parameterized `$queryRaw` for date-trunc/EXTRACT/unnest work
 *  `groupBy` can't express) -- memory cost is O(number of distinct
 *  buckets), not O(row count), correct regardless of how large the synced
 *  table grows. No row is ever fetched into Node for this endpoint. */

function isoWeekKey(d: Date): string {
  // ISO week number -- Thursday of the week decides which ISO year it
  // belongs to, same algorithm every ISO-week implementation uses.
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Aggregation over UpworkMarketJobPosting (Part: Job Market Analytics,
 * 2026-12-01, explicit user request — "har aik factor ki base py usko
 * analyze kren gy": by week/month, niche, skills, and time-of-day).
 * Deliberately JS-side aggregation over raw rows within the requested
 * window, same established convention as
 * UpworkDashboardService.getMonthlyTable, rather than hand-rolled raw SQL
 * this early -- the resolved [from, to] range (see market-jobs-date-range.ts)
 * bounds the row count a default load touches.
 *
 * All timestamps are UTC, as Upwork returns them (confirmed live,
 * `publishedDateTime` comes back like "2026-12-01T16:46:59+0000") -- every
 * hour-of-day/day-of-week bucket below is in UTC, not the viewing user's
 * local time, and the frontend labels them as such rather than implying a
 * local-time reading that wouldn't match the underlying data.
 *
 * Keyword & skill research (Part: all-categories rebuild, 2026-12-08, moved
 * out to MarketJobsKeywordSnapshotService) is no longer computed here --
 * that endpoint got heavy enough (every real category/subcategory, not a
 * curated 7-niche list) that computing it live on every request stopped
 * making sense; it's now a daily precomputed snapshot instead.
 */
@Injectable()
export class MarketJobsAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(orgId: string, query: MarketJobsAnalyticsQuery) {
    const { from, to } = resolveMarketJobsRange(query.range ?? "LAST_QUARTER", new Date(), query.from, query.to);
    const windowWhere = { orgId, publishedDateTime: { gte: from, lte: to } } as const;

    const [
      totalPostingsInWindow,
      totalPostingsAllTime,
      enterpriseCount,
      applicantAgg,
      categoryGroups,
      subcategoryGroups,
      experienceGroups,
      pricingTypeGroups,
      clientCountryGroups,
      weekRows,
      monthRows,
      hourRows,
      weekdayRows,
      skillRows,
    ] = await Promise.all([
      this.prisma.upworkMarketJobPosting.count({ where: windowWhere }),
      this.prisma.upworkMarketJobPosting.count({ where: { orgId } }),
      this.prisma.upworkMarketJobPosting.count({ where: { ...windowWhere, enterprise: true } }),
      this.prisma.upworkMarketJobPosting.aggregate({ where: windowWhere, _avg: { totalApplicants: true } }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["category"],
        where: { ...windowWhere, category: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["subcategory"],
        where: { ...windowWhere, subcategory: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["experienceLevel"],
        where: { ...windowWhere, experienceLevel: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["pricingType"],
        where: windowWhere,
        _count: { _all: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["clientCountry"],
        where: { ...windowWhere, clientCountry: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ week: Date; count: number }[]>`
        SELECT date_trunc('week', published_date_time) AS week, COUNT(*)::int AS count
        FROM upwork_market_job_postings
        WHERE org_id = ${orgId} AND published_date_time >= ${from} AND published_date_time <= ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ month: Date; count: number }[]>`
        SELECT date_trunc('month', published_date_time) AS month, COUNT(*)::int AS count
        FROM upwork_market_job_postings
        WHERE org_id = ${orgId} AND published_date_time >= ${from} AND published_date_time <= ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ hour: number; count: number }[]>`
        SELECT EXTRACT(HOUR FROM published_date_time)::int AS hour, COUNT(*)::int AS count
        FROM upwork_market_job_postings
        WHERE org_id = ${orgId} AND published_date_time >= ${from} AND published_date_time <= ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ dow: number; count: number }[]>`
        SELECT EXTRACT(DOW FROM published_date_time)::int AS dow, COUNT(*)::int AS count
        FROM upwork_market_job_postings
        WHERE org_id = ${orgId} AND published_date_time >= ${from} AND published_date_time <= ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ skill: string; count: number }[]>`
        SELECT skill, COUNT(*)::int AS count
        FROM upwork_market_job_postings, unnest(skills) AS skill
        WHERE org_id = ${orgId} AND published_date_time >= ${from} AND published_date_time <= ${to}
        GROUP BY skill
        ORDER BY count DESC
        LIMIT 25
      `,
    ]);

    const hourlyCount = pricingTypeGroups.find((g) => g.pricingType === "HOURLY")?._count._all ?? 0;
    const fixedCount = totalPostingsInWindow - hourlyCount;

    const topN = (entries: { label: string; count: number }[], n: number) =>
      [...entries].sort((a, b) => b.count - a.count).slice(0, n);

    // byWeek/byMonth: SQL groups by the truncated timestamp; the existing
    // isoWeekKey/monthKey JS helpers turn each into the exact same
    // "YYYY-Www" / "YYYY-MM" label the frontend has always received, then
    // re-merged (date_trunc output is already one row per distinct
    // week/month, so this is a 1:1 relabel, not a re-aggregation).
    const byWeekMap = new Map<string, number>();
    for (const row of weekRows) byWeekMap.set(isoWeekKey(row.week), (byWeekMap.get(isoWeekKey(row.week)) ?? 0) + row.count);
    const byMonthMap = new Map<string, number>();
    for (const row of monthRows) byMonthMap.set(monthKey(row.month), (byMonthMap.get(monthKey(row.month)) ?? 0) + row.count);

    const byHour = new Array(24).fill(0) as number[];
    for (const row of hourRows) byHour[row.hour] = row.count;
    const byWeekday = new Array(7).fill(0) as number[];
    for (const row of weekdayRows) byWeekday[row.dow] = row.count;

    return {
      rangeFrom: from,
      rangeTo: to,
      totalPostingsInWindow,
      totalPostingsAllTime,
      hourlyCount,
      fixedCount,
      avgApplicants: applicantAgg._avg.totalApplicants != null ? Math.round(applicantAgg._avg.totalApplicants * 10) / 10 : null,
      enterpriseCount,

      byWeek: [...byWeekMap.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([week, count]) => ({ week, count })),
      byMonth: [...byMonthMap.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, count]) => ({ month, count })),
      byHourUtc: byHour.map((count, hour) => ({ hour, count })),
      byWeekday: byWeekday.map((count, i) => ({ weekday: WEEKDAY_LABELS[i], count })),

      topCategories: topN(categoryGroups.map((g) => ({ label: g.category as string, count: g._count._all })), 15),
      topSubcategories: topN(subcategoryGroups.map((g) => ({ label: g.subcategory as string, count: g._count._all })), 15),
      topSkills: skillRows.map((r) => ({ label: r.skill, count: r.count })),
      byExperienceLevel: topN(experienceGroups.map((g) => ({ label: g.experienceLevel as string, count: g._count._all })), 10),
      byPricingType: topN(pricingTypeGroups.map((g) => ({ label: g.pricingType, count: g._count._all })), 2),
      topClientCountries: topN(clientCountryGroups.map((g) => ({ label: g.clientCountry as string, count: g._count._all })), 15),
    };
  }

  /** Raw list for the dashboard's DataTable twin (Part: Job Market
   *  Analytics) -- every chart above must have a readable table view, same
   *  convention as chart-kit.tsx's ChartWithTable throughout the rest of
   *  the app. Paginated, newest first. Now range-filtered too (Part: Job
   *  Market Analytics filters, 2026-12-02, explicit user request -- "each
   *  and every filter should be needed in the module," not just the
   *  charts above it) -- `limit` stays as a secondary safety cap, not the
   *  only control, so a wide range doesn't silently dump thousands of rows
   *  into one table render. */
  async listRecent(orgId: string, query: MarketJobsAnalyticsQuery, limit = 200) {
    const { from, to } = resolveMarketJobsRange(query.range ?? "ALL_TIME", new Date(), query.from, query.to);
    return this.prisma.upworkMarketJobPosting.findMany({
      where: { orgId, publishedDateTime: { gte: from, lte: to } },
      orderBy: { publishedDateTime: "desc" },
      take: Math.min(Math.max(limit, 1), 500),
    });
  }
}
