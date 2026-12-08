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

/** Part: keyword research history, 2026-12-08 -- bounds
 *  MarketJobsKeywordSnapshotHistory's growth per (org, rangeKey). At one
 *  generation/day this is ~3 months of real history; manual "Refresh now"
 *  clicks use up slots faster, which is an acceptable trade (an honest log
 *  of what was actually generated, not padded out to exactly N days). */
const HISTORY_RETENTION_COUNT = 90;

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

function bucketFor<T>(map: Map<string, T>, key: string, factory: () => T): T {
  let b = map.get(key);
  if (!b) {
    b = factory();
    map.set(key, b);
  }
  return b;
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

    const [rows, prevRows] = await Promise.all([
      this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, publishedDateTime: { gte: from, lte: to } },
        // Newest-first (Part: 2026-12-08 OOM fix) -- accumulateRow's
        // per-bucket TEXT_MINING_SAMPLE_CAP relies on "first N encountered"
        // meaning the N most recently published postings in that bucket,
        // not an arbitrary mix.
        orderBy: { publishedDateTime: "desc" },
        select: {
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
        },
      }) as Promise<FullRow[]>,
      // Lighter select -- only enough to build the trend baseline, not a
      // second full enrichment pass.
      this.prisma.upworkMarketJobPosting.findMany({
        where: { orgId, publishedDateTime: { gte: prevFrom, lt: prevTo } },
        select: { title: true, skills: true, category: true, subcategory: true },
      }),
    ]);

    const catAgg = new Map<string, BucketAgg>();
    const subAgg = new Map<string, BucketAgg>();
    for (const r of rows) {
      if (!r.category) continue;
      accumulateRow(bucketFor(catAgg, r.category, newBucketAgg), r);
      if (r.subcategory) accumulateRow(bucketFor(subAgg, `${r.category}::${r.subcategory}`, newBucketAgg), r);
    }

    const prevCat = new Map<string, PrevBucket>();
    const prevSub = new Map<string, PrevBucket>();
    for (const r of prevRows) {
      if (!r.category) continue;
      accumulatePrev(bucketFor(prevCat, r.category, newPrevBucket), r);
      if (r.subcategory) accumulatePrev(bucketFor(prevSub, `${r.category}::${r.subcategory}`, newPrevBucket), r);
    }

    const buildResult = (
      key: string,
      categorySlug: string,
      subcategorySlug: string | null,
      agg: BucketAgg,
      prev: PrevBucket | undefined,
    ) => {
      const prevJobCount = prev?.jobCount ?? 0;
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
        jobCount: agg.jobCount,
        previousJobCount: prevJobCount,
        jobCountChangePct: prevJobCount > 0 ? Math.round(((agg.jobCount - prevJobCount) / prevJobCount) * 1000) / 10 : null,
        avgJobsPostedPerDay: Math.round((agg.jobCount / windowDays) * 100) / 100,
        avgApplicants: agg.applicantN ? Math.round((agg.applicantSum / agg.applicantN) * 10) / 10 : null,
        avgFixedBudget: agg.fixedN ? Math.round(agg.fixedSum / agg.fixedN) : null,
        avgHourlyRate: agg.hourlyN ? Math.round((agg.hourlySum / agg.hourlyN) * 10) / 10 : null,
        oldestPostingCovered: agg.oldest,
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
      const result = buildResult(key, categorySlug, subcategorySlug, agg, prevSub.get(key));
      const list = subResultsByCategory.get(categorySlug) ?? [];
      list.push(result);
      subResultsByCategory.set(categorySlug, list);
    }

    const categories = [...catAgg.entries()]
      .map(([categorySlug, agg]) => ({
        ...buildResult(categorySlug, categorySlug, null, agg, prevCat.get(categorySlug)),
        subcategories: (subResultsByCategory.get(categorySlug) ?? []).sort((a, b) => b.jobCount - a.jobCount),
      }))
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
      totalJobCount: rows.length,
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
    await this.recordHistory(orgId, rangeKey, from, to, rows.length, categories.length, allSubcategoryResults.length, data);

    this.logger.log(
      `Keyword snapshot generated for org ${orgId}, range ${rangeKey}: ${categories.length} categories, ${allSubcategoryResults.length} subcategories, ${rows.length} jobs.`,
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
}
