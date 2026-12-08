"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, KeywordResearchRangeKey, KeywordHistoryStat, KeywordResearchHistoryInsights } from "../../../../lib/api-client";
import { JobMarketPasswordGate } from "../../../../components/job-market-password-gate";
import { SectionCard, KpiStrip, StatTile, DataTable, formatCompact } from "../../../../components/chart-kit";
import { UpworkAgencyConnectionGate, UpworkConnectionStatus } from "../../../../components/upwork-agency-connection-gate";
import { KEYWORD_RANGE_OPTIONS, OpportunityList, CategoryCard } from "../../../../components/keyword-research-blocks";

/**
 * Keyword Research History (Part: keyword research history, 2026-12-08,
 * explicit user request — "create a module in which i can see the history
 * as well," asked right after learning Job Market Analytics' main
 * snapshot overwrites in place and keeps no past versions). Every
 * generation (the daily 12pm-PKT cron, a manual "Refresh now", or a lazy
 * first-generate) gets its own permanent row server-side
 * (MarketJobsKeywordSnapshotHistory, kept up to 90 per range) — this page
 * lists them and opens one at a time using the exact same rendering as
 * the live page (CategoryCard/OpportunityList, shared via
 * components/keyword-research-blocks.tsx).
 *
 * Separate page/module from Job Market Analytics on purpose, same
 * "current vs. history" split other parts of this app already use (e.g.
 * a live dashboard vs. its own audit log) — browsing past snapshots is a
 * distinct task from looking at the current one.
 */
export default function JobMarketHistoryPage() {
  return (
    <JobMarketPasswordGate>
      <JobMarketHistoryContent />
    </JobMarketPasswordGate>
  );
}

/** One keyword-staying-power list (persistent / emerging / fading).
 *  Each chip carries its own `note` from the backend explaining WHY it
 *  landed in this bucket (how many days present, when it first/last
 *  appeared) — the point of the conclusion is explaining itself, not
 *  just asserting. */
function KeywordStatList({
  title,
  subtitle,
  items,
  tone,
  emptyText,
}: {
  title: string;
  subtitle: string;
  items: KeywordHistoryStat[];
  tone: "good" | "accent" | "bad";
  emptyText: string;
}) {
  const chipClass =
    tone === "good" ? "bg-good/12 text-good" : tone === "accent" ? "bg-accent/12 text-accent" : "bg-bad/12 text-bad";
  return (
    <div className="min-w-0">
      <div className="text-xs font-semibold tracking-tight">{title}</div>
      <p className="mb-2 mt-0.5 text-[11px] text-ink/45">{subtitle}</p>
      {items.length === 0 ? (
        <p className="text-xs text-ink/40">{emptyText}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((k, i) => (
            <span key={i} title={k.note} className={`max-w-full truncate rounded-full px-2.5 py-1 text-xs ${chipClass}`}>
              {k.label}
              <span className="text-ink/40">
                {" "}
                · {k.daysPresent}/{k.totalDays}d
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The actual conclusion panel (Part: history conclusion, 2026-12-08,
 *  explicit user request — "the history panel has only the data not any
 *  conclusion, there should be a proper conclusion of the history").
 *  Renders `sufficient: false` honestly instead of showing empty
 *  sections that look broken. */
function HistoryConclusion({ insights, loading }: { insights: KeywordResearchHistoryInsights | undefined; loading: boolean }) {
  if (loading) {
    return (
      <SectionCard title="Conclusion" subtitle="What the stored history actually tells you.">
        <p className="py-4 text-center text-xs text-ink/45">Analysing history…</p>
      </SectionCard>
    );
  }
  if (!insights) return null;

  if (!insights.sufficient) {
    return (
      <SectionCard title="Conclusion" subtitle="What the stored history actually tells you.">
        <p className="text-xs text-ink/55">{insights.reason}</p>
        {insights.totalRecordedCount > 0 && (
          <p className="mt-1.5 text-[11px] text-ink/40">
            {insights.totalRecordedCount} snapshot{insights.totalRecordedCount === 1 ? "" : "s"} recorded so far
            {insights.snapshotCount === 1 ? ", all from the same day" : ""}.
          </p>
        )}
      </SectionCard>
    );
  }

  const trend = insights.marketTrend;

  return (
    <div className="flex flex-col gap-6">
      <SectionCard
        title="Conclusion"
        subtitle="Drawn across every stored snapshot — one per day (the latest that day), so repeated manual refreshes don't fake a trend."
      >
        <KpiStrip>
          <StatTile label="Days compared" value={insights.snapshotCount} />
          <StatTile
            label="Postings (first → latest)"
            value={trend ? `${formatCompact(trend.firstJobCount)} → ${formatCompact(trend.lastJobCount)}` : "—"}
          />
          <StatTile label="Change" value={trend?.changePct != null ? `${trend.changePct > 0 ? "+" : ""}${trend.changePct}%` : "—"} />
          <StatTile label="Keywords holding up" value={insights.persistentKeywords.length} />
          <StatTile label="Newly emerging" value={insights.emergingKeywords.length} />
          <StatTile label="Dropped off" value={insights.fadingKeywords.length} />
        </KpiStrip>

        <ul className="mt-5 flex flex-col gap-2">
          {insights.takeaways.map((t, i) => (
            <li key={i} className="flex min-w-0 gap-2 text-sm text-ink/80">
              <span className="shrink-0 text-accent">•</span>
              <span className="min-w-0">{t}</span>
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard
        title="Keyword staying power"
        subtitle="The whole reason to keep history: telling a keyword that genuinely holds from one that spiked for a day."
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <KeywordStatList
            title="Holding up — safest to commit to"
            subtitle="Recommended on most days AND still recommended now."
            items={insights.persistentKeywords}
            tone="good"
            emptyText="Nothing has held consistently yet — treat current picks as provisional."
          />
          <KeywordStatList
            title="Newly emerging — worth testing"
            subtitle="Absent from the earlier half of history, present now."
            items={insights.emergingKeywords}
            tone="accent"
            emptyText="Nothing new yet (needs 4+ days of history to report)."
          />
          <KeywordStatList
            title="Dropped off — consider retiring"
            subtitle="Was recommended earlier, no longer is."
            items={insights.fadingKeywords}
            tone="bad"
            emptyText="Nothing has dropped off yet (needs 4+ days of history to report)."
          />
        </div>
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Most consistently recommended targets"
          subtitle="How often each category/sub-category made the recommended list — consistency beats a single good day."
        >
          {insights.mostRecommended.length === 0 ? (
            <p className="text-xs text-ink/40">Nothing recommended often enough to rank yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {insights.mostRecommended.map((m) => (
                <div key={m.key} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] px-3 py-2">
                  <span className="min-w-0 truncate text-sm font-medium text-ink">{m.label}</span>
                  <span className="shrink-0 text-xs text-ink/55">
                    {m.daysRecommended}/{m.totalDays} days · {m.consistencyPct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Category trajectory"
          subtitle="First vs. latest snapshot — where volume, competition and pay actually moved."
        >
          <DataTable
            columns={[
              { key: "label", header: "Category", render: (r) => r.categoryLabel },
              {
                key: "volume",
                header: "Postings",
                render: (r) => (
                  <span>
                    {formatCompact(r.firstJobCount)} → {formatCompact(r.lastJobCount)}
                    {r.jobCountChangePct != null && (
                      <span className={r.jobCountChangePct > 0 ? " text-good" : r.jobCountChangePct < 0 ? " text-bad" : " text-ink/40"}>
                        {" "}
                        ({r.jobCountChangePct > 0 ? "+" : ""}
                        {r.jobCountChangePct}%)
                      </span>
                    )}
                  </span>
                ),
                sortValue: (r) => r.jobCountChangePct ?? 0,
              },
              {
                key: "competition",
                header: "Avg bids/job",
                render: (r) =>
                  r.competitionChangePct != null ? (
                    <span className={r.competitionChangePct > 0 ? "text-bad" : "text-good"}>
                      {r.firstAvgApplicants} → {r.lastAvgApplicants} ({r.competitionChangePct > 0 ? "+" : ""}
                      {r.competitionChangePct}%)
                    </span>
                  ) : (
                    "—"
                  ),
                sortValue: (r) => r.competitionChangePct ?? 0,
              },
              {
                key: "pay",
                header: "Avg $/hr",
                render: (r) =>
                  r.hourlyRateChangePct != null ? (
                    <span className={r.hourlyRateChangePct > 0 ? "text-good" : r.hourlyRateChangePct < 0 ? "text-bad" : ""}>
                      ${r.firstAvgHourlyRate} → ${r.lastAvgHourlyRate} ({r.hourlyRateChangePct > 0 ? "+" : ""}
                      {r.hourlyRateChangePct}%)
                    </span>
                  ) : (
                    "—"
                  ),
                sortValue: (r) => r.hourlyRateChangePct ?? 0,
              },
            ]}
            rows={insights.categoryTrends}
            rowKey={(r) => r.categorySlug}
          />
        </SectionCard>
      </div>
    </div>
  );
}

function JobMarketHistoryContent() {
  const [range, setRange] = useState<KeywordResearchRangeKey>("LAST_MONTH");
  const [openId, setOpenId] = useState<string | null>(null);

  const statusQuery = useQuery({ queryKey: ["upwork-api-status"], queryFn: () => api.getUpworkApiStatus() as Promise<UpworkConnectionStatus> });
  const connected = Boolean(statusQuery.data?.connected);

  const historyQuery = useQuery({
    queryKey: ["market-jobs-keyword-research-history", range],
    queryFn: () => api.getMarketJobsKeywordResearchHistory(range),
    enabled: connected,
  });

  const entryQuery = useQuery({
    queryKey: ["market-jobs-keyword-research-history-entry", openId],
    queryFn: () => api.getMarketJobsKeywordResearchHistoryEntry(openId!),
    enabled: connected && Boolean(openId),
  });

  // Only fetched for the list view -- the per-snapshot detail view below
  // is about ONE point in time, where a cross-snapshot conclusion would
  // be out of place.
  const insightsQuery = useQuery({
    queryKey: ["market-jobs-keyword-research-history-insights", range],
    queryFn: () => api.getMarketJobsKeywordResearchHistoryInsights(range),
    enabled: connected && !openId,
  });

  if (statusQuery.isLoading) return null;
  if (!connected) return <UpworkAgencyConnectionGate title="Keyword Research History" />;

  if (openId) {
    const entry = entryQuery.data;
    return (
      <div className="flex flex-col gap-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Keyword Research History</h1>
            <p className="mt-1 text-xs text-ink/55">
              {entry ? `Snapshot generated ${new Date(entry.generatedAt).toLocaleString()}` : "Loading snapshot…"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpenId(null)}
            className="h-9 shrink-0 rounded-md border border-[var(--line)] px-3.5 text-xs text-ink/70 transition-colors hover:bg-ink/5"
          >
            ← Back to history
          </button>
        </div>

        {entryQuery.isLoading ? (
          <p className="py-6 text-center text-xs text-ink/45">Loading…</p>
        ) : !entry ? (
          <p className="text-sm text-bad">Couldn&apos;t load this snapshot — it may have been pruned (only the most recent 90 per range are kept).</p>
        ) : (
          <>
            <p className="text-[11px] text-ink/40">
              {entry.categoryCount} categories · {entry.subcategoryCount} sub-categories · {formatCompact(entry.totalJobCount)} jobs ·
              window {new Date(entry.rangeFrom).toLocaleDateString()} – {new Date(entry.rangeTo).toLocaleDateString()}.
            </p>
            <div className="grid gap-6 lg:grid-cols-2">
              <OpportunityList title="Best categories to target" items={entry.topCategoryOpportunities} />
              <OpportunityList title="Best sub-categories to target" items={entry.topSubcategoryOpportunities} />
            </div>
            <div className="flex flex-col gap-5">
              {(entry.categories ?? []).map((category) => (
                <CategoryCard key={category.key} category={category} />
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Keyword Research History</h1>
          <p className="mt-1 max-w-2xl text-xs text-ink/55">
            Every time the Keyword & Skill Research report was generated — the daily 12:00 PM PKT refresh, a manual
            &ldquo;Refresh now&rdquo;, or the first-ever load for a window — a permanent copy was kept here (up to the most
            recent 90 per range). The conclusion below compares them to show what genuinely held up over time versus what
            was a one-day blip.
          </p>
        </div>
        <select
          value={range}
          onChange={(e) => setRange(e.target.value as KeywordResearchRangeKey)}
          className="h-8 shrink-0 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
        >
          {KEYWORD_RANGE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <HistoryConclusion insights={insightsQuery.data} loading={insightsQuery.isLoading} />

      <SectionCard
        title={`${KEYWORD_RANGE_OPTIONS.find((o) => o.value === range)?.label ?? range} snapshots`}
        subtitle="Newest first. The conclusion above is drawn from these — open any one to see exactly what it showed that day."
      >
        {historyQuery.isLoading ? (
          <p className="py-6 text-center text-xs text-ink/45">Loading…</p>
        ) : !historyQuery.data || historyQuery.data.length === 0 ? (
          <p className="text-xs text-ink/45">
            No snapshots recorded yet for this range — one gets created the next time the report is generated (daily at
            12:00 PM PKT, or via &ldquo;Refresh now&rdquo; on the main Job Market Analytics page).
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {historyQuery.data.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setOpenId(entry.id)}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] px-3.5 py-2.5 text-left transition-colors hover:bg-ink/5"
              >
                <span className="text-sm font-medium text-ink">{new Date(entry.generatedAt).toLocaleString()}</span>
                <span className="shrink-0 text-xs text-ink/55">
                  {entry.categoryCount} categories · {entry.subcategoryCount} sub-categories · {formatCompact(entry.totalJobCount)} jobs
                </span>
              </button>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
