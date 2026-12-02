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

/** 3-word phrases (Part: Keyword Research detail pass, 2026-12-02, explicit
 *  user request — "exact keywords clients are searching for") -- a trigram
 *  like "shopify store setup" is a far more literal, copy-into-your-profile
 *  phrase than either a single word or a 2-word phrase alone, closer to
 *  what someone actually types into Upwork's own search box. */
function trigramsOf(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length - 2; i++) out.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

/** Every unique unordered pair of skills tagged on the same posting (Part:
 *  Keyword Research detail pass, 2026-12-02) -- "what gets requested
 *  TOGETHER," not just individually, which is what actually matters for
 *  deciding which skills to list side by side on a profile. Sorted so
 *  (a,b) and (b,a) collapse into the same key. */
function skillPairsOf(skills: string[]): [string, string][] {
  const unique = [...new Set(skills)].sort();
  const out: [string, string][] = [];
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) out.push([unique[i], unique[j]]);
  }
  return out;
}

type Trend = "new" | "up" | "down" | "flat";

/** >=15% swing counts as a real move, not sampling noise on modest counts
 *  (Part: Keyword Research detail pass, 2026-12-02). */
function trendOf(current: number, previous: number): Trend {
  if (previous === 0) return current > 0 ? "new" : "flat";
  if (current >= previous * 1.15) return "up";
  if (current <= previous * 0.85) return "down";
  return "flat";
}

/** Running accumulator for one keyword/phrase/skill bucket -- counts plus
 *  just enough extra signal (avg proposals, a few real sample titles) to
 *  turn "this word appears often" into "this word appears often, draws N
 *  proposals on average, and here's what a real posting using it looks
 *  like" (Part: Keyword Research detail pass, 2026-12-02, explicit user
 *  request for something that "helps me in a more better way" than a bare
 *  frequency count). */
interface Accumulator {
  count: number;
  applicantSum: number;
  applicantN: number;
  fixedSum: number;
  fixedN: number;
  hourlySum: number;
  hourlyN: number;
  sampleTitles: string[];
}

function newAccumulator(): Accumulator {
  return { count: 0, applicantSum: 0, applicantN: 0, fixedSum: 0, fixedN: 0, hourlySum: 0, hourlyN: 0, sampleTitles: [] };
}

function bump(
  map: Map<string, Accumulator>,
  key: string,
  row: { title: string; totalApplicants: number | null; pricingType: string; fixedAmountValue: number | null; hourlyBudgetMinValue: number | null; hourlyBudgetMaxValue: number | null },
): void {
  const acc = map.get(key) ?? newAccumulator();
  acc.count++;
  if (row.totalApplicants != null) {
    acc.applicantSum += row.totalApplicants;
    acc.applicantN++;
  }
  if (row.pricingType === "FIXED" && row.fixedAmountValue != null) {
    acc.fixedSum += row.fixedAmountValue;
    acc.fixedN++;
  }
  if (row.pricingType === "HOURLY" && row.hourlyBudgetMinValue != null && row.hourlyBudgetMaxValue != null) {
    acc.hourlySum += (row.hourlyBudgetMinValue + row.hourlyBudgetMaxValue) / 2;
    acc.hourlyN++;
  }
  if (acc.sampleTitles.length < 3 && !acc.sampleTitles.includes(row.title)) acc.sampleTitles.push(row.title);
  map.set(key, acc);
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
   * permanent, auto-refreshing dashboard section; deepened same day, second
   * explicit request — "go more in detail so that i can get the exact
   * keywords clients are searching for... helps me in refining my
   * profiles"). For each of NICHE_DEFINITIONS' agency-defined buckets:
   *
   * - Title keywords/phrases/trigrams (single words, 2-word, 3-word) --
   *   trigrams are the closest thing to a literal, copy-into-your-profile
   *   phrase a client might actually search.
   * - The same for DESCRIPTION text, not just titles -- clients spell out
   *   exact tools/deliverables/pain points there that a title alone often
   *   doesn't carry.
   * - Tagged skills (exact, non-NLP, straight from the posting's own
   *   skills[] field) plus which skills get requested TOGETHER on the same
   *   posting (skillPairs) -- tells you not just what to list, but what to
   *   list side by side.
   * - Every keyword/phrase/skill carries: a trend vs. the immediately
   *   preceding equal-length window (new/up/down/flat), average proposal
   *   count (a rough competition signal), and skills additionally carry
   *   average fixed-project and hourly-rate figures when known.
   * - A few REAL sample titles per keyword/phrase -- seeing actual client
   *   language, not just an extracted fragment, is what makes this
   *   "exact," not approximate.
   */
  async getKeywordResearch(orgId: string, query: MarketJobsAnalyticsQuery) {
    const { from, to } = resolveMarketJobsRange(query.range ?? "ALL_TIME", new Date(), query.from, query.to);
    // Immediately preceding window of the same length -- the trend baseline.
    // A plain previous-period comparison, not a calendar concept, matching
    // this whole module's existing "trailing window" semantics.
    const spanMs = to.getTime() - from.getTime();
    const prevFrom = new Date(from.getTime() - spanMs);
    const prevTo = from;

    type Row = {
      title: string;
      description: string;
      skills: string[];
      totalApplicants: number | null;
      pricingType: string;
      fixedAmountValue: number | null;
      hourlyBudgetMinValue: number | null;
      hourlyBudgetMaxValue: number | null;
      publishedDateTime: Date;
    };

    const buildStat = (label: string, acc: Accumulator, prevCount: number) => ({
      label,
      count: acc.count,
      previousCount: prevCount,
      trend: trendOf(acc.count, prevCount) as Trend,
      avgApplicants: acc.applicantN ? Math.round((acc.applicantSum / acc.applicantN) * 10) / 10 : null,
      sampleTitles: acc.sampleTitles,
    });

    const topAcc = (map: Map<string, Accumulator>, prevCounts: Map<string, number>, n: number) =>
      [...map.entries()]
        .sort(([, a], [, b]) => b.count - a.count)
        .slice(0, n)
        .map(([label, acc]) => buildStat(label, acc, prevCounts.get(label) ?? 0));

    const simpleCounts = (rows: { title: string; skills: string[] }[]) => {
      const words = new Map<string, number>();
      const phrases = new Map<string, number>();
      const skills = new Map<string, number>();
      for (const r of rows) {
        const w = tokenizeText(r.title);
        for (const x of w) words.set(x, (words.get(x) ?? 0) + 1);
        for (const b of bigramsOf(w)) phrases.set(b, (phrases.get(b) ?? 0) + 1);
        for (const s of r.skills) skills.set(s, (skills.get(s) ?? 0) + 1);
      }
      return { words, phrases, skills };
    };

    const niches = await Promise.all(
      NICHE_DEFINITIONS.map(async (niche) => {
        const [rows, prevRows] = await Promise.all([
          this.prisma.upworkMarketJobPosting.findMany({
            where: { orgId, subcategory: { in: niche.subcategories }, publishedDateTime: { gte: from, lte: to } },
            select: {
              title: true,
              description: true,
              skills: true,
              totalApplicants: true,
              pricingType: true,
              fixedAmountValue: true,
              hourlyBudgetMinValue: true,
              hourlyBudgetMaxValue: true,
              publishedDateTime: true,
            },
          }) as Promise<Row[]>,
          // Lighter select -- only enough to build the trend baseline, not
          // a second full enrichment pass.
          this.prisma.upworkMarketJobPosting.findMany({
            where: { orgId, subcategory: { in: niche.subcategories }, publishedDateTime: { gte: prevFrom, lt: prevTo } },
            select: { title: true, skills: true },
          }),
        ]);

        const titleWordAcc = new Map<string, Accumulator>();
        const titlePhraseAcc = new Map<string, Accumulator>();
        const titleTrigramAcc = new Map<string, Accumulator>();
        const descWords = new Map<string, number>();
        const descPhrases = new Map<string, number>();
        const skillAcc = new Map<string, Accumulator>();
        const skillPairCounts = new Map<string, number>();
        let oldest: Date | null = null;

        for (const r of rows) {
          const titleWords = tokenizeText(r.title);
          for (const w of titleWords) bump(titleWordAcc, w, r);
          for (const b of bigramsOf(titleWords)) bump(titlePhraseAcc, b, r);
          for (const t of trigramsOf(titleWords)) bump(titleTrigramAcc, t, r);

          const descWordsTokens = tokenizeText(r.description).slice(0, 400); // cap -- descriptions can run long, the first few hundred tokens already carry the real requirements
          for (const w of descWordsTokens) descWords.set(w, (descWords.get(w) ?? 0) + 1);
          for (const b of bigramsOf(descWordsTokens)) descPhrases.set(b, (descPhrases.get(b) ?? 0) + 1);

          for (const s of r.skills) bump(skillAcc, s, r);
          for (const [a, b] of skillPairsOf(r.skills)) {
            const key = `${a}|${b}`;
            skillPairCounts.set(key, (skillPairCounts.get(key) ?? 0) + 1);
          }

          if (!oldest || r.publishedDateTime < oldest) oldest = r.publishedDateTime;
        }

        const prevSimple = simpleCounts(prevRows);
        const prevSkillCounts = prevSimple.skills;

        const topPhrases = topAcc(titlePhraseAcc, prevSimple.phrases, 15);
        const topSkillsAcc = topAcc(skillAcc, prevSkillCounts, 20).map((s) => {
          const acc = skillAcc.get(s.label)!;
          return {
            ...s,
            prettyLabel: humanizeSkill(s.label),
            avgFixedBudget: acc.fixedN ? Math.round(acc.fixedSum / acc.fixedN) : null,
            avgHourlyRate: acc.hourlyN ? Math.round((acc.hourlySum / acc.hourlyN) * 10) / 10 : null,
          };
        });

        const topSkillPairs = [...skillPairCounts.entries()]
          .sort(([, a], [, b]) => b - a)
          .slice(0, 15)
          .map(([key, count]) => {
            const [a, b] = key.split("|");
            return { a: humanizeSkill(a), b: humanizeSkill(b), count };
          });

        const topTitleTrigrams = [...titleTrigramAcc.entries()]
          .sort(([, a], [, b]) => b.count - a.count)
          .slice(0, 10)
          .map(([label, acc]) => ({ label, count: acc.count, sampleTitles: acc.sampleTitles }));

        const topDescKeywords = [...descWords.entries()]
          .sort(([, a], [, b]) => b - a)
          .slice(0, 20)
          .map(([label, count]) => ({ label, count }));
        const topDescPhrases = [...descPhrases.entries()]
          .sort(([, a], [, b]) => b - a)
          .slice(0, 15)
          .map(([label, count]) => ({ label, count }));

        const previousJobCount = prevRows.length;
        const jobCountChangePct = previousJobCount > 0 ? Math.round(((rows.length - previousJobCount) / previousJobCount) * 1000) / 10 : null;

        // Built live from whatever currently ranks highest -- never a fixed
        // string -- so this line genuinely changes if client language
        // shifts over time, which is the whole point of making this a
        // dashboard section instead of a one-off chat answer. Prefers a
        // trigram when one exists (closer to real search phrasing) over a
        // bigram.
        const suggestedTitle =
          topTitleTrigrams.length > 0
            ? `${capitalizeWords(topTitleTrigrams[0].label)}${topSkillsAcc[0] ? ` — ${topSkillsAcc[0].prettyLabel}${topSkillsAcc[1] ? ` & ${topSkillsAcc[1].prettyLabel}` : ""}` : ""}`
            : topPhrases.length > 0
              ? `${capitalizeWords(topPhrases[0].label)}${topSkillsAcc[1] ? ` — ${topSkillsAcc[0]?.prettyLabel} & ${topSkillsAcc[1].prettyLabel}` : ""}`
              : null;

        return {
          key: niche.key,
          label: niche.label,
          jobCount: rows.length,
          previousJobCount,
          jobCountChangePct,
          oldestPostingCovered: oldest,
          suggestedTitle,
          titleKeywords: topAcc(titleWordAcc, prevSimple.words, 20),
          titlePhrases: topPhrases,
          titleTrigrams: topTitleTrigrams,
          descriptionKeywords: topDescKeywords,
          descriptionPhrases: topDescPhrases,
          skills: topSkillsAcc,
          skillPairs: topSkillPairs,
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
