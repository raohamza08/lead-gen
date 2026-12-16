import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";
import { resolveMarketJobsRange } from "./market-jobs-date-range";
import {
  Accumulator,
  Trend,
  bigramsOf,
  bump,
  capitalizeWords,
  humanizeCategorySlug,
  humanizeSkill,
  median,
  newAccumulator,
  skillPairsOf,
  tokenizeText,
  trendOf,
  trigramsOf,
} from "./market-jobs-text.util";

/** A deliberately small, fixed set of windows -- the whole point of a daily
 *  snapshot is a bounded number of precomputed reports (Part: all-categories
 *  keyword research rebuild, 2026-12-08, explicit user request to cut
 *  recurring load by updating once a day rather than on every page view).
 *  Each one is a real `MarketJobsRangeName` resolveMarketJobsRange already
 *  understands. CUSTOM dates have no snapshot -- not requested, and an
 *  arbitrary custom window can't be precomputed ahead of time anyway. */
export const SNAPSHOT_RANGE_KEYS = ["LAST_WEEK", "LAST_MONTH", "LAST_QUARTER", "ALL_TIME"] as const;
export type SnapshotRangeKey = (typeof SNAPSHOT_RANGE_KEYS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_TERM_COUNT = 3;
const MIN_OPPORTUNITY_JOB_COUNT = 10;

/** Real incident, 2026-12-08: generating ALL_TIME on this 2GB box OOM-killed
 *  the API in a crash loop (`FATAL ERROR: Ineffective mark-compacts near
 *  heap limit`) within ~30-90s of each restart, every time someone opened
 *  the page and the browser retried against the freshly-restarted process.
 *  The raw row array itself (~13k rows, title+description+skills) is only
 *  ~15-25MB -- NOT the actual hog. The real driver is unbounded Map growth:
 *  every one of potentially 100+ category/subcategory buckets accumulates
 *  its OWN title-word/phrase/trigram/description-word/phrase/skill/
 *  skill-pair Maps, and trigram cardinality in particular grows close to
 *  linearly with total words processed (each row contributes ~N-2 mostly-
 *  unique trigrams) -- across the whole ALL_TIME dataset this reaches
 *  millions of distinct Map entries, each with real V8 object overhead.
 *
 *  Fix: every row still counts toward the bucket's real aggregate stats
 *  (jobCount, avg applicants, avg budget, posting rate) -- those are O(1)
 *  per row and cheap regardless of scale. Only the expensive TEXT MINING
 *  (tokenize/bigram/trigram/skill/skill-pair) is capped to this many of
 *  the most-recently-published rows PER BUCKET (the main `rows` query is
 *  ordered newest-first) -- past the cap, a row still counts but is no
 *  longer fed into the word/phrase Maps. 1,500 real postings is already
 *  far more than enough to find genuinely common keywords/skills; it just
 *  refuses to keep growing the Maps past that for an oversized bucket. */
const TEXT_MINING_SAMPLE_CAP = 1500;
/** Bounds C(n,2) skill-pair growth for the rare posting tagged with an
 *  unusually large skills list -- 12 skills is already 66 pairs, plenty. */
const MAX_SKILLS_FOR_PAIRING = 12;
/** Each description is tokenized in full before this slice happens
 *  (tokenizeText has no length limit of its own), so this also bounds how
 *  much per-row CPU/words a single long description can contribute --
 *  lowered from an earlier 400 specifically by this incident. */
const DESCRIPTION_TOKEN_CAP = 150;

/** Real incident #2, 2026-12-14/15/16: even with TEXT_MINING_SAMPLE_CAP in
 *  place, ALL_TIME OOM'd again -- THREE separate times -- on this same 2GB
 *  box. A first patch capped the raw `rows`/`prevRows` fetch at 40,000,
 *  which still crashed: 40k full title+description+skills rows, bucketed
 *  into up to ~76 category/subcategory `BucketAgg`s (7 Maps each) ALL held
 *  in memory simultaneously for the whole computation, was still enough to
 *  exceed the heap. Raising the cap again would only buy time against a
 *  table that gets bigger every hour forever (no retention window) --
 *  capping *how much gets loaded* doesn't fix the shape of the bug, which
 *  is doing DB-sized aggregation in Node instead of in Postgres.
 *
 *  Real fix, two parts (see generateForRange):
 *  1. Every real aggregate (jobCount, avgApplicants, avgFixedBudget,
 *     avgHourlyRate, oldest, previous-period jobCount) is now computed via
 *     Prisma `groupBy` -- O(number of buckets), not O(row count), correct
 *     for the FULL dataset regardless of how large it grows. This is the
 *     same idiom already used elsewhere in this codebase (see
 *     SendingQueueService.getDashboard).
 *  2. The keyword/phrase/trigram/skill mining genuinely can't be done in
 *     SQL, but doesn't need every bucket's sample resident at once --
 *     each category/subcategory bucket gets its OWN bounded query
 *     (TEXT_MINING_SAMPLE_CAP rows, newest-first), processed and finished
 *     before the next bucket's query even runs. Peak memory is bounded by
 *     ONE bucket's sample, never by total row count or total bucket count. */

/** Part: keyword research history, 2026-12-08 -- bounds
 *  MarketJobsKeywordSnapshotHistory's growth per (org, rangeKey). At one
 *  generation/day this is ~3 months of real history; manual "Refresh now"
 *  clicks use up slots faster, which is an acceptable trade (an honest log
 *  of what was actually generated, not padded out to exactly N days). */
const HISTORY_RETENTION_COUNT = 90;

/** How many distinct DAYS of history the conclusion engine compares (Part:
 *  history conclusion, 2026-12-08). Bounded because each snapshot's `data`
 *  blob is ~1MB+ of nested term lists and they're read one at a time (see
 *  getHistoryInsights) -- 12 days is plenty to tell a persistent keyword
 *  from a one-day blip without turning a page load into a memory event on
 *  a box that's already had one real OOM in this module. */
const HISTORY_INSIGHT_MAX_SNAPSHOTS = 12;

/** Floor for a subcategory to be worth ranking WITHIN its own category
 *  (Part: per-category subcategory picks, 2026-12-08). Deliberately much
 *  lower than MIN_OPPORTUNITY_JOB_COUNT's market-wide bar -- a real
 *  subcategory inside a niche can be genuinely small and still be the
 *  right place to point a profile. */
const MIN_SUBCATEGORY_PICK_JOB_COUNT = 3;
const MAX_SUBCATEGORY_PICKS = 6;

/**
 * Ranks a category's OWN subcategories against each other (Part: explicit
 * user report, 2026-12-08 -- "i couldn't see any sub category to boost for
 * web development, ecommerce or ai automation").
 *
 * Root cause this fixes: the market-wide `topSubcategoryOpportunities`
 * list only keeps buckets at-or-below the MARKET median competition, so a
 * structurally competitive category is excluded wholesale -- confirmed
 * live: Web/Mobile/Software Dev averages ~43 bids/job while the buckets
 * that did make the global list sit at 3.6-11.4, so none of its 12 real
 * subcategories could ever appear no matter how good they were
 * *relative to each other*. "Which subcategory should I boost for web
 * development" is a within-category question and has to be answered
 * within that category.
 *
 * Ranked by demand-per-unit-of-competition (postings/day ÷ avg bids/job)
 * -- a plain, explainable ratio, not an opaque score. The single
 * lowest-competition subcategory is additionally flagged, because the
 * ratio alone tends to favour the highest-volume option and the
 * least-contested one is a genuinely different play worth seeing.
 */
function rankSubcategoriesWithinCategory<
  T extends {
    subcategorySlug: string | null;
    subcategoryLabel: string | null;
    jobCount: number;
    avgJobsPostedPerDay: number;
    avgApplicants: number | null;
    avgFixedBudget: number | null;
    avgHourlyRate: number | null;
    boostingKeywords: BoostingKeyword[];
  },
>(subs: T[]) {
  const eligible = subs.filter((s) => s.jobCount >= MIN_SUBCATEGORY_PICK_JOB_COUNT && s.subcategorySlug);
  if (eligible.length === 0) return [];

  const withComp = eligible.filter((s) => s.avgApplicants != null && (s.avgApplicants as number) > 0);
  const lowestCompSlug =
    withComp.length > 0
      ? withComp.reduce((min, s) => ((s.avgApplicants as number) < (min.avgApplicants as number) ? s : min)).subcategorySlug
      : null;

  return eligible
    .map((s) => {
      const comp = s.avgApplicants != null && s.avgApplicants > 0 ? s.avgApplicants : null;
      const ratio = comp != null ? s.avgJobsPostedPerDay / comp : s.avgJobsPostedPerDay;
      const parts = [`~${s.avgJobsPostedPerDay}/day`];
      if (comp != null) parts.push(`~${comp} avg bids/job`);
      if (s.avgHourlyRate != null) parts.push(`~$${s.avgHourlyRate}/hr`);
      else if (s.avgFixedBudget != null) parts.push(`~$${s.avgFixedBudget} fixed`);
      return {
        subcategorySlug: s.subcategorySlug as string,
        subcategoryLabel: s.subcategoryLabel ?? (s.subcategorySlug as string),
        jobCount: s.jobCount,
        avgJobsPostedPerDay: s.avgJobsPostedPerDay,
        avgApplicants: s.avgApplicants,
        avgFixedBudget: s.avgFixedBudget,
        avgHourlyRate: s.avgHourlyRate,
        /** postings/day per bid — higher means more work per unit of
         *  competition. Exposed so the UI can show the real figure rather
         *  than just an ordering. */
        opportunityScore: Math.round(ratio * 100) / 100,
        isLowestCompetition: s.subcategorySlug === lowestCompSlug,
        reason: parts.join(" · "),
        boostingKeywords: s.boostingKeywords.slice(0, 5),
      };
    })
    .sort((a, b) => b.opportunityScore - a.opportunityScore)
    .slice(0, MAX_SUBCATEGORY_PICKS);
}

/** Shape of a stored snapshot's `data` blob, as read back for the
 *  conclusion engine. EVERY field is optional on purpose (Part: stale
 *  snapshot shape crash, 2026-12-08): history rows are permanent, so a row
 *  written by an older version of generateForRange genuinely won't have
 *  fields added later -- the digest below must degrade rather than throw. */
interface HistorySnapshotData {
  totalJobCount?: number;
  topCategoryOpportunities?: HistoryOpportunityLike[];
  topSubcategoryOpportunities?: HistoryOpportunityLike[];
  categories?: HistoryBucketLike[];
}

interface HistoryOpportunityLike {
  categorySlug?: string;
  categoryLabel?: string;
  subcategorySlug?: string | null;
  subcategoryLabel?: string | null;
}

interface HistoryBucketLike {
  categorySlug?: string;
  categoryLabel?: string;
  subcategorySlug?: string | null;
  subcategoryLabel?: string | null;
  jobCount?: number;
  avgApplicants?: number | null;
  avgFixedBudget?: number | null;
  avgHourlyRate?: number | null;
  boostingKeywords?: { label?: string; type?: string; count?: number }[];
  subcategories?: HistoryBucketLike[];
}

/** One snapshot boiled down to just what cross-snapshot comparison needs,
 *  so the ~1MB source blob can be released immediately after. */
interface SnapshotDigest {
  generatedAt: Date;
  totalJobCount: number;
  /** label -> best count seen for it anywhere in this snapshot. */
  boostingLabels: Map<string, { type: "phrase" | "skill"; count: number }>;
  /** "catSlug" | "catSlug::subSlug" -> display label. */
  recommendedBuckets: Map<string, string>;
  categories: Map<string, { label: string; jobCount: number; avgApplicants: number | null; avgFixedBudget: number | null; avgHourlyRate: number | null }>;
}

function digestSnapshot(generatedAt: Date, totalJobCount: number, data: HistorySnapshotData): SnapshotDigest {
  const boostingLabels = new Map<string, { type: "phrase" | "skill"; count: number }>();
  const recommendedBuckets = new Map<string, string>();
  const categories = new Map<string, { label: string; jobCount: number; avgApplicants: number | null; avgFixedBudget: number | null; avgHourlyRate: number | null }>();

  const absorbBoosting = (bucket: HistoryBucketLike) => {
    for (const k of bucket.boostingKeywords ?? []) {
      if (!k?.label) continue;
      const type: "phrase" | "skill" = k.type === "skill" ? "skill" : "phrase";
      const count = typeof k.count === "number" ? k.count : 0;
      const existing = boostingLabels.get(k.label);
      if (!existing || count > existing.count) boostingLabels.set(k.label, { type, count });
    }
  };

  for (const cat of data.categories ?? []) {
    if (!cat?.categorySlug) continue;
    categories.set(cat.categorySlug, {
      label: cat.categoryLabel ?? cat.categorySlug,
      jobCount: typeof cat.jobCount === "number" ? cat.jobCount : 0,
      avgApplicants: cat.avgApplicants ?? null,
      avgFixedBudget: cat.avgFixedBudget ?? null,
      avgHourlyRate: cat.avgHourlyRate ?? null,
    });
    absorbBoosting(cat);
    for (const sub of cat.subcategories ?? []) absorbBoosting(sub);
  }

  for (const opp of [...(data.topCategoryOpportunities ?? []), ...(data.topSubcategoryOpportunities ?? [])]) {
    if (!opp?.categorySlug) continue;
    const key = opp.subcategorySlug ? `${opp.categorySlug}::${opp.subcategorySlug}` : opp.categorySlug;
    const label = opp.subcategorySlug
      ? `${opp.categoryLabel ?? opp.categorySlug} → ${opp.subcategoryLabel ?? opp.subcategorySlug}`
      : (opp.categoryLabel ?? opp.categorySlug);
    recommendedBuckets.set(key, label);
  }

  return { generatedAt, totalJobCount: totalJobCount ?? 0, boostingLabels, recommendedBuckets, categories };
}

type FullRow = {
  title: string;
  description: string;
  skills: string[];
  category: string | null;
  subcategory: string | null;
  totalApplicants: number | null;
  pricingType: string;
  fixedAmountValue: number | null;
  hourlyBudgetMinValue: number | null;
  hourlyBudgetMaxValue: number | null;
  publishedDateTime: Date;
};

type LightRow = { title: string; skills: string[]; category: string | null; subcategory: string | null };

interface BucketAgg {
  jobCount: number;
  applicantSum: number;
  applicantN: number;
  fixedSum: number;
  fixedN: number;
  hourlySum: number;
  hourlyN: number;
  oldest: Date | null;
  titleWordAcc: Map<string, Accumulator>;
  titlePhraseAcc: Map<string, Accumulator>;
  titleTrigramAcc: Map<string, Accumulator>;
  descWords: Map<string, number>;
  descPhrases: Map<string, number>;
  skillAcc: Map<string, Accumulator>;
  skillPairCounts: Map<string, number>;
}

function newBucketAgg(): BucketAgg {
  return {
    jobCount: 0,
    applicantSum: 0,
    applicantN: 0,
    fixedSum: 0,
    fixedN: 0,
    hourlySum: 0,
    hourlyN: 0,
    oldest: null,
    titleWordAcc: new Map(),
    titlePhraseAcc: new Map(),
    titleTrigramAcc: new Map(),
    descWords: new Map(),
    descPhrases: new Map(),
    skillAcc: new Map(),
    skillPairCounts: new Map(),
  };
}

interface PrevBucket {
  jobCount: number;
  words: Map<string, number>;
  phrases: Map<string, number>;
  skills: Map<string, number>;
}

function newPrevBucket(): PrevBucket {
  return { jobCount: 0, words: new Map(), phrases: new Map(), skills: new Map() };
}

function accumulateRow(b: BucketAgg, r: FullRow): void {
  b.jobCount++;
  if (r.totalApplicants != null) {
    b.applicantSum += r.totalApplicants;
    b.applicantN++;
  }
  if (r.pricingType === "FIXED" && r.fixedAmountValue != null) {
    b.fixedSum += r.fixedAmountValue;
    b.fixedN++;
  }
  if (r.pricingType === "HOURLY" && r.hourlyBudgetMinValue != null && r.hourlyBudgetMaxValue != null) {
    b.hourlySum += (r.hourlyBudgetMinValue + r.hourlyBudgetMaxValue) / 2;
    b.hourlyN++;
  }
  if (!b.oldest || r.publishedDateTime < b.oldest) b.oldest = r.publishedDateTime;

  // Every row counts toward the real aggregate stats above regardless of
  // scale (cheap, O(1)) -- but the expensive word/phrase/trigram/skill-pair
  // mining below is capped per bucket (see TEXT_MINING_SAMPLE_CAP's own
  // docblock -- this is the actual fix for the 2026-12-08 OOM incident).
  // `rows` is fetched newest-first, so "first N encountered" means the N
  // most recently published postings in this bucket, not an arbitrary mix.
  if (b.jobCount > TEXT_MINING_SAMPLE_CAP) return;

  const titleWords = tokenizeText(r.title);
  for (const w of titleWords) bump(b.titleWordAcc, w, r);
  for (const p of bigramsOf(titleWords)) bump(b.titlePhraseAcc, p, r);
  for (const t of trigramsOf(titleWords)) bump(b.titleTrigramAcc, t, r);

  // Capped -- descriptions can run long, the first ~150 tokens already
  // carry the real requirements, and this bounds per-row phrase/trigram
  // cardinality too (lowered from 400 by the same OOM incident).
  const descTokens = tokenizeText(r.description).slice(0, DESCRIPTION_TOKEN_CAP);
  for (const w of descTokens) b.descWords.set(w, (b.descWords.get(w) ?? 0) + 1);
  for (const p of bigramsOf(descTokens)) b.descPhrases.set(p, (b.descPhrases.get(p) ?? 0) + 1);

  for (const s of r.skills) bump(b.skillAcc, s, r);
  const pairSkills = r.skills.length > MAX_SKILLS_FOR_PAIRING ? r.skills.slice(0, MAX_SKILLS_FOR_PAIRING) : r.skills;
  for (const [a, c] of skillPairsOf(pairSkills)) {
    const key = `${a}|${c}`;
    b.skillPairCounts.set(key, (b.skillPairCounts.get(key) ?? 0) + 1);
  }
}

function accumulatePrev(b: PrevBucket, r: LightRow): void {
  b.jobCount++;
  const w = tokenizeText(r.title);
  for (const x of w) b.words.set(x, (b.words.get(x) ?? 0) + 1);
  for (const p of bigramsOf(w)) b.phrases.set(p, (b.phrases.get(p) ?? 0) + 1);
  for (const s of r.skills) b.skills.set(s, (b.skills.get(s) ?? 0) + 1);
}

function buildStat(label: string, acc: Accumulator, prevCount: number) {
  return {
    label,
    count: acc.count,
    previousCount: prevCount,
    trend: trendOf(acc.count, prevCount) as Trend,
    avgApplicants: acc.applicantN ? Math.round((acc.applicantSum / acc.applicantN) * 10) / 10 : null,
    sampleTitles: acc.sampleTitles,
  };
}

function topAcc(map: Map<string, Accumulator>, prevCounts: Map<string, number>, n: number) {
  return [...map.entries()]
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, n)
    .map(([label, acc]) => buildStat(label, acc, prevCounts.get(label) ?? 0));
}

type PhraseStat = ReturnType<typeof buildStat>;
type SkillStat = PhraseStat & { prettyLabel: string; avgFixedBudget: number | null; avgHourlyRate: number | null };

interface BoostingKeyword {
  label: string;
  type: "phrase" | "skill";
  count: number;
  trend: Trend;
  avgApplicants: number | null;
  reason: string;
}

/** The actual answer to "what boosting keywords are working properly"
 *  (Part: all-categories keyword research rebuild, 2026-12-08, explicit
 *  user request). This app has no attribution data linking a specific
 *  keyword to an actual won bid, so "working" is defined honestly from
 *  what the synced marketplace data CAN show: genuinely rising or
 *  above-typical demand, combined with competition (avg bids/job) at or
 *  below this bucket's own median -- i.e. keywords worth leaning on
 *  because real demand for them is healthy or growing AND they aren't
 *  already saturated with proposals. Deliberately explainable (every
 *  pick ships with a plain-English reason), not a black-box score. */
function pickBoostingKeywords(phrases: PhraseStat[], skills: SkillStat[]): BoostingKeyword[] {
  const pool: { label: string; type: "phrase" | "skill"; count: number; trend: Trend; avgApplicants: number | null }[] = [
    ...phrases.map((p) => ({ label: p.label, type: "phrase" as const, count: p.count, trend: p.trend, avgApplicants: p.avgApplicants })),
    ...skills.map((s) => ({ label: s.prettyLabel, type: "skill" as const, count: s.count, trend: s.trend, avgApplicants: s.avgApplicants })),
  ].filter((x) => x.count >= MIN_TERM_COUNT);
  if (pool.length === 0) return [];

  const countMedian = median(pool.map((x) => x.count));
  const compValues = pool.map((x) => x.avgApplicants).filter((v): v is number => v != null);
  const compMedian = compValues.length ? median(compValues) : null;

  const passing = pool.filter(
    (x) =>
      (x.trend === "up" || x.trend === "new" || x.count >= countMedian) &&
      (x.avgApplicants == null || compMedian == null || x.avgApplicants <= compMedian),
  );

  return passing
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((x) => {
      const parts: string[] = [];
      if (x.trend === "new") parts.push("new demand");
      else if (x.trend === "up") parts.push("rising demand");
      else parts.push(`${x.count} postings`);
      if (x.avgApplicants != null) parts.push(`~${x.avgApplicants} avg bids/job`);
      return { ...x, reason: parts.join(" · ") };
    });
}

function buildSuggestedTitle(titleTrigrams: { label: string }[], titlePhrases: { label: string }[], skills: SkillStat[]): string | null {
  if (titleTrigrams.length > 0) {
    return `${capitalizeWords(titleTrigrams[0].label)}${skills[0] ? ` — ${skills[0].prettyLabel}${skills[1] ? ` & ${skills[1].prettyLabel}` : ""}` : ""}`;
  }
  if (titlePhrases.length > 0) {
    return `${capitalizeWords(titlePhrases[0].label)}${skills[1] ? ` — ${skills[0]?.prettyLabel} & ${skills[1].prettyLabel}` : ""}`;
  }
  return null;
}

@Injectable()
export class MarketJobsKeywordSnapshotService {
  private readonly logger = new Logger(MarketJobsKeywordSnapshotService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getSnapshot(orgId: string, rangeKey: SnapshotRangeKey) {
    const existing = await this.prisma.marketJobsKeywordSnapshot.findUnique({
      where: { orgId_rangeKey: { orgId, rangeKey } },
    });
    if (existing) return existing.data as Record<string, unknown>;
    // Lazy bootstrap -- the very first request before the daily cron has
    // ever run for this org shouldn't come back empty; every request after
    // that reads the cached row instead of recomputing.
    return this.generateForRange(orgId, rangeKey);
  }

  async refreshAllForOrg(orgId: string): Promise<void> {
    for (const rangeKey of SNAPSHOT_RANGE_KEYS) {
      try {
        await this.generateForRange(orgId, rangeKey);
      } catch (err) {
        this.logger.error(`Keyword snapshot generation failed for org ${orgId}, range ${rangeKey}: ${(err as Error).message}`);
      }
    }
  }

  async generateForRange(orgId: string, rangeKey: SnapshotRangeKey): Promise<Record<string, unknown>> {
    const { from, to } = resolveMarketJobsRange(rangeKey, new Date());
    const spanMs = Math.max(to.getTime() - from.getTime(), DAY_MS);
    const prevFrom = new Date(from.getTime() - spanMs);
    const prevTo = from;
    const windowDays = Math.max(spanMs / DAY_MS, 1);

    // Part 1 -- real aggregate stats, DB-side, over the FULL dataset (not a
    // capped sample). See this file's top-of-file incident docblock for why.
    const [totalJobCount, catStats, subStats, prevCatStats, prevSubStats] = await Promise.all([
      this.prisma.upworkMarketJobPosting.count({ where: { orgId, publishedDateTime: { gte: from, lte: to } } }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["category"],
        where: { orgId, category: { not: null }, publishedDateTime: { gte: from, lte: to } },
        _count: { _all: true },
        _avg: { totalApplicants: true, fixedAmountValue: true, hourlyBudgetMinValue: true, hourlyBudgetMaxValue: true },
        _min: { publishedDateTime: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["category", "subcategory"],
        where: { orgId, category: { not: null }, subcategory: { not: null }, publishedDateTime: { gte: from, lte: to } },
        _count: { _all: true },
        _avg: { totalApplicants: true, fixedAmountValue: true, hourlyBudgetMinValue: true, hourlyBudgetMaxValue: true },
        _min: { publishedDateTime: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["category"],
        where: { orgId, category: { not: null }, publishedDateTime: { gte: prevFrom, lt: prevTo } },
        _count: { _all: true },
      }),
      this.prisma.upworkMarketJobPosting.groupBy({
        by: ["category", "subcategory"],
        where: { orgId, category: { not: null }, subcategory: { not: null }, publishedDateTime: { gte: prevFrom, lt: prevTo } },
        _count: { _all: true },
      }),
    ]);

    interface RealStats {
      jobCount: number;
      avgApplicants: number | null;
      avgFixedBudget: number | null;
      avgHourlyRate: number | null;
      oldest: Date | null;
      prevJobCount: number;
    }
    // Mathematically identical to averaging each row's own (min+max)/2 --
    // average is linear, so avg((min_i+max_i)/2) == (avg(min_i)+avg(max_i))/2.
    const avgHourly = (min: number | null, max: number | null): number | null =>
      min != null && max != null ? Math.round(((min + max) / 2) * 10) / 10 : null;

    const catReal = new Map<string, RealStats>();
    for (const row of catStats) {
      if (!row.category) continue;
      catReal.set(row.category, {
        jobCount: row._count._all,
        avgApplicants: row._avg.totalApplicants != null ? Math.round(row._avg.totalApplicants * 10) / 10 : null,
        avgFixedBudget: row._avg.fixedAmountValue != null ? Math.round(row._avg.fixedAmountValue) : null,
        avgHourlyRate: avgHourly(row._avg.hourlyBudgetMinValue, row._avg.hourlyBudgetMaxValue),
        oldest: row._min.publishedDateTime,
        prevJobCount: 0,
      });
    }
    for (const row of prevCatStats) {
      if (!row.category) continue;
      const existing = catReal.get(row.category);
      if (existing) existing.prevJobCount = row._count._all;
    }

    const subReal = new Map<string, RealStats>();
    for (const row of subStats) {
      if (!row.category || !row.subcategory) continue;
      subReal.set(`${row.category}::${row.subcategory}`, {
        jobCount: row._count._all,
        avgApplicants: row._avg.totalApplicants != null ? Math.round(row._avg.totalApplicants * 10) / 10 : null,
        avgFixedBudget: row._avg.fixedAmountValue != null ? Math.round(row._avg.fixedAmountValue) : null,
        avgHourlyRate: avgHourly(row._avg.hourlyBudgetMinValue, row._avg.hourlyBudgetMaxValue),
        oldest: row._min.publishedDateTime,
        prevJobCount: 0,
      });
    }
    for (const row of prevSubStats) {
      if (!row.category || !row.subcategory) continue;
      const existing = subReal.get(`${row.category}::${row.subcategory}`);
      if (existing) existing.prevJobCount = row._count._all;
    }

    // Part 2 -- bounded, ONE BUCKET AT A TIME text mining. Each bucket's
    // rows are fetched, mined, and released before the next bucket's query
    // even runs -- peak memory is bounded by TEXT_MINING_SAMPLE_CAP rows,
    // never by the number of buckets or the table's total size.
    const fullRowSelect = {
      title: true,
      description: true,
      skills: true,
      category: true,
      subcategory: true,
      totalApplicants: true,
      pricingType: true,
      fixedAmountValue: true,
      hourlyBudgetMinValue: true,
      hourlyBudgetMaxValue: true,
      publishedDateTime: true,
    } as const;
    const lightRowSelect = { title: true, skills: true, category: true, subcategory: true } as const;

    const catAgg = new Map<string, BucketAgg>();
    for (const category of catReal.keys()) {
      const bucketRows = (await this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, category, publishedDateTime: { gte: from, lte: to } },
        orderBy: { publishedDateTime: "desc" },
        take: TEXT_MINING_SAMPLE_CAP,
        select: fullRowSelect,
      })) as FullRow[];
      const agg = newBucketAgg();
      for (const r of bucketRows) accumulateRow(agg, r);
      catAgg.set(category, agg);
    }

    const subAgg = new Map<string, BucketAgg>();
    for (const key of subReal.keys()) {
      const [category, subcategory] = key.split("::");
      const bucketRows = (await this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, category, subcategory, publishedDateTime: { gte: from, lte: to } },
        orderBy: { publishedDateTime: "desc" },
        take: TEXT_MINING_SAMPLE_CAP,
        select: fullRowSelect,
      })) as FullRow[];
      const agg = newBucketAgg();
      for (const r of bucketRows) accumulateRow(agg, r);
      subAgg.set(key, agg);
    }

    const prevCat = new Map<string, PrevBucket>();
    for (const category of catReal.keys()) {
      const bucketRows = await this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, category, publishedDateTime: { gte: prevFrom, lt: prevTo } },
        orderBy: { publishedDateTime: "desc" },
        take: TEXT_MINING_SAMPLE_CAP,
        select: lightRowSelect,
      });
      const prev = newPrevBucket();
      for (const r of bucketRows) accumulatePrev(prev, r);
      prevCat.set(category, prev);
    }

    const prevSub = new Map<string, PrevBucket>();
    for (const key of subReal.keys()) {
      const [category, subcategory] = key.split("::");
      const bucketRows = await this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, category, subcategory, publishedDateTime: { gte: prevFrom, lt: prevTo } },
        orderBy: { publishedDateTime: "desc" },
        take: TEXT_MINING_SAMPLE_CAP,
        select: lightRowSelect,
      });
      const prev = newPrevBucket();
      for (const r of bucketRows) accumulatePrev(prev, r);
      prevSub.set(key, prev);
    }

    const buildResult = (
      key: string,
      categorySlug: string,
      subcategorySlug: string | null,
      agg: BucketAgg,
      real: RealStats,
      prev: PrevBucket | undefined,
    ) => {
      const titlePhrases = topAcc(agg.titlePhraseAcc, prev?.phrases ?? new Map(), 15);
      const skillsList: SkillStat[] = topAcc(agg.skillAcc, prev?.skills ?? new Map(), 20).map((s) => {
        const acc = agg.skillAcc.get(s.label)!;
        return {
          ...s,
          prettyLabel: humanizeSkill(s.label),
          avgFixedBudget: acc.fixedN ? Math.round(acc.fixedSum / acc.fixedN) : null,
          avgHourlyRate: acc.hourlyN ? Math.round((acc.hourlySum / acc.hourlyN) * 10) / 10 : null,
        };
      });
      const titleTrigrams = [...agg.titleTrigramAcc.entries()]
        .sort(([, a], [, b]) => b.count - a.count)
        .slice(0, 10)
        .map(([label, acc]) => ({ label, count: acc.count, sampleTitles: acc.sampleTitles }));
      const skillPairs = [...agg.skillPairCounts.entries()]
        .sort(([, a], [, b]) => b - a)
        .slice(0, 15)
        .map(([pairKey, count]) => {
          const [a, c] = pairKey.split("|");
          return { a: humanizeSkill(a), b: humanizeSkill(c), count };
        });
      const descriptionKeywords = [...agg.descWords.entries()].sort(([, a], [, b]) => b - a).slice(0, 20).map(([label, count]) => ({ label, count }));
      const descriptionPhrases = [...agg.descPhrases.entries()].sort(([, a], [, b]) => b - a).slice(0, 15).map(([label, count]) => ({ label, count }));

      return {
        key,
        categorySlug,
        categoryLabel: humanizeCategorySlug(categorySlug),
        subcategorySlug,
        subcategoryLabel: subcategorySlug ? humanizeCategorySlug(subcategorySlug) : null,
        label: subcategorySlug ? humanizeCategorySlug(subcategorySlug) : humanizeCategorySlug(categorySlug),
        jobCount: real.jobCount,
        previousJobCount: real.prevJobCount,
        jobCountChangePct: real.prevJobCount > 0 ? Math.round(((real.jobCount - real.prevJobCount) / real.prevJobCount) * 1000) / 10 : null,
        avgJobsPostedPerDay: Math.round((real.jobCount / windowDays) * 100) / 100,
        avgApplicants: real.avgApplicants,
        avgFixedBudget: real.avgFixedBudget,
        avgHourlyRate: real.avgHourlyRate,
        oldestPostingCovered: real.oldest,
        suggestedTitle: buildSuggestedTitle(titleTrigrams, titlePhrases, skillsList),
        boostingKeywords: pickBoostingKeywords(titlePhrases, skillsList),
        titleKeywords: topAcc(agg.titleWordAcc, prev?.words ?? new Map(), 20),
        titlePhrases,
        titleTrigrams,
        descriptionKeywords,
        descriptionPhrases,
        skills: skillsList,
        skillPairs,
      };
    };

    const subResultsByCategory = new Map<string, ReturnType<typeof buildResult>[]>();
    for (const [key, agg] of subAgg) {
      const [categorySlug, subcategorySlug] = key.split("::");
      const real = subReal.get(key)!;
      const result = buildResult(key, categorySlug, subcategorySlug, agg, real, prevSub.get(key));
      const list = subResultsByCategory.get(categorySlug) ?? [];
      list.push(result);
      subResultsByCategory.set(categorySlug, list);
    }

    const categories = [...catAgg.entries()]
      .map(([categorySlug, agg]) => {
        const real = catReal.get(categorySlug)!;
        const subs = (subResultsByCategory.get(categorySlug) ?? []).sort((a, b) => b.jobCount - a.jobCount);
        return {
          ...buildResult(categorySlug, categorySlug, null, agg, real, prevCat.get(categorySlug)),
          subcategories: subs,
          // Always populated when this category has any subcategory with
          // real data -- independent of the market-wide competition median
          // that gates topSubcategoryOpportunities below (Part: explicit
          // user report, 2026-12-08 -- see
          // rankSubcategoriesWithinCategory's own docblock for why that
          // global filter made competitive categories like Web/Mobile/
          // Software Dev show no subcategory picks at all).
          subcategoryPicks: rankSubcategoriesWithinCategory(subs),
        };
      })
      .sort((a, b) => b.jobCount - a.jobCount);

    // Cross-category/subcategory "where should I actually point my
    // profile" shortlist (Part: explicit user request -- "so that i know
    // for which profile, which category and subctegory i should select").
    // Requires a known competition figure to qualify -- "low competition"
    // is the whole point of the recommendation, so a bucket with no
    // applicant data at all just doesn't get ranked rather than being
    // guessed into the list.
    const opportunityReason = (b: { avgJobsPostedPerDay: number; avgApplicants: number | null; avgFixedBudget: number | null; avgHourlyRate: number | null }) => {
      const parts = [`~${b.avgJobsPostedPerDay}/day`];
      if (b.avgApplicants != null) parts.push(`~${b.avgApplicants} avg bids`);
      if (b.avgFixedBudget != null) parts.push(`~$${b.avgFixedBudget} avg fixed`);
      if (b.avgHourlyRate != null) parts.push(`~$${b.avgHourlyRate}/hr avg`);
      return parts.join(" · ");
    };

    const rankOpportunities = <T extends { jobCount: number; avgApplicants: number | null; avgJobsPostedPerDay: number }>(buckets: T[]) => {
      const eligible = buckets.filter((b) => b.jobCount >= MIN_OPPORTUNITY_JOB_COUNT && b.avgApplicants != null);
      if (eligible.length === 0) return [];
      const compMedian = median(eligible.map((b) => b.avgApplicants as number));
      return eligible
        .filter((b) => (b.avgApplicants as number) <= compMedian)
        .sort((a, b) => b.avgJobsPostedPerDay - a.avgJobsPostedPerDay)
        .slice(0, 12);
    };

    // `boostingKeywords` included directly on each opportunity (Part:
    // explicit user report, 2026-12-08 -- "when i try to boost my profile,
    // i couldn't see anything that helps me in checking the sub category"):
    // knowing WHICH category/subcategory to target is only half the
    // answer -- without the actual keywords right there, picking a
    // subcategory on Upwork's own Boost feature still meant digging back
    // into that subcategory's own (collapsed-by-default) card to find what
    // to actually type. Capped to 5 -- this is a recommendation surface,
    // not the full keyword breakdown (still available on the bucket's own
    // card for that).
    const topCategoryOpportunities = rankOpportunities(categories).map((b) => ({
      categorySlug: b.categorySlug,
      categoryLabel: b.categoryLabel,
      subcategorySlug: null,
      subcategoryLabel: null,
      jobCount: b.jobCount,
      avgJobsPostedPerDay: b.avgJobsPostedPerDay,
      avgApplicants: b.avgApplicants,
      avgFixedBudget: b.avgFixedBudget,
      avgHourlyRate: b.avgHourlyRate,
      reason: opportunityReason(b),
      boostingKeywords: b.boostingKeywords.slice(0, 5),
    }));
    const allSubcategoryResults = [...subResultsByCategory.values()].flat();
    const topSubcategoryOpportunities = rankOpportunities(allSubcategoryResults).map((b) => ({
      categorySlug: b.categorySlug,
      categoryLabel: b.categoryLabel,
      subcategorySlug: b.subcategorySlug,
      subcategoryLabel: b.subcategoryLabel,
      jobCount: b.jobCount,
      avgJobsPostedPerDay: b.avgJobsPostedPerDay,
      avgApplicants: b.avgApplicants,
      avgFixedBudget: b.avgFixedBudget,
      avgHourlyRate: b.avgHourlyRate,
      reason: opportunityReason(b),
      boostingKeywords: b.boostingKeywords.slice(0, 5),
    }));

    const data = {
      rangeKey,
      rangeFrom: from,
      rangeTo: to,
      generatedAt: new Date(),
      // True total via count() over the full range, not a capped sample --
      // Part: OOM incident #2/#3 fix, see this file's top-of-file docblock.
      totalJobCount,
      categoryCount: categories.length,
      subcategoryCount: allSubcategoryResults.length,
      topCategoryOpportunities,
      topSubcategoryOpportunities,
      categories,
    };

    await this.prisma.marketJobsKeywordSnapshot.upsert({
      where: { orgId_rangeKey: { orgId, rangeKey } },
      create: { orgId, rangeKey, rangeFrom: from, rangeTo: to, data: data as unknown as Prisma.InputJsonValue },
      update: { rangeFrom: from, rangeTo: to, generatedAt: new Date(), data: data as unknown as Prisma.InputJsonValue },
    });
    await this.recordHistory(orgId, rangeKey, from, to, totalJobCount, categories.length, allSubcategoryResults.length, data);

    this.logger.log(
      `Keyword snapshot generated for org ${orgId}, range ${rangeKey}: ${categories.length} categories, ${allSubcategoryResults.length} subcategories, ${totalJobCount} jobs.`,
    );
    return data;
  }

  /** Part: keyword research history, 2026-12-08, explicit user request --
   *  "create a module in which i can see the history as well," asked right
   *  after learning the main snapshot table overwrites in place. Every
   *  generation (daily cron, manual refresh, or lazy first-generate) gets
   *  its own permanent row here; pruned back to HISTORY_RETENTION_COUNT per
   *  (org, rangeKey) right after insert so this can't grow unbounded. */
  private async recordHistory(
    orgId: string,
    rangeKey: SnapshotRangeKey,
    from: Date,
    to: Date,
    totalJobCount: number,
    categoryCount: number,
    subcategoryCount: number,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.marketJobsKeywordSnapshotHistory.create({
      data: {
        orgId,
        rangeKey,
        rangeFrom: from,
        rangeTo: to,
        totalJobCount,
        categoryCount,
        subcategoryCount,
        data: data as unknown as Prisma.InputJsonValue,
      },
    });

    const stale = await this.prisma.marketJobsKeywordSnapshotHistory.findMany({
      where: { orgId, rangeKey },
      orderBy: { generatedAt: "desc" },
      skip: HISTORY_RETENTION_COUNT,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.marketJobsKeywordSnapshotHistory.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
    }
  }

  /** Lightweight list for the History module's browse view -- deliberately
   *  excludes `data` (the heavy JSON blob); only getHistoryEntry below
   *  fetches one entry's full report. */
  async listHistory(orgId: string, rangeKey: SnapshotRangeKey, limit = 60) {
    return this.prisma.marketJobsKeywordSnapshotHistory.findMany({
      where: { orgId, rangeKey },
      orderBy: { generatedAt: "desc" },
      take: Math.min(Math.max(limit, 1), HISTORY_RETENTION_COUNT),
      select: {
        id: true,
        rangeKey: true,
        rangeFrom: true,
        rangeTo: true,
        generatedAt: true,
        totalJobCount: true,
        categoryCount: true,
        subcategoryCount: true,
      },
    });
  }

  async getHistoryEntry(orgId: string, id: string) {
    const entry = await this.prisma.marketJobsKeywordSnapshotHistory.findFirst({ where: { id, orgId } });
    if (!entry) throw new NotFoundException("Snapshot not found.");
    return entry.data as Record<string, unknown>;
  }

  /**
   * The actual CONCLUSION drawn across the stored history (Part: history
   * conclusion, 2026-12-08, explicit user request — "the history panel has
   * only the data not any conclusion, there should be a proper conclusion
   * of the history"). A list of past snapshots on its own answers nothing;
   * the point of keeping history is spotting what HELD UP over time versus
   * what was a one-off blip, which no single snapshot can show.
   *
   * Everything here is derived purely from the stored snapshots — no new
   * Upwork API calls, no re-mining of raw postings. Deliberately honest
   * about its own limits: with fewer than 2 distinct days of history it
   * returns `sufficient: false` and says so rather than inventing trends
   * from a single data point, and emerging/fading analysis additionally
   * needs 4+ days before it reports anything.
   *
   * Deduped to ONE snapshot per UTC day (the latest that day) before any
   * trend math — several manual "Refresh now" clicks in one afternoon
   * would otherwise masquerade as several time points and make a flat
   * market look like a trend.
   */
  async getHistoryInsights(orgId: string, rangeKey: SnapshotRangeKey) {
    const recent = await this.prisma.marketJobsKeywordSnapshotHistory.findMany({
      where: { orgId, rangeKey },
      orderBy: { generatedAt: "desc" },
      // Over-fetch before the per-day dedupe below, so a day with many
      // manual refreshes can't crowd real earlier days out of the window.
      take: HISTORY_INSIGHT_MAX_SNAPSHOTS * 5,
      select: { id: true, generatedAt: true },
    });

    const seenDays = new Set<string>();
    const picked: { id: string; generatedAt: Date }[] = [];
    for (const row of recent) {
      const day = row.generatedAt.toISOString().slice(0, 10);
      if (seenDays.has(day)) continue;
      seenDays.add(day);
      picked.push(row);
      if (picked.length >= HISTORY_INSIGHT_MAX_SNAPSHOTS) break;
    }
    // Oldest -> newest, so every "first vs last" below reads chronologically.
    picked.reverse();

    if (picked.length < 2) {
      return {
        rangeKey,
        sufficient: false,
        snapshotCount: picked.length,
        totalRecordedCount: recent.length,
        reason:
          picked.length === 0
            ? "No history recorded yet for this range. A snapshot is saved every time the report is generated — daily at 12:00 PM PKT, or whenever someone hits Refresh now."
            : "Only one day of history so far. Conclusions need at least two different days to compare — check back after tomorrow's refresh.",
        timeline: [],
        marketTrend: null,
        persistentKeywords: [],
        emergingKeywords: [],
        fadingKeywords: [],
        mostRecommended: [],
        categoryTrends: [],
        takeaways: [],
      };
    }

    // Fetched ONE AT A TIME, not via a single findMany (Part: history
    // conclusion, 2026-12-08) -- each snapshot's `data` blob is ~1MB+ of
    // nested term lists, so loading a dozen simultaneously would put tens
    // of MB of parsed objects on the heap at once. This module has already
    // had one real OOM incident on this 2GB box (see
    // TEXT_MINING_SAMPLE_CAP); peak memory here stays at roughly one blob.
    const snapshots: SnapshotDigest[] = [];
    for (const row of picked) {
      const full = await this.prisma.marketJobsKeywordSnapshotHistory.findUnique({
        where: { id: row.id },
        select: { generatedAt: true, totalJobCount: true, data: true },
      });
      if (!full) continue;
      snapshots.push(digestSnapshot(full.generatedAt, full.totalJobCount, full.data as unknown as HistorySnapshotData));
    }
    if (snapshots.length < 2) {
      return {
        rangeKey,
        sufficient: false,
        snapshotCount: snapshots.length,
        totalRecordedCount: recent.length,
        reason: "Stored history couldn't be read back far enough to compare. Try again after the next refresh.",
        timeline: [],
        marketTrend: null,
        persistentKeywords: [],
        emergingKeywords: [],
        fadingKeywords: [],
        mostRecommended: [],
        categoryTrends: [],
        takeaways: [],
      };
    }

    const n = snapshots.length;
    const first = snapshots[0];
    const last = snapshots[n - 1];

    const timeline = snapshots.map((s) => ({
      generatedAt: s.generatedAt,
      totalJobCount: s.totalJobCount,
    }));

    const marketTrend = {
      firstAt: first.generatedAt,
      lastAt: last.generatedAt,
      firstJobCount: first.totalJobCount,
      lastJobCount: last.totalJobCount,
      changePct: first.totalJobCount > 0 ? Math.round(((last.totalJobCount - first.totalJobCount) / first.totalJobCount) * 1000) / 10 : null,
      direction: trendOf(last.totalJobCount, first.totalJobCount) as Trend,
    };

    // --- Keyword staying power -------------------------------------------
    // Counted per SNAPSHOT, not per bucket: a keyword recommended across
    // five categories in one snapshot is still just one day's evidence.
    const keywordAppearances = new Map<string, { type: "phrase" | "skill"; days: number; lastIndex: number; firstIndex: number; bestCount: number }>();
    snapshots.forEach((snap, index) => {
      for (const [label, meta] of snap.boostingLabels) {
        const existing = keywordAppearances.get(label);
        if (existing) {
          existing.days++;
          existing.lastIndex = index;
          existing.bestCount = Math.max(existing.bestCount, meta.count);
        } else {
          keywordAppearances.set(label, { type: meta.type, days: 1, firstIndex: index, lastIndex: index, bestCount: meta.count });
        }
      }
    });

    const inLatest = (k: { lastIndex: number }) => k.lastIndex === n - 1;
    const persistentKeywords = [...keywordAppearances.entries()]
      // >=60% of days AND still present in the most recent snapshot --
      // something that dominated early then vanished is NOT "persistent",
      // it belongs under fading below.
      .filter(([, k]) => k.days / n >= 0.6 && inLatest(k))
      .sort((a, b) => b[1].days - a[1].days || b[1].bestCount - a[1].bestCount)
      .slice(0, 12)
      .map(([label, k]) => ({
        label,
        type: k.type,
        daysPresent: k.days,
        totalDays: n,
        peakCount: k.bestCount,
        note: `Recommended on ${k.days} of ${n} days`,
      }));

    // Emerging/fading need enough days that a half-split means something.
    const halfSplitUsable = n >= 4;
    const olderCutoff = Math.floor(n / 2);
    const wasInOlderHalf = (k: { firstIndex: number }) => k.firstIndex < olderCutoff;
    const emergingKeywords = halfSplitUsable
      ? [...keywordAppearances.entries()]
          .filter(([, k]) => !wasInOlderHalf(k) && inLatest(k))
          .sort((a, b) => b[1].bestCount - a[1].bestCount)
          .slice(0, 10)
          .map(([label, k]) => ({
            label,
            type: k.type,
            daysPresent: k.days,
            totalDays: n,
            peakCount: k.bestCount,
            note: `New since ${snapshots[k.firstIndex].generatedAt.toISOString().slice(0, 10)}`,
          }))
      : [];
    const fadingKeywords = halfSplitUsable
      ? [...keywordAppearances.entries()]
          .filter(([, k]) => wasInOlderHalf(k) && k.lastIndex < olderCutoff)
          .sort((a, b) => b[1].bestCount - a[1].bestCount)
          .slice(0, 10)
          .map(([label, k]) => ({
            label,
            type: k.type,
            daysPresent: k.days,
            totalDays: n,
            peakCount: k.bestCount,
            note: `Last recommended ${snapshots[k.lastIndex].generatedAt.toISOString().slice(0, 10)}`,
          }))
      : [];

    // --- How often each bucket was actually recommended -------------------
    const recommendedCounts = new Map<string, { label: string; days: number; isSubcategory: boolean }>();
    snapshots.forEach((snap) => {
      for (const [key, label] of snap.recommendedBuckets) {
        const existing = recommendedCounts.get(key);
        if (existing) existing.days++;
        else recommendedCounts.set(key, { label, days: 1, isSubcategory: key.includes("::") });
      }
    });
    const mostRecommended = [...recommendedCounts.entries()]
      .sort((a, b) => b[1].days - a[1].days)
      .slice(0, 12)
      .map(([key, v]) => ({
        key,
        label: v.label,
        isSubcategory: v.isSubcategory,
        daysRecommended: v.days,
        totalDays: n,
        consistencyPct: Math.round((v.days / n) * 100),
      }));

    // --- Per-category trajectory ------------------------------------------
    const categoryTrends = [...last.categories.entries()]
      .map(([slug, lastStats]) => {
        const firstStats = first.categories.get(slug);
        if (!firstStats) return null;
        const pctChange = (a: number | null, b: number | null) =>
          a != null && b != null && a > 0 ? Math.round(((b - a) / a) * 1000) / 10 : null;
        return {
          categorySlug: slug,
          categoryLabel: lastStats.label,
          firstJobCount: firstStats.jobCount,
          lastJobCount: lastStats.jobCount,
          jobCountChangePct: pctChange(firstStats.jobCount, lastStats.jobCount),
          firstAvgApplicants: firstStats.avgApplicants,
          lastAvgApplicants: lastStats.avgApplicants,
          competitionChangePct: pctChange(firstStats.avgApplicants, lastStats.avgApplicants),
          firstAvgHourlyRate: firstStats.avgHourlyRate,
          lastAvgHourlyRate: lastStats.avgHourlyRate,
          hourlyRateChangePct: pctChange(firstStats.avgHourlyRate, lastStats.avgHourlyRate),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => (b.jobCountChangePct ?? -999) - (a.jobCountChangePct ?? -999));

    // --- Plain-language takeaways -----------------------------------------
    // Generated from the figures above, never a canned opinion -- each line
    // only appears when its own underlying data actually exists.
    const takeaways: string[] = [];
    const dayLabel = (d: Date) => d.toISOString().slice(0, 10);
    takeaways.push(
      `Comparing ${n} day${n === 1 ? "" : "s"} of history (${dayLabel(first.generatedAt)} → ${dayLabel(last.generatedAt)}).`,
    );
    if (marketTrend.changePct != null) {
      const verb = marketTrend.changePct > 0 ? "grew" : marketTrend.changePct < 0 ? "shrank" : "held flat";
      takeaways.push(
        `Postings in this window ${verb}${marketTrend.changePct === 0 ? "" : ` ${Math.abs(marketTrend.changePct)}%`} (${marketTrend.firstJobCount.toLocaleString()} → ${marketTrend.lastJobCount.toLocaleString()}).`,
      );
    }
    if (persistentKeywords.length > 0) {
      takeaways.push(
        `Safest profile keywords — held the recommended list on most days and still there now: ${persistentKeywords.slice(0, 5).map((k) => k.label).join(", ")}.`,
      );
    } else {
      takeaways.push("No keyword has held the recommended list consistently yet — treat current picks as provisional.");
    }
    if (emergingKeywords.length > 0) {
      takeaways.push(`Newly emerging, worth testing: ${emergingKeywords.slice(0, 5).map((k) => k.label).join(", ")}.`);
    }
    if (fadingKeywords.length > 0) {
      takeaways.push(`Dropped off and no longer recommended — consider retiring: ${fadingKeywords.slice(0, 5).map((k) => k.label).join(", ")}.`);
    }
    const topRecommended = mostRecommended[0];
    if (topRecommended) {
      takeaways.push(
        `Most consistently recommended target: ${topRecommended.label} (${topRecommended.daysRecommended} of ${n} days, ${topRecommended.consistencyPct}%).`,
      );
    }
    const biggestGrowth = categoryTrends.find((c) => (c.jobCountChangePct ?? 0) > 0);
    if (biggestGrowth) {
      takeaways.push(`Fastest-growing category by volume: ${biggestGrowth.categoryLabel} (+${biggestGrowth.jobCountChangePct}% postings).`);
    }
    const biggestDecline = [...categoryTrends].reverse().find((c) => (c.jobCountChangePct ?? 0) < 0);
    if (biggestDecline) {
      takeaways.push(`Steepest decline by volume: ${biggestDecline.categoryLabel} (${biggestDecline.jobCountChangePct}% postings).`);
    }
    const competitionRising = [...categoryTrends]
      .filter((c) => c.competitionChangePct != null)
      .sort((a, b) => (b.competitionChangePct ?? 0) - (a.competitionChangePct ?? 0))[0];
    if (competitionRising && (competitionRising.competitionChangePct ?? 0) > 0) {
      takeaways.push(
        `Competition climbed fastest in ${competitionRising.categoryLabel} (+${competitionRising.competitionChangePct}% avg bids/job) — expect to work harder there.`,
      );
    }
    if (!halfSplitUsable) {
      takeaways.push(
        `Only ${n} days recorded — "emerging" and "fading" analysis needs 4+ days before it reports anything, so those sections stay empty for now.`,
      );
    }

    return {
      rangeKey,
      sufficient: true,
      snapshotCount: n,
      totalRecordedCount: recent.length,
      reason: null,
      timeline,
      marketTrend,
      persistentKeywords,
      emergingKeywords,
      fadingKeywords,
      mostRecommended,
      categoryTrends: categoryTrends.slice(0, 15),
      takeaways,
    };
  }
}
