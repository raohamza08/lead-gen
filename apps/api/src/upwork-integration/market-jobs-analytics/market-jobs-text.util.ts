/**
 * Shared text-mining helpers for Job Market Analytics' keyword/skill
 * research (Part: Keyword Research detail pass, 2026-12-02; moved into its
 * own file during the all-categories rebuild, 2026-12-08, so both the
 * on-demand overview service and the new daily snapshot service share one
 * implementation instead of two copies).
 */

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

export function tokenizeText(text: string | null | undefined): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s+]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

export function bigramsOf(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length - 1; i++) out.push(`${words[i]} ${words[i + 1]}`);
  return out;
}

/** 3-word phrases -- a trigram like "shopify store setup" is a far more
 *  literal, copy-into-your-profile phrase than either a single word or a
 *  2-word phrase alone, closer to what someone actually types into
 *  Upwork's own search box. */
export function trigramsOf(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length - 2; i++) out.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

/** Every unique unordered pair of skills tagged on the same posting --
 *  "what gets requested TOGETHER," not just individually, which is what
 *  actually matters for deciding which skills to list side by side on a
 *  profile. Sorted so (a,b) and (b,a) collapse into the same key. */
export function skillPairsOf(skills: string[]): [string, string][] {
  const unique = [...new Set(skills)].sort();
  const out: [string, string][] = [];
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) out.push([unique[i], unique[j]]);
  }
  return out;
}

export type Trend = "new" | "up" | "down" | "flat";

/** >=15% swing counts as a real move, not sampling noise on modest counts. */
export function trendOf(current: number, previous: number): Trend {
  if (previous === 0) return current > 0 ? "new" : "flat";
  if (current >= previous * 1.15) return "up";
  if (current <= previous * 0.85) return "down";
  return "flat";
}

/** Running accumulator for one keyword/phrase/skill bucket -- counts plus
 *  just enough extra signal (avg proposals, a few real sample titles) to
 *  turn "this word appears often" into "this word appears often, draws N
 *  proposals on average, and here's what a real posting using it looks
 *  like." */
export interface Accumulator {
  count: number;
  applicantSum: number;
  applicantN: number;
  fixedSum: number;
  fixedN: number;
  hourlySum: number;
  hourlyN: number;
  sampleTitles: string[];
}

export function newAccumulator(): Accumulator {
  return { count: 0, applicantSum: 0, applicantN: 0, fixedSum: 0, fixedN: 0, hourlySum: 0, hourlyN: 0, sampleTitles: [] };
}

export function bump(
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

export function capitalizeWords(phrase: string): string {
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

/** Upwork's own category/subcategory slugs are underscore-separated lower
 *  case (e.g. "web_development", "graphic_editorial_presentation_design")
 *  -- same humanizing treatment as skills, just the other separator
 *  (Part: all-categories keyword research rebuild, 2026-12-08). */
export function humanizeCategorySlug(slug: string | null | undefined): string {
  if (!slug) return "";
  return capitalizeWords(slug.replace(/_/g, " "));
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
