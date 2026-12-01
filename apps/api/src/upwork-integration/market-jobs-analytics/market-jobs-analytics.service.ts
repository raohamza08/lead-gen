import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";

export interface MarketJobsAnalyticsQuery {
  /** Defaults to 90 days back (Part: Job Market Analytics, 2026-12-01) --
   *  wide enough for a real week/month trend, bounded so a default page
   *  load never aggregates the whole, ever-growing table in JS. */
  days?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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
 * this early — `days` bounds the row count a default load touches.
 *
 * All timestamps are UTC, as Upwork returns them (confirmed live,
 * `publishedDateTime` comes back like "2026-12-01T16:46:59+0000") -- every
 * hour-of-day/day-of-week bucket below is in UTC, not the viewing user's
 * local time, and the frontend labels them as such rather than implying a
 * local-time reading that wouldn't match the underlying data.
 */
@Injectable()
export class MarketJobsAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(orgId: string, query: MarketJobsAnalyticsQuery) {
    const days = Math.min(Math.max(query.days ?? 90, 1), 365);
    const since = new Date(Date.now() - days * DAY_MS);

    const rows = await this.prisma.upworkMarketJobPosting.findMany({
      where: { orgId, publishedDateTime: { gte: since } },
      select: {
        category: true,
        subcategory: true,
        skills: true,
        experienceLevel: true,
        pricingType: true,
        totalApplicants: true,
        clientCountry: true,
        enterprise: true,
        publishedDateTime: true,
      },
    });

    const totalCount = await this.prisma.upworkMarketJobPosting.count({ where: { orgId } });

    const byWeek = new Map<string, number>();
    const byMonth = new Map<string, number>();
    const byHour = new Array(24).fill(0) as number[];
    const byWeekday = new Array(7).fill(0) as number[];
    const byCategory = new Map<string, number>();
    const bySubcategory = new Map<string, number>();
    const bySkill = new Map<string, number>();
    const byExperience = new Map<string, number>();
    const byPricingType = new Map<string, number>();
    const byClientCountry = new Map<string, number>();
    let hourlyCount = 0;
    let fixedCount = 0;
    let applicantSum = 0;
    let applicantCount = 0;
    let enterpriseCount = 0;

    for (const r of rows) {
      const d = r.publishedDateTime;
      const week = isoWeekKey(d);
      const month = monthKey(d);
      byWeek.set(week, (byWeek.get(week) ?? 0) + 1);
      byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
      byHour[d.getUTCHours()]++;
      byWeekday[d.getUTCDay()]++;

      if (r.category) byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + 1);
      if (r.subcategory) bySubcategory.set(r.subcategory, (bySubcategory.get(r.subcategory) ?? 0) + 1);
      for (const skill of r.skills) bySkill.set(skill, (bySkill.get(skill) ?? 0) + 1);
      if (r.experienceLevel) byExperience.set(r.experienceLevel, (byExperience.get(r.experienceLevel) ?? 0) + 1);
      byPricingType.set(r.pricingType, (byPricingType.get(r.pricingType) ?? 0) + 1);
      if (r.clientCountry) byClientCountry.set(r.clientCountry, (byClientCountry.get(r.clientCountry) ?? 0) + 1);

      if (r.pricingType === "HOURLY") hourlyCount++;
      else fixedCount++;
      if (r.totalApplicants != null) {
        applicantSum += r.totalApplicants;
        applicantCount++;
      }
      if (r.enterprise) enterpriseCount++;
    }

    const topN = (map: Map<string, number>, n: number) =>
      [...map.entries()]
        .sort(([, a], [, b]) => b - a)
        .slice(0, n)
        .map(([label, count]) => ({ label, count }));

    return {
      windowDays: days,
      totalPostingsInWindow: rows.length,
      totalPostingsAllTime: totalCount,
      hourlyCount,
      fixedCount,
      avgApplicants: applicantCount ? Math.round((applicantSum / applicantCount) * 10) / 10 : null,
      enterpriseCount,

      byWeek: [...byWeek.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([week, count]) => ({ week, count })),
      byMonth: [...byMonth.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, count]) => ({ month, count })),
      byHourUtc: byHour.map((count, hour) => ({ hour, count })),
      byWeekday: byWeekday.map((count, i) => ({ weekday: WEEKDAY_LABELS[i], count })),

      topCategories: topN(byCategory, 15),
      topSubcategories: topN(bySubcategory, 15),
      topSkills: topN(bySkill, 25),
      byExperienceLevel: topN(byExperience, 10),
      byPricingType: topN(byPricingType, 2),
      topClientCountries: topN(byClientCountry, 15),
    };
  }

  /** Raw list for the dashboard's DataTable twin (Part: Job Market
   *  Analytics) -- every chart above must have a readable table view, same
   *  convention as chart-kit.tsx's ChartWithTable throughout the rest of
   *  the app. Paginated, newest first. */
  async listRecent(orgId: string, limit = 200) {
    return this.prisma.upworkMarketJobPosting.findMany({
      where: { orgId },
      orderBy: { publishedDateTime: "desc" },
      take: Math.min(Math.max(limit, 1), 500),
    });
  }
}
