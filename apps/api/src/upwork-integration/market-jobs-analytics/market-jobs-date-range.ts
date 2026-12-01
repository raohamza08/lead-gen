/**
 * Date-range resolution for the Job Market Analytics module (Part: Job
 * Market Analytics filters, 2026-12-02, explicit user request — "hour to
 * day to week to month to quarter to bi annual to yearly to custom dates...
 * each and every filter should be needed"). Kept as its own file, pure and
 * dependency-free, same convention as apps/api/src/analytics/date-range.ts
 * -- deliberately NOT reusing that file's DateRangeName: this module's
 * buckets are plain trailing windows ending now (exact `now - N`
 * subtraction, no calendar-boundary semantics like "this month so far"),
 * which is what "exact results as per the filters" calls for -- a
 * predictable, unambiguous window rather than a partial-period one.
 */
export type MarketJobsRangeName =
  | "LAST_HOUR"
  | "LAST_DAY"
  | "LAST_WEEK"
  | "LAST_MONTH"
  | "LAST_QUARTER"
  | "LAST_6_MONTHS"
  | "LAST_YEAR"
  | "ALL_TIME"
  | "CUSTOM";

export interface ResolvedMarketJobsRange {
  from: Date;
  to: Date;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** `now` is a parameter (not `new Date()` internally) purely so this stays
 *  trivially testable -- every real caller passes `new Date()`. Month/
 *  quarter/6-month/year windows use real calendar arithmetic
 *  (`setMonth`/`setFullYear`), not a crude ×30-days multiplication, so
 *  "last month" from March 31st correctly lands on the right day instead
 *  of drifting. */
export function resolveMarketJobsRange(
  range: MarketJobsRangeName | undefined,
  now: Date,
  customFrom?: string,
  customTo?: string,
): ResolvedMarketJobsRange {
  switch (range) {
    case "LAST_HOUR":
      return { from: new Date(now.getTime() - HOUR_MS), to: now };
    case "LAST_DAY":
      return { from: new Date(now.getTime() - DAY_MS), to: now };
    case "LAST_WEEK":
      return { from: new Date(now.getTime() - 7 * DAY_MS), to: now };
    case "LAST_MONTH": {
      const from = new Date(now);
      from.setMonth(from.getMonth() - 1);
      return { from, to: now };
    }
    case "LAST_QUARTER": {
      const from = new Date(now);
      from.setMonth(from.getMonth() - 3);
      return { from, to: now };
    }
    case "LAST_6_MONTHS": {
      const from = new Date(now);
      from.setMonth(from.getMonth() - 6);
      return { from, to: now };
    }
    case "LAST_YEAR": {
      const from = new Date(now);
      from.setFullYear(from.getFullYear() - 1);
      return { from, to: now };
    }
    case "CUSTOM": {
      // An invalid/missing custom bound falls back to "all time" rather
      // than throwing -- a dashboard rendering nothing is worse than one
      // rendering more than a malformed request intended (same convention
      // as apps/api/src/analytics/date-range.ts's own CUSTOM case).
      const from = customFrom ? new Date(customFrom) : new Date(0);
      const to = customTo ? new Date(customTo) : now;
      return {
        from: Number.isNaN(from.getTime()) ? new Date(0) : from,
        to: Number.isNaN(to.getTime()) ? now : to,
      };
    }
    case "ALL_TIME":
    default:
      return { from: new Date(0), to: now };
  }
}
