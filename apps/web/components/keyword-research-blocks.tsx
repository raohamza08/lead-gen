"use client";

import { useState } from "react";
import {
  KeywordResearchTerm,
  KeywordResearchTrigram,
  KeywordResearchSkill,
  KeywordResearchBucket,
  KeywordResearchCategory,
  KeywordResearchOpportunity,
  KeywordResearchSubcategoryPick,
  BoostingKeyword,
  KeywordResearchRangeKey,
} from "../lib/api-client";
import { SectionCard, formatCompact } from "./chart-kit";

/** Shared by the live Job Market Analytics page and the Keyword Research
 *  History module (Part: keyword research history, 2026-12-08) -- both
 *  render the exact same report shape (KeywordResearchSnapshot), just
 *  fed from a live cached snapshot vs. one specific historical row, so
 *  the rendering was extracted here once instead of forked. */

export const KEYWORD_RANGE_OPTIONS: { value: KeywordResearchRangeKey; label: string }[] = [
  { value: "LAST_WEEK", label: "Last Week" },
  { value: "LAST_MONTH", label: "Last Month" },
  { value: "LAST_QUARTER", label: "Last Quarter (3mo)" },
  { value: "ALL_TIME", label: "All Time" },
];

/** Trend arrow for a KeywordResearchTerm/Skill -- silent on "flat" so the
 *  common case doesn't clutter every row with a neutral dash. */
export function TrendBadge({ trend }: { trend: "new" | "up" | "down" | "flat" }) {
  if (trend === "flat") return null;
  if (trend === "new") return <span className="shrink-0 text-[10px] font-medium text-accent">New</span>;
  return (
    <span className={`shrink-0 text-[10px] font-medium ${trend === "up" ? "text-good" : "text-bad"}`}>
      {trend === "up" ? "↑" : "↓"}
    </span>
  );
}

/** One keyword/phrase row -- the real point of "exact keywords" is seeing a
 *  genuine sample title, not just an extracted fragment. */
export function TermList({ title, items, limit = 8 }: { title: string; items: KeywordResearchTerm[] | undefined | null; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const safeItems = items ?? [];
  if (safeItems.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? safeItems : safeItems.slice(0, limit);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">{title}</div>
      <ul className="flex flex-col gap-1.5">
        {visible.map((t) => (
          <li key={t.label} className="flex min-w-0 items-start justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-ink/80">{t.label}</span>
                <TrendBadge trend={t.trend} />
              </div>
              {t.sampleTitles[0] && (
                <div className="mt-0.5 truncate text-[10px] text-ink/40" title={t.sampleTitles.join(" · ")}>
                  e.g. &ldquo;{t.sampleTitles[0]}&rdquo;
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <div className="tabular text-ink/70">{t.count}</div>
              {t.avgApplicants != null && <div className="text-[10px] text-ink/40">{t.avgApplicants} avg. proposals</div>}
            </div>
          </li>
        ))}
      </ul>
      {safeItems.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${safeItems.length}`}
        </button>
      )}
    </div>
  );
}

export function TrigramList({ title, items, limit = 6 }: { title: string; items: KeywordResearchTrigram[] | undefined | null; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const safeItems = items ?? [];
  if (safeItems.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? safeItems : safeItems.slice(0, limit);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">{title}</div>
      <ul className="flex flex-col gap-1.5">
        {visible.map((t) => (
          <li key={t.label} className="min-w-0 text-xs">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 truncate text-ink/80">{t.label}</span>
              <span className="tabular shrink-0 text-ink/45">{t.count}</span>
            </div>
            {t.sampleTitles[0] && (
              <div className="truncate text-[10px] text-ink/40" title={t.sampleTitles.join(" · ")}>
                e.g. &ldquo;{t.sampleTitles[0]}&rdquo;
              </div>
            )}
          </li>
        ))}
      </ul>
      {safeItems.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${safeItems.length}`}
        </button>
      )}
    </div>
  );
}

export function SkillList({ title, items, limit = 8 }: { title: string; items: KeywordResearchSkill[] | undefined | null; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const safeItems = items ?? [];
  if (safeItems.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? safeItems : safeItems.slice(0, limit);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">{title}</div>
      <ul className="flex flex-col gap-1.5">
        {visible.map((s) => (
          <li key={s.label} className="flex min-w-0 items-start justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-ink/80">{s.prettyLabel}</span>
                <TrendBadge trend={s.trend} />
              </div>
              {(s.avgFixedBudget != null || s.avgHourlyRate != null) && (
                <div className="mt-0.5 truncate text-[10px] text-ink/40">
                  {s.avgFixedBudget != null && `~$${s.avgFixedBudget} avg fixed`}
                  {s.avgFixedBudget != null && s.avgHourlyRate != null && " · "}
                  {s.avgHourlyRate != null && `~$${s.avgHourlyRate}/hr avg`}
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <div className="tabular text-ink/70">{s.count}</div>
              {s.avgApplicants != null && <div className="text-[10px] text-ink/40">{s.avgApplicants} avg. proposals</div>}
            </div>
          </li>
        ))}
      </ul>
      {safeItems.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${safeItems.length}`}
        </button>
      )}
    </div>
  );
}

/** Description keywords/phrases get the plain, lighter-weight treatment
 *  (no trend/sample-title enrichment) since they're a supplementary
 *  signal on top of the title-based lists above. */
export function PlainCountList({ title, items, limit = 8 }: { title: string; items: { label: string; count: number }[] | undefined | null; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const safeItems = items ?? [];
  if (safeItems.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? safeItems : safeItems.slice(0, limit);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">{title}</div>
      <ul className="flex flex-col gap-1">
        {visible.map((item) => (
          <li key={item.label} className="flex min-w-0 items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate text-ink/80">{item.label}</span>
            <span className="tabular shrink-0 text-ink/45">{item.count}</span>
          </li>
        ))}
      </ul>
      {safeItems.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${safeItems.length}`}
        </button>
      )}
    </div>
  );
}

/** "What boosting keywords are working properly" -- the headline answer
 *  for each category/subcategory, shown even when the card itself is
 *  collapsed, since this is the one thing meant to drive "which category
 *  and subcategory should I select." `items` is deliberately typed to
 *  also accept undefined/null (Part: explicit crash report, 2026-12-08)
 *  -- a cached/historical snapshot generated by an earlier version of
 *  this code (before this field existed) won't have it at all, and the
 *  whole point of the History module is that OLD snapshots stick around
 *  forever, so this can't assume every snapshot matches today's shape. */
export function BoostingKeywordList({ items }: { items: BoostingKeyword[] | undefined | null }) {
  const safeItems = items ?? [];
  if (safeItems.length === 0) return <p className="text-xs text-ink/40">Not enough data yet to call out specific keywords.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {safeItems.map((k, i) => (
        <span
          key={i}
          title={k.reason}
          className={`max-w-full truncate rounded-full px-2.5 py-1 text-xs ${
            k.type === "skill" ? "bg-accent/12 text-accent" : "bg-good/12 text-good"
          }`}
        >
          {k.label} <span className="text-ink/40">· {k.reason}</span>
        </span>
      ))}
    </div>
  );
}

/** Cross-category/subcategory "where to point your profile" shortlist.
 *  Each entry shows its own boosting keywords directly (Part: explicit
 *  user report, 2026-12-08 -- "when i try to boost my profile, i couldn't
 *  see anything that helps me in checking the sub category") -- knowing
 *  WHICH subcategory to pick is only half the answer; without the actual
 *  keywords right here, picking it on Upwork's own Boost feature still
 *  meant digging into that subcategory's own collapsed card below to find
 *  what to type. Never silently renders nothing -- an empty list shows a
 *  real reason instead of this whole section just vanishing. */
export function OpportunityList({ title, items }: { title: string; items: KeywordResearchOpportunity[] | undefined | null }) {
  const safeItems = items ?? [];
  return (
    <SectionCard
      title={title}
      subtitle="Market-wide picks: busy right now AND at-or-below the market's median competition. Structurally competitive fields (e.g. web/software dev, which averages far more bids per job than the market) won't appear here by design — for those, use each category card's own “Best sub-categories to boost” below."
    >
      {safeItems.length === 0 ? (
        <p className="text-xs text-ink/45">
          Not enough data yet to rank this — needs at least a handful of categories/sub-categories with both real posting
          volume and known competition (avg bids/job) in the selected window. Try a wider range (e.g. All Time) or check
          back after the next daily refresh.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {safeItems.map((o, i) => (
            <div key={i} className="min-w-0 rounded-md border border-[var(--line)] px-3 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink">
                  {o.categoryLabel}
                  {o.subcategoryLabel && <span className="text-ink/50"> → {o.subcategoryLabel}</span>}
                </span>
                <span className="shrink-0 text-xs text-ink/55">{o.reason}</span>
              </div>
              <div className="mt-2">
                <BoostingKeywordList items={o.boostingKeywords} />
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

export function BucketStatsStrip({ bucket }: { bucket: KeywordResearchBucket }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink/55">
      <span>
        <span className="font-medium text-ink">{formatCompact(bucket.jobCount)}</span> jobs
      </span>
      {bucket.jobCountChangePct != null && (
        <span className={bucket.jobCountChangePct > 0 ? "text-good" : bucket.jobCountChangePct < 0 ? "text-bad" : "text-ink/40"}>
          {bucket.jobCountChangePct > 0 ? "▲" : bucket.jobCountChangePct < 0 ? "▼" : "–"} {Math.abs(bucket.jobCountChangePct)}% vs prior
        </span>
      )}
      {bucket.avgJobsPostedPerDay != null && <span>~{bucket.avgJobsPostedPerDay}/day posted</span>}
      {bucket.avgApplicants != null && <span>~{bucket.avgApplicants} avg bids/job</span>}
      {bucket.avgFixedBudget != null && <span>~${bucket.avgFixedBudget} avg fixed</span>}
      {bucket.avgHourlyRate != null && <span>~${bucket.avgHourlyRate}/hr avg</span>}
    </div>
  );
}

export function BucketDetail({ bucket }: { bucket: KeywordResearchBucket }) {
  return (
    <>
      {bucket.suggestedTitle && (
        <div className="mb-4 rounded-md border border-[rgb(var(--accent-rgb)/0.25)] bg-[rgb(var(--accent-rgb)/0.06)] px-3 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-ink/50">Suggested profile title</div>
          <div className="mt-0.5 text-sm font-medium text-accent">{bucket.suggestedTitle}</div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <TermList title="Title keywords (single word)" items={bucket.titleKeywords} />
        <TermList title="Title phrases (2-word)" items={bucket.titlePhrases} />
        <TrigramList title="Exact 3-word phrases" items={bucket.titleTrigrams} />
        <SkillList title="Skills in demand" items={bucket.skills} />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <PlainCountList title="What clients ask for (description keywords)" items={bucket.descriptionKeywords} />
        <PlainCountList title="Description phrases (2-word)" items={bucket.descriptionPhrases} />
        <div className="min-w-0">
          <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">Skills often requested together</div>
          {(bucket.skillPairs ?? []).length === 0 ? (
            <p className="text-xs text-ink/40">Not enough data yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(bucket.skillPairs ?? []).slice(0, 12).map((p, i) => (
                <span key={i} className="max-w-full truncate rounded-full bg-ink/8 px-2 py-0.5 text-[10px] text-ink/60">
                  {p.a} + {p.b} <span className="text-ink/40">({p.count})</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {bucket.oldestPostingCovered && (
        <p className="mt-4 text-[10px] text-ink/40">Based on postings back to {new Date(bucket.oldestPostingCovered).toLocaleDateString()}.</p>
      )}
    </>
  );
}

/** This category's own subcategories, ranked against each other (Part:
 *  explicit user report, 2026-12-08 -- "i couldn't see any sub category to
 *  boost for web development, ecommerce or ai automation"). Shown WITHOUT
 *  needing to expand the card, because this is the primary thing someone
 *  opens this page to decide. Deliberately separate from the market-wide
 *  "Best sub-categories to target" lists, which exclude structurally
 *  competitive categories wholesale -- see
 *  rankSubcategoriesWithinCategory's docblock on the backend. */
export function SubcategoryPickList({ picks }: { picks: KeywordResearchSubcategoryPick[] | undefined | null }) {
  const safePicks = picks ?? [];
  if (safePicks.length === 0) {
    return (
      <p className="text-xs text-ink/40">
        No sub-category has enough synced postings to rank yet in this window.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {safePicks.map((p, i) => (
        <div key={p.subcategorySlug} className="min-w-0 rounded-md border border-[var(--line)] px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[10px] font-medium text-ink/35">#{i + 1}</span>
              <span className="min-w-0 truncate text-sm font-medium text-ink">{p.subcategoryLabel}</span>
              {p.isLowestCompetition && (
                <span
                  className="shrink-0 rounded-full bg-good/12 px-2 py-0.5 text-[10px] font-medium text-good"
                  title="Fewest average bids per job of any sub-category in this category"
                >
                  least competition
                </span>
              )}
            </span>
            <span className="shrink-0 text-xs text-ink/55">{p.reason}</span>
          </div>
          {p.boostingKeywords.length > 0 && (
            <div className="mt-1.5">
              <BoostingKeywordList items={p.boostingKeywords} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** One subcategory, nested inside its parent category card -- same
 *  summary-always-visible / detail-on-expand shape as the category card
 *  one level up, just smaller. */
export function SubcategoryCard({ bucket }: { bucket: KeywordResearchBucket }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="min-w-0 rounded-lg border border-[var(--line)] p-4">
      <div className="mb-1.5 flex flex-wrap items-start justify-between gap-2">
        <h4 className="text-sm font-medium tracking-tight">{bucket.subcategoryLabel}</h4>
        <button type="button" onClick={() => setExpanded((v) => !v)} className="shrink-0 text-[11px] text-accent hover:underline">
          {expanded ? "Hide details" : "Show full breakdown"}
        </button>
      </div>
      <BucketStatsStrip bucket={bucket} />
      <div className="mt-3">
        <BoostingKeywordList items={bucket.boostingKeywords} />
      </div>
      {expanded && (
        <div className="mt-4">
          <BucketDetail bucket={bucket} />
        </div>
      )}
    </div>
  );
}

/** Top-level category card -- covers EVERY real category/subcategory
 *  (Part: all-categories keyword research rebuild, 2026-12-08), not a
 *  curated 7-niche list. Collapsed by default past the summary + boosting
 *  keywords, since there can now be dozens of these. */
export function CategoryCard({ category }: { category: KeywordResearchCategory }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="card p-5">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight">{category.categoryLabel}</h3>
        <button type="button" onClick={() => setExpanded((v) => !v)} className="shrink-0 text-xs text-accent hover:underline">
          {expanded ? "Hide details" : "Show full keyword breakdown"}
        </button>
      </div>
      <BucketStatsStrip bucket={category} />

      {category.jobCount === 0 ? (
        <p className="mt-3 text-xs text-ink/45">No postings synced yet for this category in the selected window.</p>
      ) : (
        <>
          <div className="mt-3">
            <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">Boosting keywords</div>
            <BoostingKeywordList items={category.boostingKeywords} />
          </div>

          <div className="mt-4">
            <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">
              Best sub-categories to boost in this category
            </div>
            <SubcategoryPickList picks={category.subcategoryPicks} />
          </div>

          {expanded && (
            <div className="mt-5 border-t border-[var(--line)] pt-5">
              <BucketDetail bucket={category} />

              {(category.subcategories ?? []).length > 0 && (
                <div className="mt-5">
                  <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-ink/55">
                    Sub-categories ({(category.subcategories ?? []).length})
                  </h4>
                  <div className="flex flex-col gap-3">
                    {(category.subcategories ?? []).map((sub) => (
                      <SubcategoryCard key={sub.key} bucket={sub} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
