"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../../lib/api-client";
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

const DAYS_OPTIONS = [
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 180, label: "180 days" },
  { value: 365, label: "365 days" },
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
 */
export default function JobMarketAnalyticsPage() {
  const [days, setDays] = useState(90);

  const statusQuery = useQuery({ queryKey: ["upwork-api-status"], queryFn: () => api.getUpworkApiStatus() as Promise<UpworkConnectionStatus> });
  const connected = Boolean(statusQuery.data?.connected);

  const overviewQuery = useQuery({
    queryKey: ["market-jobs-overview", days],
    queryFn: () => api.getMarketJobsOverview(days),
    enabled: connected,
  });
  const recentQuery = useQuery({
    queryKey: ["market-jobs-recent"],
    queryFn: () => api.getMarketJobsRecent(100),
    enabled: connected,
  });

  const overview = overviewQuery.data;

  const weekdayData = useMemo(() => overview?.byWeekday.map((w) => ({ name: w.weekday.slice(0, 3), count: w.count })) ?? [], [overview]);
  const hourData = useMemo(() => overview?.byHourUtc.map((h) => ({ hour: `${h.hour}:00`, count: h.count })) ?? [], [overview]);
  const monthData = useMemo(() => overview?.byMonth.map((m) => ({ month: m.month, count: m.count })) ?? [], [overview]);
  const weekData = useMemo(() => overview?.byWeek.map((w) => ({ week: w.week, count: w.count })) ?? [], [overview]);

  if (statusQuery.isLoading) return null;
  if (!connected) return <UpworkAgencyConnectionGate title="Job Market Analytics" />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Job Market Analytics</h1>
          <p className="mt-1 text-xs text-ink/55">
            Every new job posted on Upwork, across every category, captured automatically each hour. All times below are
            UTC — Upwork&apos;s own timestamps carry no other timezone.
          </p>
        </div>
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-xs text-ink/70"
        >
          {DAYS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              Last {o.label}
            </option>
          ))}
        </select>
      </div>

      <SectionCard title="Overview" subtitle={`Postings captured in the last ${days} days`}>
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

      <SectionCard title="Recently captured postings" subtitle="Most recent 100 jobs synced, newest first">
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
