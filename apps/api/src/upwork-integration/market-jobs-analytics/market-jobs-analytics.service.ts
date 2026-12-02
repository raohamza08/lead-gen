import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import { MarketJobsRangeName, resolveMarketJobsRange } from "./market-jobs-date-range";

export interface MarketJobsAnalyticsQuery {
  /** Hour/day/week/month/quarter/6-months/year/all-time trailing window,
   *  or CUSTOM with `from`/`to` (Part: Job Market Analytics filters,
   *  2026-12-02, explicit user request -- "each and every filter should be
   *  needed"). Defaults to LAST_90_DAYS-equivalent coverage via
   *  resolveMarketJobsRange's own ALL_TIME fallback being overridden by
   *  each endpoint's own default below -- see getOverview/
   *  getKeywordResearch/listRecent. */
  range?: MarketJobsRangeName;
  from?: string;
  to?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** This agency's own service-line buckets (Part: Job Market Keyword
 *  Research, 2026-12-02, explicit user request -- "ye table job market
 *  analysis module me add karo... update hota rahay"), each mapped to the
 *  real Upwork subcategory slugs confirmed live against actual synced data
 *  (see the category/subcategory distribution pulled 2026-12-01). "Niche"
 *  is our own grouping, not an Upwork concept -- Upwork's own taxonomy has
 *  no single category matching e.g. "Pitch Deck," which Upwork folds into
 *  the same slug as general graphic/presentation design. */
const NICHE_DEFINITIONS: { key: string; label: string; subcategories: string[] }[] = [
  { key: "graphic_design", label: "Graphic Design & Branding", subcategories: ["graphic_editorial_presentation_design", "branding_logo_design"] },
  { key: "video_editing", label: "Video Editing & Animation", subcategories: ["video_animation"] },
  { key: "ecommerce_dev", label: "Ecommerce Development (Shopify/Woo)", subcategories: ["ecommerce_development"] },
  { key: "web_dev", label: "Web Development", subcategories: ["web_development", "web_mobile_design"] },
  { key: "virtual_assistance", label: "Virtual Assistance / Admin Support", subcategories: ["virtual_assistance"] },
  { key: "lead_gen_marketing", label: "Lead Generation / Digital Marketing", subcategories: ["lead_generation_telemarketing", "digital_marketing"] },
  { key: "ai_automation", label: "AI / Automation & CRM", subcategories: ["ai_apps_integration", "erp_crm_software"] },
];

/** Deliberately short and generic -- the goal is stripping filler words
 *  from a job TITLE/description, not full NLP stopword removal. */
const STOPWORDS = new Set([
  "a","an","the","and","or","but","for","with","to","of","in","on","at","is","are","was","were","be","been","being",
  "this","that","these","those","i","we","you","your","our","it","its","as","by","from","will","would","should",
  "can","could","have","has","had","need","needed","needs","looking","who","which","their","they",
  "us","me","my","over","into","about","per","using","use","not","no","if","so","up","out","also","like",
  "want","wanted","able","must","please","etc","job","work","working","project","projects","time","long","term",
  "experience","experienced","candidate","candidates","someone","person","ideal","role","responsibilities","new",
]);

function tokenizeText(text: string | null | undefined): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s+]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function bigramsOf(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length - 1; i++) out.push(`${words[i]} ${words[i + 1]}`);
  return out;
}

/** Common acronyms that should stay all-caps rather than Title-Case'd --
 *  without this, "api integration" renders as "Api Integration" instead of
 *  "API Integration", which looks like a typo in a profile-title
 *  suggestion a human is meant to actually copy. */
const ACRONYMS = new Set(["api", "apis", "crm", "erp", "seo", "ai", "ugc", "b2b", "saas", "qa", "cad", "ar", "vr", "nft", "pr"]);

function capitalizeWords(phrase: string): string {
  return phrase
    .split(/\s+/)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.replace(/\b\w/g, (c) => c.toUpperCase())))
    .join(" ");
}

/** Upwork's own skill slugs are hyphenated lowercase (e.g.
 *  "adobe-illustrator", "lead-generation") -- turned into the same
 *  capitalized, space-separated form a human would actually type into a
 *  profile title. */
export function humanizeSkill(slug: string | undefined): string {
  if (!slug) return "";
  return capitalizeWords(slug.replace(/-/g, " "));
}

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
 */
@Injectable()
export class MarketJobsAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(orgId: string, query: MarketJobsAnalyticsQuery) {
    const { from, to } = resolveMarketJobsRange(query.range ?? "LAST_QUARTER", new Date(), query.from, query.to);

    const rows = await this.prisma.upworkMarketJobPosting.findMany({
      where: { orgId, publishedDateTime: { gte: from, lte: to } },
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
      rangeFrom: from,
      rangeTo: to,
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

  /**
   * Per-niche keyword/skill research (Part: Job Market Keyword Research,
   * 2026-12-02, explicit user request to make the one-off chat analysis a
   * permanent, auto-refreshing dashboard section rather than a frozen
   * report). For each of NICHE_DEFINITIONS' agency-defined buckets: the
   * most frequent single words and two-word phrases in real job TITLES
   * (what Upwork's own search weighs most heavily when matching a
   * freelancer profile), the most frequently TAGGED skills (an exact,
   * non-NLP signal straight from the posting's own skills[] field), and a
   * suggested profile-title fragment built directly from those two live
   * signals -- never a hardcoded opinion, so it moves as the underlying
   * data does, satisfying "update hota rahay jesay new data aye."
   */
  async getKeywordResearch(orgId: string, query: MarketJobsAnalyticsQuery) {
    const { from, to } = resolveMarketJobsRange(query.range ?? "ALL_TIME", new Date(), query.from, query.to);

    const topN = <T>(map: Map<T, number>, n: number) =>
      [...map.entries()]
        .sort(([, a], [, b]) => b - a)
        .slice(0, n)
        .map(([label, count]) => ({ label, count }));

    const niches = await Promise.all(
      NICHE_DEFINITIONS.map(async (niche) => {
        const rows = await this.prisma.upworkMarketJobPosting.findMany({
          where: { orgId, subcategory: { in: niche.subcategories }, publishedDateTime: { gte: from, lte: to } },
          select: { title: true, skills: true, publishedDateTime: true },
        });

        const titleWords = new Map<string, number>();
        const titlePhrases = new Map<string, number>();
        const skills = new Map<string, number>();
        let oldest: Date | null = null;

        for (const r of rows) {
          const words = tokenizeText(r.title);
          for (const w of words) titleWords.set(w, (titleWords.get(w) ?? 0) + 1);
          for (const b of bigramsOf(words)) titlePhrases.set(b, (titlePhrases.get(b) ?? 0) + 1);
          for (const s of r.skills) skills.set(s, (skills.get(s) ?? 0) + 1);
          if (!oldest || r.publishedDateTime < oldest) oldest = r.publishedDateTime;
        }

        const topPhrases = topN(titlePhrases, 10);
        const topSkillsList = topN(skills, 15);
        // Built live from whatever currently ranks highest -- never a fixed
        // string -- so this line genuinely changes if client language
        // shifts over time, which is the whole point of making this a
        // dashboard section instead of a one-off chat answer.
        const suggestedTitle =
          topPhrases.length > 0
            ? `${capitalizeWords(topPhrases[0].label)}${topSkillsList[1] ? ` — ${humanizeSkill(topSkillsList[0]?.label)} & ${humanizeSkill(topSkillsList[1].label)}` : ""}`
            : null;

        return {
          key: niche.key,
          label: niche.label,
          jobCount: rows.length,
          oldestPostingCovered: oldest,
          topTitleKeywords: topN(titleWords, 15),
          topTitlePhrases: topPhrases,
          topSkills: topSkillsList,
          suggestedTitle,
        };
      }),
    );

    return { rangeFrom: from, rangeTo: to, niches };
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
