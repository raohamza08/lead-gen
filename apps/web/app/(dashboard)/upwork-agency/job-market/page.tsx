"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  getCurrentUser,
  MarketJobsRangeFilter,
  MarketJobsRangeName,
  KeywordResearchRangeKey,
} from "../../../../lib/api-client";
import { JobMarketPasswordGate } from "../../../../components/job-market-password-gate";
import { KEYWORD_RANGE_OPTIONS, OpportunityList, CategoryCard } from "../../../../components/keyword-research-blocks";
import {
  SectionCard,
  KpiStrip,
  StatTile,
  ChartWithTable,
  DonutBreakdown,
  DataTable,
  AXIS_PROPS,
  GRID_PROPS,
  TOOLTIP_STYLE,
  SERIES,
  formatCompact,
} from "../../../../components/chart-kit";
import { UpworkAgencyConnectionGate, UpworkConnectionStatus } from "../../../../components/upwork-agency-connection-gate";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Every preset the user explicitly asked for (Part: Job Market Analytics
 *  filters, 2026-12-02 — "hour to day to week to month to quarter to bi
 *  annual to yearly to custom dates... each and every filter should be
 *  needed") plus All Time and Custom. Labels match the backend's own
 *  trailing-window semantics (resolveMarketJobsRange) — "Last Month" means
 *  exactly now-minus-1-calendar-month, not "this month so far". */
const RANGE_OPTIONS: { value: MarketJobsRangeName; label: string }[] = [
  { value: "LAST_HOUR", label: "Last Hour" },
  { value: "LAST_DAY", label: "Last Day" },
  { value: "LAST_WEEK", label: "Last Week" },
  { value: "LAST_MONTH", label: "Last Month" },
  { value: "LAST_QUARTER", label: "Last Quarter (3mo)" },
  { value: "LAST_6_MONTHS", label: "Bi-Annual (6mo)" },
  { value: "LAST_YEAR", label: "Last Year" },
  { value: "ALL_TIME", label: "All Time" },
  { value: "CUSTOM", label: "Custom Dates" },
];

/**
 * Job Market Analytics (Part: Job Market Analytics, 2026-12-01, explicit
 * user request — a dashboard to evaluate, for every new Upwork marketplace
 * job posting captured by MarketJobsSyncWorker: which week/month saw the
 * most postings, which niche/category has the most demand, which skills
 * come up most, and what time of day jobs get posted. Every chart's values
 * are UTC-based (Upwork's own timestamps have no other timezone) — labeled
 * as such rather than implying a local-time reading the underlying data
 * doesn't support.
 *
 * Wrapped in JobMarketPasswordGate (Part: access lockdown, 2026-12-02) --
 * the gate decides whether to render this at all; every query below only
 * ever mounts once unlocked (or immediately for an ADMIN, who bypasses).
 */
export default function JobMarketAnalyticsPage() {
  return (
    <JobMarketPasswordGate>
      <JobMarketAnalyticsContent />
    </JobMarketPasswordGate>
  );
}


function AdminPasswordSettings() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const statusQuery = useQuery({ queryKey: ["job-market-password-status"], queryFn: () => api.getJobMarketPasswordStatus() });

  async function savePassword() {
    if (!password.trim()) return;
    setSaving(true);
    setMessage(null);
    try {
      await api.setJobMarketPassword(password.trim());
      setPassword("");
      setMessage("Password saved.");
      queryClient.invalidateQueries({ queryKey: ["job-market-password-status"] });
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removePassword() {
    setSaving(true);
    setMessage(null);
    try {
      await api.clearJobMarketPassword();
      setMessage("Password removed — anyone granted this tab can now open it without one.");
      queryClient.invalidateQueries({ queryKey: ["job-market-password-status"] });
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard
      title="Module password (admin only)"
      subtitle="Shared by everyone granted this tab in Settings > Team — they must enter it (once per browser session) before seeing any data here. You never need it yourself."
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-ink/55">
          {statusQuery.isLoading ? "Checking…" : statusQuery.data?.isSet ? "A password is currently set." : "No password set yet."}
        </span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="New password"
          className="h-9 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-sm"
        />
        <button
          type="button"
          onClick={savePassword}
          disabled={saving || !password.trim()}
          className="h-9 rounded-md bg-accent px-3.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {statusQuery.data?.isSet ? "Change password" : "Set password"}
        </button>
        {statusQuery.data?.isSet && (
          <button
            type="button"
            onClick={removePassword}
            disabled={saving}
            className="h-9 rounded-md border border-[var(--line)] px-3.5 text-xs text-ink/70 transition-colors hover:bg-ink/5 disabled:opacity-50"
          >
            Remove password
          </button>
        )}
        {message && <span className="text-xs text-ink/55">{message}</span>}
      </div>
    </SectionCard>
  );
}

function JobMarketAnalyticsContent() {
  const [range, setRange] = useState<MarketJobsRangeName>("LAST_QUARTER");
  // Custom dates are plain <input type="date"> values (YYYY-MM-DD) --
  // start empty rather than pre-filled, same reasoning
  // apps/api/.../date-range.ts's own CUSTOM case documents: an unset bound
  // falls back to "all time" on that side rather than guessing a default
  // the user never asked for.
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  // One filter object, passed identically to every query below -- the
  // whole point of "each and every filter should be needed in the
  // module": a single change here moves the overview charts, the keyword
  // research cards, AND the recent-postings table together, never just
  // one of them.
  const filter: MarketJobsRangeFilter = useMemo(
    () => (range === "CUSTOM" ? { range, from: customFrom || undefined, to: customTo || undefined } : { range }),
    [range, customFrom, customTo],
  );

  const statusQuery = useQuery({ queryKey: ["upwork-api-status"], queryFn: () => api.getUpworkApiStatus() as Promise<UpworkConnectionStatus> });
  const connected = Boolean(statusQuery.data?.connected);

  const overviewQuery = useQuery({
    queryKey: ["market-jobs-overview", filter],
    queryFn: () => api.getMarketJobsOverview(filter),
    enabled: connected,
  });
  const recentQuery = useQuery({
    queryKey: ["market-jobs-recent", filter],
    queryFn: () => api.getMarketJobsRecent(filter, 200),
    enabled: connected,
  });
  // Keyword research has its OWN range control, deliberately decoupled
  // from the `filter` driving Overview/Recent above (Part: all-categories
  // keyword research rebuild, 2026-12-08, explicit user request to make
  // this a once-a-day precomputed snapshot) -- only 4 windows are ever
  // cached, so letting this section inherit the page's full hour/day/
  // custom range selector would just mean most choices fall through to a
  // live recompute anyway, defeating the point of caching it.
  const [keywordRange, setKeywordRange] = useState<KeywordResearchRangeKey>("LAST_MONTH");
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const keywordResearchQuery = useQuery({
    queryKey: ["market-jobs-keyword-research", keywordRange],
    queryFn: () => api.getMarketJobsKeywordResearch(keywordRange),
    enabled: connected,
  });
  async function refreshKeywordResearch() {
    setRefreshing(true);
    try {
      await api.refreshMarketJobsKeywordResearch(keywordRange);
      await queryClient.invalidateQueries({ queryKey: ["market-jobs-keyword-research", keywordRange] });
    } finally {
      setRefreshing(false);
    }
  }

  const overview = overviewQuery.data;

  const weekdayData = useMemo(() => overview?.byWeekday.map((w) => ({ name: w.weekday.slice(0, 3), count: w.count })) ?? [], [overview]);
  const hourData = useMemo(() => overview?.byHourUtc.map((h) => ({ hour: `${h.hour}:00`, count: h.count })) ?? [], [overview]);
  const monthData = useMemo(() => overview?.byMonth.map((m) => ({ month: m.month, count: m.count })) ?? [], [overview]);
  const weekData = useMemo(() => overview?.byWeek.map((w) => ({ week: w.week, count: w.count })) ?? [], [overview]);

  if (statusQuery.isLoading) return null;
  if (!connected) return <UpworkAgencyConnectionGate title="Job Market Analytics" />;

  const isAdmin = getCurrentUser()?.role === "ADMIN";

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && <AdminPasswordSettings />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Job Market Analytics</h1>
          <p className="mt-1 text-xs text-ink/55">
            Every new job posted on Upwork, across every category, captured automatically each hour. All times below are
            UTC — Upwork&apos;s own timestamps carry no other timezone.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={range}
            onChange={(e) => setRange(e.target.value as MarketJobsRangeName)}
            className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
          >
            {RANGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {range === "CUSTOM" && (
            <>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
                aria-label="Custom range start date"
              />
              <span className="text-xs text-ink/40">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
                aria-label="Custom range end date"
              />
            </>
          )}
        </div>
      </div>

      <SectionCard
        title="Overview"
        subtitle={
          overview
            ? `Postings from ${new Date(overview.rangeFrom).toLocaleString()} to ${new Date(overview.rangeTo).toLocaleString()} (UTC-based data)`
            : "Loading…"
        }
      >
        <KpiStrip>
          <StatTile label="Postings (window)" value={formatCompact(overview?.totalPostingsInWindow ?? 0)} />
          <StatTile label="Postings (all time)" value={formatCompact(overview?.totalPostingsAllTime ?? 0)} />
          <StatTile label="Hourly jobs" value={formatCompact(overview?.hourlyCount ?? 0)} />
          <StatTile label="Fixed-price jobs" value={formatCompact(overview?.fixedCount ?? 0)} />
          <StatTile label="Avg. applicants/job" value={overview?.avgApplicants?.toString() ?? "—"} />
          <StatTile label="Enterprise postings" value={formatCompact(overview?.enterpriseCount ?? 0)} />
        </KpiStrip>
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartWithTable
          title="Postings by month"
          subtitle="New jobs published each calendar month"
          expandable
          chart={
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={monthData}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="month" {...AXIS_PROPS} />
                <YAxis {...AXIS_PROPS} allowDecimals={false} />
                <Bar dataKey="count" fill={SERIES[0]} radius={[3, 3, 0, 0]} />
                <Tooltip {...TOOLTIP_STYLE} />
              </BarChart>
            </ResponsiveContainer>
          }
          table={
            <DataTable
              columns={[
                { key: "month", header: "Month", render: (r) => r.month },
                { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
              ]}
              rows={monthData}
              rowKey={(r) => r.month}
            />
          }
        />

        <ChartWithTable
          title="Postings by week"
          subtitle="ISO week number, UTC"
          expandable
          chart={
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={weekData}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="week" {...AXIS_PROPS} />
                <YAxis {...AXIS_PROPS} allowDecimals={false} />
                <Line type="monotone" dataKey="count" stroke={SERIES[0]} strokeWidth={2} dot={false} />
                <Tooltip {...TOOLTIP_STYLE} />
              </LineChart>
            </ResponsiveContainer>
          }
          table={
            <DataTable
              columns={[
                { key: "week", header: "Week", render: (r) => r.week },
                { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
              ]}
              rows={weekData}
              rowKey={(r) => r.week}
            />
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartWithTable
          title="What time of day do jobs get posted?"
          subtitle="Hour of day, UTC"
          expandable
          chart={
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={hourData}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="hour" {...AXIS_PROPS} interval={1} />
                <YAxis {...AXIS_PROPS} allowDecimals={false} />
                <Bar dataKey="count" fill={SERIES[1]} radius={[3, 3, 0, 0]} />
                <Tooltip {...TOOLTIP_STYLE} />
              </BarChart>
            </ResponsiveContainer>
          }
          table={
            <DataTable
              columns={[
                { key: "hour", header: "Hour (UTC)", render: (r) => r.hour },
                { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
              ]}
              rows={hourData}
              rowKey={(r) => r.hour}
            />
          }
        />

        <ChartWithTable
          title="Which day of the week?"
          subtitle="Day of week, UTC"
          expandable
          chart={
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={weekdayData}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="name" {...AXIS_PROPS} />
                <YAxis {...AXIS_PROPS} allowDecimals={false} />
                <Bar dataKey="count" fill={SERIES[2]} radius={[3, 3, 0, 0]} />
                <Tooltip {...TOOLTIP_STYLE} />
              </BarChart>
            </ResponsiveContainer>
          }
          table={
            <DataTable
              columns={[
                { key: "name", header: "Day", render: (r) => r.name },
                { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
              ]}
              rows={weekdayData}
              rowKey={(r) => r.name}
            />
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Top niches (category)" subtitle="Most-posted job categories in this window" expandable>
          <DonutBreakdown data={(overview?.topCategories ?? []).slice(0, 8).map((c) => ({ label: c.label, value: c.count }))} />
        </SectionCard>

        <SectionCard title="Top sub-categories" subtitle="Finer-grained niche breakdown" expandable>
          <DataTable
            columns={[
              { key: "label", header: "Sub-category", render: (r) => r.label },
              { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
            ]}
            rows={overview?.topSubcategories ?? []}
            rowKey={(r) => r.label}
          />
        </SectionCard>
      </div>

      <SectionCard title="Most in-demand skills" subtitle="Skills tagged across every posting in this window" expandable>
        <DataTable
          columns={[
            { key: "label", header: "Skill", render: (r) => r.label },
            { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
          ]}
          rows={overview?.topSkills ?? []}
          rowKey={(r) => r.label}
          showSummary
        />
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title="Experience level" expandable>
          <DonutBreakdown data={(overview?.byExperienceLevel ?? []).map((e) => ({ label: e.label, value: e.count }))} />
        </SectionCard>
        <SectionCard title="Hourly vs. fixed-price" expandable>
          <DonutBreakdown data={(overview?.byPricingType ?? []).map((p) => ({ label: p.label, value: p.count }))} />
        </SectionCard>
        <SectionCard title="Top client countries" expandable>
          <DataTable
            columns={[
              { key: "label", header: "Country", render: (r) => r.label },
              { key: "count", header: "Postings", numeric: true, render: (r) => formatCompact(r.count), sortValue: (r) => r.count },
            ]}
            rows={overview?.topClientCountries ?? []}
            rowKey={(r) => r.label}
          />
        </SectionCard>
      </div>

      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Keyword & skill research — every category</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-ink/55">
              Real phrases from real postings across every category and sub-category Upwork actually has (not a curated
              shortlist), with trend, average bids/job, average pay, and a plain-language &ldquo;boosting keywords&rdquo; shortlist per
              bucket. Precomputed once daily at 12:00 PM PKT — not live on every page load — so this can stay this detailed
              without hammering the database on every visit.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <select
              value={keywordRange}
              onChange={(e) => setKeywordRange(e.target.value as KeywordResearchRangeKey)}
              className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
            >
              {KEYWORD_RANGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={refreshKeywordResearch}
              disabled={refreshing}
              className="h-8 rounded-md border border-[var(--line)] px-3 text-xs text-ink/70 transition-colors hover:bg-ink/5 disabled:opacity-50"
            >
              {refreshing ? "Refreshing…" : "Refresh now"}
            </button>
          </div>
        </div>

        {keywordResearchQuery.data && (
          <p className="text-[11px] text-ink/40">
            Last updated {new Date(keywordResearchQuery.data.generatedAt).toLocaleString()} · {keywordResearchQuery.data.categoryCount}{" "}
            categories · {keywordResearchQuery.data.subcategoryCount} sub-categories · {formatCompact(keywordResearchQuery.data.totalJobCount)}{" "}
            jobs in this window.
          </p>
        )}

        {keywordResearchQuery.isLoading ? (
          <p className="py-6 text-center text-xs text-ink/45">Loading…</p>
        ) : (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <OpportunityList title="Best categories to target" items={keywordResearchQuery.data?.topCategoryOpportunities ?? []} />
              <OpportunityList title="Best sub-categories to target" items={keywordResearchQuery.data?.topSubcategoryOpportunities ?? []} />
            </div>

            <div className="flex flex-col gap-5">
              {(keywordResearchQuery.data?.categories ?? []).map((category) => (
                <CategoryCard key={category.key} category={category} />
              ))}
            </div>
          </>
        )}
      </div>

      <SectionCard title="Recently captured postings" subtitle="Newest first, within the selected date range above (capped at 200 rows)">
        <DataTable
          columns={[
            { key: "title", header: "Title", render: (r) => <span className="font-medium">{r.title}</span> },
            { key: "category", header: "Category", render: (r) => r.category ?? "—" },
            { key: "pricingType", header: "Type", render: (r) => r.pricingType },
            {
              key: "budget",
              header: "Budget",
              render: (r) =>
                r.pricingType === "HOURLY"
                  ? r.hourlyBudgetMinRaw != null
                    ? `$${r.hourlyBudgetMinRaw}-${r.hourlyBudgetMaxRaw ?? "?"}/hr`
                    : "—"
                  : r.fixedAmountRaw != null
                    ? `$${r.fixedAmountRaw}`
                    : "—",
            },
            { key: "applicants", header: "Applicants", numeric: true, render: (r) => r.totalApplicants ?? "—", sortValue: (r) => r.totalApplicants ?? 0 },
            { key: "country", header: "Client country", render: (r) => r.clientCountry ?? "—" },
            {
              key: "published",
              header: "Published",
              render: (r) => new Date(r.publishedDateTime).toLocaleString(),
              sortValue: (r) => new Date(r.publishedDateTime).getTime(),
            },
          ]}
          rows={recentQuery.data ?? []}
          rowKey={(r) => r.id}
        />
      </SectionCard>
    </div>
  );
}
