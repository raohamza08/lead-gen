"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  getCurrentUser,
  MarketJobsRangeFilter,
  MarketJobsRangeName,
  KeywordResearchTerm,
  KeywordResearchTrigram,
  KeywordResearchSkill,
} from "../../../../lib/api-client";
import { JobMarketPasswordGate } from "../../../../components/job-market-password-gate";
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

/** Trend arrow for a KeywordResearchTerm/Skill (Part: Keyword Research
 *  detail pass, 2026-12-02) -- silent on "flat" so the common case doesn't
 *  clutter every row with a neutral dash. */
function TrendBadge({ trend }: { trend: "new" | "up" | "down" | "flat" }) {
  if (trend === "flat") return null;
  if (trend === "new") return <span className="shrink-0 text-[10px] font-medium text-accent">New</span>;
  return (
    <span className={`shrink-0 text-[10px] font-medium ${trend === "up" ? "text-good" : "text-bad"}`}>
      {trend === "up" ? "↑" : "↓"}
    </span>
  );
}

/** One keyword/phrase row -- the real point of "exact keywords" is seeing a
 *  genuine sample title, not just an extracted fragment (Part: Keyword
 *  Research detail pass, 2026-12-02, explicit user request). */
function TermList({ title, items, limit = 8 }: { title: string; items: KeywordResearchTerm[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? items : items.slice(0, limit);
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
      {items.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

function TrigramList({ title, items, limit = 6 }: { title: string; items: KeywordResearchTrigram[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? items : items.slice(0, limit);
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
      {items.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

function SkillList({ title, items, limit = 8 }: { title: string; items: KeywordResearchSkill[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? items : items.slice(0, limit);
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
      {items.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

/** Description keywords/phrases get the plain, lighter-weight treatment
 *  (no trend/sample-title enrichment -- see MarketJobsAnalyticsService.
 *  getKeywordResearch's own docblock for why) since they're a supplementary
 *  signal on top of the title-based lists above. */
function PlainCountList({ title, items, limit = 8 }: { title: string; items: { label: string; count: number }[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <div className="min-w-0 text-xs text-ink/40">No data yet.</div>;
  const visible = expanded ? items : items.slice(0, limit);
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
      {items.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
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
  const keywordResearchQuery = useQuery({
    queryKey: ["market-jobs-keyword-research", filter],
    queryFn: () => api.getMarketJobsKeywordResearch(filter),
    enabled: connected,
  });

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

      <SectionCard
        title="Keyword & skill research by niche"
        subtitle="What clients actually type in job titles and descriptions, and tag as required skills — real phrases from real postings, with trend vs. the prior period, average proposals, and (for skills) average pay. Updates automatically as new postings sync in."
      >
        {keywordResearchQuery.isLoading ? (
          <p className="py-6 text-center text-xs text-ink/45">Loading…</p>
        ) : (
          <div className="flex flex-col gap-5">
            {(keywordResearchQuery.data?.niches ?? []).map((niche) => (
              <div key={niche.key} className="card p-5">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold tracking-tight">{niche.label}</h3>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-ink/50">{formatCompact(niche.jobCount)} jobs</span>
                    {niche.jobCountChangePct != null && (
                      <span
                        className={`text-[10px] font-medium ${
                          niche.jobCountChangePct > 0 ? "text-good" : niche.jobCountChangePct < 0 ? "text-bad" : "text-ink/40"
                        }`}
                        title="Postings this window vs. the immediately preceding equal-length window"
                      >
                        {niche.jobCountChangePct > 0 ? "▲" : niche.jobCountChangePct < 0 ? "▼" : "–"} {Math.abs(niche.jobCountChangePct)}% vs prior period
                      </span>
                    )}
                  </div>
                </div>

                {niche.jobCount === 0 ? (
                  <p className="text-xs text-ink/45">No postings synced yet for this niche in the selected window.</p>
                ) : (
                  <>
                    {niche.suggestedTitle && (
                      <div className="mb-4 rounded-md border border-[rgb(var(--accent-rgb)/0.25)] bg-[rgb(var(--accent-rgb)/0.06)] px-3 py-2">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-ink/50">Suggested profile title</div>
                        <div className="mt-0.5 text-sm font-medium text-accent">{niche.suggestedTitle}</div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                      <TermList title="Title keywords (single word)" items={niche.titleKeywords} />
                      <TermList title="Title phrases (2-word)" items={niche.titlePhrases} />
                      <TrigramList title="Exact 3-word phrases" items={niche.titleTrigrams} />
                      <SkillList title="Skills in demand" items={niche.skills} />
                    </div>

                    <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                      <PlainCountList title="What clients ask for (description keywords)" items={niche.descriptionKeywords} />
                      <PlainCountList title="Description phrases (2-word)" items={niche.descriptionPhrases} />
                      <div className="min-w-0">
                        <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink/50">
                          Skills often requested together
                        </div>
                        {niche.skillPairs.length === 0 ? (
                          <p className="text-xs text-ink/40">Not enough data yet.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {niche.skillPairs.slice(0, 12).map((p, i) => (
                              <span key={i} className="max-w-full truncate rounded-full bg-ink/8 px-2 py-0.5 text-[10px] text-ink/60">
                                {p.a} + {p.b} <span className="text-ink/40">({p.count})</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {niche.oldestPostingCovered && (
                      <p className="mt-4 text-[10px] text-ink/40">
                        Based on postings back to {new Date(niche.oldestPostingCovered).toLocaleDateString()}.
                      </p>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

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
