"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, KeywordResearchRangeKey } from "../../../../lib/api-client";
import { JobMarketPasswordGate } from "../../../../components/job-market-password-gate";
import { SectionCard, formatCompact } from "../../../../components/chart-kit";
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
            recent 90 per range). Open any one to see exactly what it showed at that time.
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

      <SectionCard
        title={`${KEYWORD_RANGE_OPTIONS.find((o) => o.value === range)?.label ?? range} snapshots`}
        subtitle="Newest first."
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
