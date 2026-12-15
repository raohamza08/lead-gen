# Dashboard Center & Analytics

A separate top-level BI nav group (`apps/api/src/dashboard-center/`,
`apps/web/app/(dashboard)/dashboards/`) — not a replacement for any existing
per-module page (`/leads`, `/analytics`, `/upwork/*`, etc.). It reuses real
endpoints/services wherever they exist rather than duplicating them; e.g.
the Meta Ads nav entry links straight at the existing `/meta-ads` page.

**Pages:** Overview (composes every other domain's own KPI method — can
never disagree with that module's own dashboard for the same range), Leads,
Email, Inbox, Social, Upwork (incl. the connect-purchase ledger), Pipeline,
Team, Activity, and an admin Benchmarks page.

**Design rule carried throughout:** an honestly-unavailable metric (e.g. the
Social→Lead funnel, or Upwork $ figures before a connect purchase is
entered) renders as "—"/"unavailable" with the reason inline — never a
fabricated number. `format.ts`'s shared formatters enforce this everywhere.

**Access control:** originally flat ADMIN/MANAGER-only; superseded
2026-10-21 by per-user, per-tab visibility flags (12 flags) — role is now
just the creation-time seed for those flags, not a hard gate. Check the
live per-user flags before assuming a page is admin-only.

**Known incomplete pieces:** the audit-log coverage sweep behind the
Activity dashboard is partial (several creation endpoints are still
silent, so don't present it as a comprehensive activity record); Benchmarks
CRUD exists but nothing calls `BenchmarkService.compare()` on any dashboard
yet; no alerting/data-quality scoring UI; no CSV/PDF export or saved views.

**Reusable building blocks, extend rather than duplicate:**
`apps/api/src/analytics/date-range.ts` (`resolveDateRange`),
`apps/api/src/analytics/analytics.math.ts` (`rate()`, `buildPerformance()`,
safe zero-division), `apps/web/components/chart-kit.tsx` (shared chart
chrome — SERIES colors, ChartWithTable, DataTable, StatTile).
