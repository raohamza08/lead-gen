const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";

const ACCESS_KEY = "accessToken";
const REFRESH_KEY = "refreshToken";

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
}

export interface OutboundAttachmentInput {
  filename: string;
  contentType?: string;
  contentBase64: string;
}

/** `/media/:id` is served off the bare API origin, not under /api/v1 (Part:
 *  WhatsApp attachment view/download, 2026-10-26) — same origin-stripping
 *  realtime.ts already does for the socket's own URL, exported here since
 *  mediaUrl values from the API are relative paths that need this to ever
 *  resolve to anything on the web app's own origin. */
export function resolveMediaUrl(path: string): string {
  const origin = API_BASE_URL.replace(/\/api\/v1\/?$/, "");
  return `${origin}${path}`;
}

/** Job Market Analytics' own trailing-window range (Part: Job Market
 *  Analytics filters, 2026-12-02, explicit user request — "hour to day to
 *  week to month to quarter to bi annual to yearly to custom dates"),
 *  mirroring apps/api/src/upwork-integration/market-jobs-analytics/
 *  market-jobs-date-range.ts's MarketJobsRangeName. Kept local to this
 *  module rather than imported from the backend, same convention every
 *  other response/request shape in this file already follows. */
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

export interface MarketJobsRangeFilter {
  range?: MarketJobsRangeName;
  from?: string;
  to?: string;
}

/** A single keyword/phrase found in real job titles or descriptions (Part:
 *  Keyword Research detail pass, 2026-12-02, explicit user request — "go
 *  more in detail so that i can get the exact keywords clients are
 *  searching for"). `trend` compares this window's count against the
 *  immediately preceding equal-length window; `sampleTitles` are REAL
 *  postings that used this exact word/phrase, not a generated example. */
export interface KeywordResearchTerm {
  label: string;
  count: number;
  previousCount: number;
  trend: "new" | "up" | "down" | "flat";
  avgApplicants: number | null;
  sampleTitles: string[];
}

export interface KeywordResearchTrigram {
  label: string;
  count: number;
  sampleTitles: string[];
}

export interface KeywordResearchSkill extends KeywordResearchTerm {
  prettyLabel: string;
  avgFixedBudget: number | null;
  avgHourlyRate: number | null;
}

export interface KeywordResearchSkillPair {
  a: string;
  b: string;
  count: number;
}

/** A keyword/phrase/skill worth actually targeting (Part: all-categories
 *  keyword research rebuild, 2026-12-08, explicit user request — "what
 *  boosting keywords are working properly, so that i know for which
 *  profile, which category and subctegory i should select"). Picked by a
 *  plain, explainable rule (see the backend's own docblock), never a
 *  black-box score -- `reason` spells out exactly why each one qualified. */
export interface BoostingKeyword {
  label: string;
  type: "phrase" | "skill";
  count: number;
  trend: "new" | "up" | "down" | "flat";
  avgApplicants: number | null;
  reason: string;
}

/** One category OR subcategory's full report. Subcategory entries have
 *  `subcategorySlug` set; category-level entries have it `null`. */
export interface KeywordResearchBucket {
  key: string;
  categorySlug: string;
  categoryLabel: string;
  subcategorySlug: string | null;
  subcategoryLabel: string | null;
  label: string;
  jobCount: number;
  previousJobCount: number;
  jobCountChangePct: number | null;
  /** Posting volume rate -- jobCount / the window's length in days (Part:
   *  explicit user request — "per niche avg job posting"). */
  avgJobsPostedPerDay: number;
  /** Average bids/proposals per job (Part: explicit user request — "proper
   *  avg bidding per job"). */
  avgApplicants: number | null;
  avgFixedBudget: number | null;
  avgHourlyRate: number | null;
  oldestPostingCovered: string | null;
  suggestedTitle: string | null;
  boostingKeywords: BoostingKeyword[];
  titleKeywords: KeywordResearchTerm[];
  titlePhrases: KeywordResearchTerm[];
  titleTrigrams: KeywordResearchTrigram[];
  descriptionKeywords: { label: string; count: number }[];
  descriptionPhrases: { label: string; count: number }[];
  skills: KeywordResearchSkill[];
  skillPairs: KeywordResearchSkillPair[];
}

/** This category's OWN subcategories ranked against each other (Part:
 *  explicit user report, 2026-12-08 — "i couldn't see any sub category to
 *  boost for web development, ecommerce or ai automation"). Independent of
 *  the market-wide opportunity lists, which exclude structurally
 *  competitive categories wholesale; "which subcategory should I boost for
 *  web development" is a within-category question. */
export interface KeywordResearchSubcategoryPick {
  subcategorySlug: string;
  subcategoryLabel: string;
  jobCount: number;
  avgJobsPostedPerDay: number;
  avgApplicants: number | null;
  avgFixedBudget: number | null;
  avgHourlyRate: number | null;
  /** postings/day per bid — higher means more work per unit of competition. */
  opportunityScore: number;
  isLowestCompetition: boolean;
  reason: string;
  boostingKeywords: BoostingKeyword[];
}

export interface KeywordResearchCategory extends KeywordResearchBucket {
  subcategories: KeywordResearchBucket[];
  /** Optional: snapshots generated before 2026-12-08 won't have this. */
  subcategoryPicks?: KeywordResearchSubcategoryPick[];
}

/** Cross-category/subcategory "where should I point my profile" shortlist
 *  -- ranked by posting volume among buckets whose competition (avg
 *  bids/job) is at or below the median, so every entry is both busy AND
 *  comparatively less saturated. */
export interface KeywordResearchOpportunity {
  categorySlug: string;
  categoryLabel: string;
  subcategorySlug: string | null;
  subcategoryLabel: string | null;
  jobCount: number;
  avgJobsPostedPerDay: number;
  avgApplicants: number | null;
  avgFixedBudget: number | null;
  avgHourlyRate: number | null;
  reason: string;
  /** Top keywords for THIS category/subcategory, right on the
   *  recommendation itself (Part: explicit user report, 2026-12-08 —
   *  "when i try to boost my profile, i couldn't see anything that helps
   *  me in checking the sub category") -- previously you had to dig into
   *  that bucket's own collapsed card to find what to actually type. */
  boostingKeywords: BoostingKeyword[];
}

export type KeywordResearchRangeKey = "LAST_WEEK" | "LAST_MONTH" | "LAST_QUARTER" | "ALL_TIME";

/** One row in the History module's list (Part: keyword research history,
 *  2026-12-08) -- lightweight on purpose, no full report per entry; see
 *  MarketJobsKeywordSnapshotService.listHistory's own docblock. */
export interface KeywordResearchHistoryEntry {
  id: string;
  rangeKey: KeywordResearchRangeKey;
  rangeFrom: string;
  rangeTo: string;
  generatedAt: string;
  totalJobCount: number;
  categoryCount: number;
  subcategoryCount: number;
}

/** The conclusion drawn ACROSS stored history (Part: history conclusion,
 *  2026-12-08, explicit user request — "there should be a proper
 *  conclusion of the history"). `sufficient: false` means there genuinely
 *  isn't enough history to compare yet and `reason` explains why — the UI
 *  must show that rather than rendering empty sections. */
export interface KeywordResearchHistoryInsights {
  rangeKey: KeywordResearchRangeKey;
  sufficient: boolean;
  snapshotCount: number;
  totalRecordedCount: number;
  reason: string | null;
  timeline: { generatedAt: string; totalJobCount: number }[];
  marketTrend: {
    firstAt: string;
    lastAt: string;
    firstJobCount: number;
    lastJobCount: number;
    changePct: number | null;
    direction: "new" | "up" | "down" | "flat";
  } | null;
  persistentKeywords: KeywordHistoryStat[];
  emergingKeywords: KeywordHistoryStat[];
  fadingKeywords: KeywordHistoryStat[];
  mostRecommended: {
    key: string;
    label: string;
    isSubcategory: boolean;
    daysRecommended: number;
    totalDays: number;
    consistencyPct: number;
  }[];
  categoryTrends: {
    categorySlug: string;
    categoryLabel: string;
    firstJobCount: number;
    lastJobCount: number;
    jobCountChangePct: number | null;
    firstAvgApplicants: number | null;
    lastAvgApplicants: number | null;
    competitionChangePct: number | null;
    firstAvgHourlyRate: number | null;
    lastAvgHourlyRate: number | null;
    hourlyRateChangePct: number | null;
  }[];
  takeaways: string[];
}

export interface KeywordHistoryStat {
  label: string;
  type: "phrase" | "skill";
  daysPresent: number;
  totalDays: number;
  peakCount: number;
  note: string;
}

export interface KeywordResearchSnapshot {
  rangeKey: KeywordResearchRangeKey;
  rangeFrom: string;
  rangeTo: string;
  generatedAt: string;
  totalJobCount: number;
  categoryCount: number;
  subcategoryCount: number;
  topCategoryOpportunities: KeywordResearchOpportunity[];
  topSubcategoryOpportunities: KeywordResearchOpportunity[];
  categories: KeywordResearchCategory[];
}

/** Shared by both the live on-demand search (getUpworkApiMarketplaceJobs)
 *  and the synced-table search (searchMarketJobs) below — same job shape
 *  either way, since both ultimately read the same real Upwork fields (Part:
 *  Job Search filter overhaul, 2026-12-02). `activity`'s totalHired/
 *  totalOffered/lastClientActivity are only ever populated by the live
 *  path (the synced table doesn't store them) and are never actually
 *  rendered anywhere today — left optional rather than dropped, in case a
 *  future detail view wants them from the live path. */
export interface UpworkApiMarketplaceJob {
  id: string;
  title: string;
  description: string;
  category: string | null;
  subcategory: string | null;
  experienceLevel: string | null;
  duration: string | null;
  durationLabel: string | null;
  engagement: string | null;
  engagementWeeks?: number | null;
  recordNumber: string | null;
  ciphertext: string | null;
  freelancersToHire: number;
  enterprise: boolean;
  premium: boolean;
  applied: boolean;
  createdDateTime: string;
  publishedDateTime: string;
  renewedDateTime: string | null;
  totalApplicants: number;
  preferredFreelancerLocation: string[];
  preferredFreelancerLocationMandatory: boolean;
  jobType: "FIXED" | "HOURLY";
  budgetDisplay: string | null;
  fixedAmount: string | null;
  fixedAmountRaw: number | null;
  hourlyBudgetType: string | null;
  hourlyBudgetMin: string | null;
  hourlyBudgetMinRaw: number | null;
  hourlyBudgetMax: string | null;
  hourlyBudgetMaxRaw: number | null;
  weeklyBudget: string | null;
  skills: { name: string; prettyName: string; highlighted: boolean }[];
  client: {
    totalHires: number;
    totalPostedJobs: number;
    totalReviews: number;
    totalFeedback: number;
    verificationStatus: string | null;
    hasFinancialPrivacy: boolean;
    totalSpentDisplay: string | null;
    country: string | null;
  };
  activity: {
    invitesSent: number;
    totalInvitedToInterview: number;
    totalUnansweredInvites: number;
    totalHired?: number;
    totalOffered?: number;
    lastClientActivity?: string | null;
    avgBidRate: string | null;
    minBidRate: string | null;
    maxBidRate: string | null;
  } | null;
}

/** Params for searchMarketJobs below — see
 *  apps/api/.../dto/market-jobs-search-query.dto.ts for what each one does
 *  server-side (Part: Job Search filter overhaul, 2026-12-02). */
export interface MarketJobsSearchQuery {
  q?: string;
  category?: string[];
  subcategory?: string[];
  experienceLevel?: string[];
  duration?: string[];
  engagement?: string[];
  country?: string[];
  skills?: string[];
  pricingType?: "ALL" | "HOURLY" | "FIXED";
  priceMin?: number;
  priceMax?: number;
  postedWithinHours?: number;
  postedAfter?: string;
  postedBefore?: string;
  paymentVerifiedOnly?: boolean;
  enterpriseOnly?: boolean;
  minClientHires?: number;
  maxApplicants?: number;
  sortBy?: "NEWEST" | "OLDEST" | "BUDGET_HIGH" | "BUDGET_LOW" | "APPLICANTS_LOW" | "APPLICANTS_HIGH";
  page?: number;
  pageSize?: number;
}

/** One query-string builder shared by every Job Market Analytics endpoint
 *  so the page's single filter bar drives overview/keyword-research/recent
 *  identically — no endpoint can drift to reading the filter differently
 *  from the others. */
function marketJobsRangeQS(filter?: MarketJobsRangeFilter, limit?: number): string {
  const params = new URLSearchParams();
  if (filter?.range) params.set("range", filter.range);
  if (filter?.from) params.set("from", filter.from);
  if (filter?.to) params.set("to", filter.to);
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** Exported for realtime.ts — the socket handshake authenticates with the
 *  same access token every REST call already uses. */
export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_KEY);
}

function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(REFRESH_KEY);
}

/** Job Market Analytics' own password-gate unlock token (Part: Job Market
 *  Analytics access lockdown, 2026-12-02, explicit user request — a person
 *  granted the module flag should STILL need a password before seeing any
 *  data). Deliberately sessionStorage, not localStorage -- the whole point
 *  is that it doesn't silently persist forever the way the login tokens
 *  above do; closing the tab/browser re-asks for it next time. Sent as the
 *  `x-job-market-unlock` header, checked by the API's JobMarketUnlockGuard
 *  (which ADMIN always bypasses, same as every other module flag here). */
const JOB_MARKET_UNLOCK_KEY = "outly-job-market-unlock";

export function getJobMarketUnlockToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(JOB_MARKET_UNLOCK_KEY);
}

export function setJobMarketUnlockToken(token: string): void {
  window.sessionStorage.setItem(JOB_MARKET_UNLOCK_KEY, token);
}

export function clearJobMarketUnlockToken(): void {
  window.sessionStorage.removeItem(JOB_MARKET_UNLOCK_KEY);
}

function jobMarketUnlockHeaders(): Record<string, string> {
  const token = getJobMarketUnlockToken();
  return token ? { "x-job-market-unlock": token } : {};
}

/**
 * Both tokens must be stored. The access token expires after 15 minutes; the
 * refresh token is the only way to get a new one without making the user sign
 * in again. Storing only the access token means the dashboard breaks with a
 * wall of 401s a quarter of an hour after login.
 */
export function setTokens(tokens: AuthTokens) {
  window.localStorage.setItem(ACCESS_KEY, tokens.accessToken);
  if (tokens.refreshToken) window.localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
}

/** Kept for the older call sites that only ever had an access token. */
export function setAccessToken(token: string) {
  window.localStorage.setItem(ACCESS_KEY, token);
}

export function clearTokens() {
  window.localStorage.removeItem(ACCESS_KEY);
  window.localStorage.removeItem(REFRESH_KEY);
}

export const clearAccessToken = clearTokens;

/** Whether a session plausibly exists. Route guards use this to decide whether
 *  to render or bounce to /login; it does not prove the token is still valid. */
export function hasSession(): boolean {
  return Boolean(getAccessToken());
}

export interface CurrentUser {
  sub: string;
  orgId: string;
  role:
    | "ADMIN"
    | "MANAGER"
    | "LEAD_REVIEWER"
    | "SALES_REP"
    | "VIEWER"
    | "PROJECT_MANAGER"
    | "BUSINESS_DEVELOPER"
    | "EMAIL_REVIEWER"
    | "ADS_MANAGER"
    | "LEAD_GEN_MANAGER";
  email: string;
}

/**
 * Reads identity/role off the access token's payload for UI purposes only —
 * showing or hiding admin-only controls like "New user". This is NOT a
 * security boundary: the JWT signature is never checked client-side, so a
 * tampered token could claim any role. The API's own RolesGuard is what
 * actually enforces access on every request; this only decides what renders.
 */
export function getCurrentUser(): CurrentUser | null {
  const token = getAccessToken();
  if (!token) return null;
  try {
    const payload = token.split(".")[1];
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json) as CurrentUser;
  } catch {
    return null;
  }
}

/**
 * De-duplicates concurrent refreshes.
 *
 * The API *rotates* refresh tokens — using one revokes it and issues a new
 * pair. A dashboard page fires several requests at once, so if each 401 kicked
 * off its own refresh, the first would succeed and revoke the token while the
 * rest failed against the now-revoked value, signing the user out mid-session.
 * All callers share one in-flight promise instead.
 */
let refreshInFlight: Promise<string | null> | null = null;

/** Exported for realtime.ts (Part: realtime reconnect token staleness,
 *  2026-10-26) -- a socket reconnect attempt needs the exact same
 *  guaranteed-fresh-or-null result an HTTP 401 retry already gets, not
 *  just whatever's currently sitting in storage (which could itself be
 *  the same expired token that caused the disconnect in the first place). */
export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async (): Promise<string | null> => {
      const refreshToken = getRefreshToken();
      if (!refreshToken) return null;
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return null;
        const tokens = (await res.json()) as AuthTokens;
        setTokens(tokens);
        return tokens.accessToken;
      } catch {
        // Network failure, not an auth failure. Returning null signs the user
        // out, which is the safe direction to fail.
        return null;
      }
    })();
  }

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  clearTokens();
  // Guard against a redirect loop when the failing request came from /login.
  if (!window.location.pathname.startsWith("/login")) {
    window.location.href = "/login";
  }
}

async function request<T>(path: string, init?: RequestInit, allowRetry = true): Promise<T> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  // One refresh attempt, then replay the original request. Auth endpoints are
  // excluded: a 401 from /auth/login means bad credentials, and retrying it
  // would loop.
  if (res.status === 401 && allowRetry && !path.startsWith("/auth/")) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return request<T>(path, init, false);
    redirectToLogin();
    throw new Error("Your session has expired. Please sign in again.");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Request to ${path} failed with ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/**
 * CSV export bypasses `request()` — the response is a file, not JSON, and
 * triggering a save needs a real DOM element, not a return value. The token
 * is attached manually since this isn't a same-origin link a browser could
 * navigate to directly; a plain `<a href>` to the API would hit it with no
 * Authorization header and get a 401.
 */
export async function downloadLeadsCsv(): Promise<void> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}/leads/export`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Export failed with ${res.status}`);
  }

  // Blob URLs ignore Content-Disposition (that header only applies to a
  // direct navigation), so the filename has to be pulled out and applied via
  // the <a> element's own `download` attribute instead.
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "leads.csv";

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Admin-only CSV export for the Upwork Bidding/Invite tabs (Part: Upwork
 * Proposals CSV export, 2026-10-13) — same bypass-`request()` reasoning as
 * downloadLeadsCsv above (the response is a file, not JSON). Takes whatever
 * filters the caller currently has applied (type/status/search/from/to) so
 * the export matches what's on screen, not always everything.
 */
export async function downloadUpworkProposalsCsv(params: Record<string, string> = {}): Promise<void> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}/upwork/proposals/export?${new URLSearchParams(params).toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Export failed with ${res.status}`);
  }

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "upwork-proposals.csv";

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Same bypass-`request()` reasoning as downloadLeadsCsv above, but opens the
 * blob in a new tab instead of forcing a save — the browser's native PDF/
 * image viewer handles "view", and its own download button (or a save
 * prompt for a type it can't render) handles "download," so one click
 * covers both without the caller needing to choose in advance.
 */
export async function viewEmailAttachment(messageId: string, index: number): Promise<void> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}/email-hub/messages/${messageId}/attachments/${index}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Couldn't load attachment (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
  // Long enough for the new tab to actually load the resource before the
  // object URL is freed — revoking immediately would race the tab's fetch.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const api = {
  login: (email: string, password: string) =>
    request<AuthTokens>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: async () => {
    await request("/auth/logout", { method: "POST" }).catch(() => undefined);
    clearTokens();
  },
  getSummary: () => request("/analytics/summary"),
  getFunnel: () => request("/analytics/funnel"),
  getLeads: (params: Record<string, string> = {}) =>
    request(`/leads?${new URLSearchParams(params).toString()}`),
  getLeadSourceBreakdown: () => request("/leads/source-breakdown"),
  getLeadFilterOptions: () => request<{ industries: string[]; countries: string[] }>("/leads/filter-options"),
  getPromotePreviewCount: (sourceLayer?: string, campaignId?: string) =>
    request<{ count: number }>(
      `/leads/promote-preview?${new URLSearchParams({ ...(sourceLayer ? { sourceLayer } : {}), ...(campaignId ? { campaignId } : {}) }).toString()}`,
    ),
  getLead: (id: string) => request(`/leads/${id}`),
  updateReview: (id: string, body: Record<string, unknown>) =>
    request(`/leads/${id}/review`, { method: "PATCH", body: JSON.stringify(body) }),
  updateLeadContact: (id: string, body: Record<string, unknown>) =>
    request(`/leads/${id}/contact`, { method: "PATCH", body: JSON.stringify(body) }),
  advanceStage: (id: string, stage: string) =>
    request(`/leads/${id}/advance-stage`, { method: "POST", body: JSON.stringify({ stage }) }),
  moveBack: (id: string) => request(`/leads/${id}/move-back`, { method: "POST" }),
  rewindLead: (id: string, stage: string) =>
    request(`/leads/${id}/rewind`, { method: "POST", body: JSON.stringify({ stage }) }),
  verifyEmail: (id: string) => request(`/leads/${id}/verify-email`, { method: "POST" }),
  verifyEmails: (leadIds: string[]) =>
    request(`/leads/verify-emails`, { method: "POST", body: JSON.stringify({ leadIds }) }),
  resendEmail: (id: string, emailMessageId: string) =>
    request(`/leads/${id}/emails/${emailMessageId}/resend`, { method: "POST" }),
  // Distinct from resendEmail above: that retries SENDING an email that was
  // already drafted; this retries the DRAFTING itself (e.g. a FAILED
  // EmailMessage with an empty subject/bodyHtml — the draft attempt never
  // produced content in the first place, so there is nothing for resendEmail
  // to send). Backend: LeadsController.generatePitchDraft.
  retryPitchDraft: (id: string) => request(`/leads/${id}/pitch-draft/generate`, { method: "POST" }),
  approveEmail: (id: string, body: Record<string, unknown>) =>
    request(`/leads/${id}/approve-email`, { method: "POST", body: JSON.stringify(body) }),
  createManualLead: (body: Record<string, unknown>) =>
    request("/leads/manual", { method: "POST", body: JSON.stringify(body) }),
  previewLeadImport: (csv: string) =>
    request("/leads/import/preview", { method: "POST", body: JSON.stringify({ csv }) }),
  importLeads: (csv: string, mapping: Record<string, string | null>) =>
    request("/leads/import", { method: "POST", body: JSON.stringify({ csv, mapping }) }),
  deleteLead: (id: string) => request(`/leads/${id}`, { method: "DELETE" }),
  deleteLeadsByStage: (stage: string, campaignId?: string) =>
    request<{ deleted: number }>(`/leads/by-stage/${stage}${campaignId ? `?campaignId=${campaignId}` : ""}`, { method: "DELETE" }),
  promoteLeadsToPipeline: (body: { sourceLayer?: string; limit?: number; leadId?: string; campaignId?: string }) =>
    request<{ promoted: number }>("/leads/promote-to-pipeline", { method: "POST", body: JSON.stringify(body) }),
  bulkDeleteLeads: (leadIds: string[]) =>
    request<{ deleted: number }>("/leads/bulk-delete", { method: "POST", body: JSON.stringify({ leadIds }) }),
  bulkAssignLeads: (leadIds: string[], assignedUserId: string | null) =>
    request<{ assigned: number }>("/leads/bulk-assign", { method: "POST", body: JSON.stringify({ leadIds, assignedUserId }) }),
  getNicheFilters: () => request("/niche-filters"),
  getFilterDeletionImpact: (id: string) => request(`/niche-filters/${id}/deletion-impact`),
  deleteNicheFilter: (id: string) => request(`/niche-filters/${id}`, { method: "DELETE" }),
  createNicheFilter: (body: Record<string, unknown>) =>
    request("/niche-filters", { method: "POST", body: JSON.stringify(body) }),
  updateNicheFilter: (id: string, body: Record<string, unknown>) =>
    request(`/niche-filters/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  runNicheFilterNow: (id: string) => request(`/niche-filters/${id}/run-now`, { method: "POST" }),
  cancelNicheFilterRun: (filterId: string, runId: string) =>
    request(`/niche-filters/${filterId}/runs/${runId}/cancel`, { method: "POST" }),
  getPendingApprovals: () => request("/sequences/pending-approvals"),
  resendAllFailedSequenceEmails: () => request("/sequences/resend-all-failed", { method: "POST" }),
  getSendQueue: () => request("/sequences/send-queue"),
  getEmailAccounts: () => request("/settings/email-accounts"),
  getEmailAccountsHealth: () => request("/settings/email-accounts/health"),
  createEmailAccount: (body: Record<string, unknown>) =>
    request("/settings/email-accounts", { method: "POST", body: JSON.stringify(body) }),
  updateEmailAccount: (id: string, body: Record<string, unknown>) =>
    request(`/settings/email-accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  testEmailAccount: (id: string) => request(`/settings/email-accounts/${id}/test`, { method: "POST" }),
  resendAllFailedEmails: () => request("/settings/email-accounts/resend-all-failed", { method: "POST" }),
  getSendingMailboxes: () => request("/settings/email-accounts/sending-options"),
  getAgentPrompts: () => request("/settings/organization/agent-prompts"),
  updateAgentPrompt: (name: string, prompt: string) =>
    request(`/settings/organization/agent-prompts/${name}`, {
      method: "PATCH",
      body: JSON.stringify({ prompt }),
    }),
  restoreAgentPrompt: (name: string) =>
    request(`/settings/organization/agent-prompts/${name}`, { method: "DELETE" }),
  getWebsiteAnalyticsStatus: () => request("/dashboard-center/website-analytics/status"),
  setWebsiteAnalyticsProperty: (propertyId: string) =>
    request("/dashboard-center/website-analytics/property", { method: "POST", body: JSON.stringify({ propertyId }) }),
  getWebsiteAnalyticsOverview: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/website-analytics/overview?${new URLSearchParams(params)}`),
  getWebsiteAnalyticsTimeseries: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/website-analytics/timeseries?${new URLSearchParams(params)}`),
  getWebsiteAnalyticsTrafficSources: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/website-analytics/traffic-sources?${new URLSearchParams(params)}`),
  getWebsiteAnalyticsTopPages: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/website-analytics/top-pages?${new URLSearchParams(params)}`),
  getWebsiteAnalyticsAudience: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/website-analytics/audience?${new URLSearchParams(params)}`),
  getOrgAccentColor: () => request("/settings/organization/accent-color"),
  updateOrgAccentColor: (hex: string) =>
    request("/settings/organization/accent-color", { method: "PATCH", body: JSON.stringify({ hex }) }),
  resetOrgAccentColor: () => request("/settings/organization/accent-color", { method: "DELETE" }),
  deleteEmailAccount: (id: string) => request(`/settings/email-accounts/${id}`, { method: "DELETE" }),
  getEmailFunnel: () => request("/analytics/email-funnel"),
  getEmailList: (event: "OPENED" | "REPLIED" | "FAILED" | "SENT") => request(`/analytics/emails?event=${event}`),
  getSuppressionList: () => request("/analytics/suppression-list"),
  getAgentOptimizationCycles: () => request("/agent-optimization/cycles"),
  runAgentOptimizationNow: () => request("/agent-optimization/run-now", { method: "POST" }),
  revertAgentOptimizationCycle: (id: string) => request(`/agent-optimization/cycles/${id}/revert`, { method: "POST" }),
  getLinkedinFunnel: () => request("/analytics/linkedin-funnel"),
  getRevenuePipeline: () => request("/analytics/revenue-pipeline"),
  getCohortTrends: (days = 30) => request(`/analytics/cohort-trends?days=${days}`),
  getAiInsights: () => request("/analytics/ai-insights", { method: "POST" }),
  getLatestAiInsights: () => request("/analytics/ai-insights/latest"),
  // Part: Lead Upload Analytics / Email Performance / Ignore Groups, 2026-09-01.
  getLeadUploadStats: (params: Record<string, string>) =>
    request(`/analytics/lead-uploads?${new URLSearchParams(params).toString()}`),
  getEmailPerformance: (params: Record<string, string>) =>
    request(`/analytics/email-performance?${new URLSearchParams(params).toString()}`),
  getFailureBreakdown: (params: Record<string, string>) =>
    request(`/analytics/failure-breakdown?${new URLSearchParams(params).toString()}`),
  getAnalyticsTrends: (params: Record<string, string>) =>
    request(`/analytics/trends?${new URLSearchParams(params).toString()}`),
  getUserBreakdown: (params: Record<string, string>) =>
    request(`/analytics/user-breakdown?${new URLSearchParams(params).toString()}`),
  getAgentHealth: (hours = 24) => request(`/agent-runs/health?hours=${hours}`),
  getRecentAgentRuns: (limit = 50) => request(`/agent-runs/recent?limit=${limit}`),
  getAgentFleet: () => request("/agents/fleet"),
  getCampaigns: () => request("/campaigns"),
  bulkAssignLeadsCampaign: (leadIds: string[], campaignId: string | null) =>
    request("/leads/bulk-assign-campaign", { method: "POST", body: JSON.stringify({ leadIds, campaignId }) }),
  getCampaignPerformance: () => request("/campaigns/performance"),
  createCampaign: (body: Record<string, unknown>) =>
    request("/campaigns", { method: "POST", body: JSON.stringify(body) }),
  updateCampaign: (id: string, body: Record<string, unknown>) =>
    request(`/campaigns/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  startCampaign: (id: string) => request(`/campaigns/${id}/start`, { method: "POST" }),
  pauseCampaign: (id: string) => request(`/campaigns/${id}/pause`, { method: "POST" }),
  completeCampaign: (id: string) => request(`/campaigns/${id}/complete`, { method: "POST" }),
  getCampaignDashboard: (id: string, params: Record<string, string> = {}) =>
    request(`/campaigns/${id}/dashboard?${new URLSearchParams(params).toString()}`),
  getNotifications: (params: Record<string, string> = {}) =>
    request(`/notifications?${new URLSearchParams(params).toString()}`),
  getUnreadNotificationCount: () => request("/notifications/unread-count"),
  markNotificationRead: (id: string) => request(`/notifications/${id}/read`, { method: "PATCH" }),
  markAllNotificationsRead: (category?: string) =>
    request(`/notifications/read-all${category ? `?category=${category}` : ""}`, { method: "PATCH" }),
  dismissNotification: (id: string) => request(`/notifications/${id}`, { method: "DELETE" }),
  clearAllNotifications: (category?: string) =>
    request(`/notifications${category ? `?category=${category}` : ""}`, { method: "DELETE" }),
  getNotificationPreferences: () => request("/notifications/preferences"),
  updateNotificationPreferences: (body: Record<string, unknown>) =>
    request("/notifications/preferences", { method: "PATCH", body: JSON.stringify(body) }),
  sendTestDesktopNotification: () => request("/notifications/test-desktop", { method: "POST" }),
  getAutomationSettings: () => request("/settings/organization/automation"),
  updateAutomationSettings: (body: Record<string, unknown>) =>
    request("/settings/organization/automation", { method: "PATCH", body: JSON.stringify(body) }),
  // Part: Preparation Pipeline / Sending Queue, 2026-09-01.
  getSendingSchedule: () => request("/sending-schedule"),
  updateSendingSchedule: (body: Record<string, unknown>) =>
    request("/sending-schedule", { method: "PUT", body: JSON.stringify(body) }),
  getSendingQueueDashboard: () => request("/sending-schedule/dashboard"),
  getOrgBranding: () => request("/settings/organization/branding"),
  updateOrgBranding: (body: Record<string, unknown>) =>
    request("/settings/organization/branding", { method: "PATCH", body: JSON.stringify(body) }),
  // Part: Upwork Proposals, 2026-09-29.
  getUpworkProposals: (params: Record<string, string> = {}) =>
    request(`/upwork/proposals?${new URLSearchParams(params).toString()}`),
  getUpworkStats: () => request("/upwork/proposals/stats"),
  getUpworkPicklists: () => request("/upwork/proposals/picklists"),
  updateUpworkPicklists: (body: Record<string, string[]>) =>
    request("/upwork/proposals/picklists", { method: "PATCH", body: JSON.stringify(body) }),
  createUpworkProposal: (body: Record<string, unknown>) =>
    request("/upwork/proposals", { method: "POST", body: JSON.stringify(body) }),
  updateUpworkProposal: (id: string, body: Record<string, unknown>) =>
    request(`/upwork/proposals/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteUpworkProposal: (id: string) => request(`/upwork/proposals/${id}`, { method: "DELETE" }),
  setUpworkNotifyRecipients: (id: string, body: { userIds: string[]; notifyNow?: boolean }) =>
    request(`/upwork/proposals/${id}/notify-recipients`, { method: "PATCH", body: JSON.stringify(body) }),
  // Part: Upwork Requests, 2026-10-01.
  getUpworkRequestProfiles: () => request("/upwork/requests/profiles"),
  getUpworkRequests: (params: Record<string, string> = {}) =>
    request(`/upwork/requests?${new URLSearchParams(params).toString()}`),
  getUpworkRequest: (id: string) => request(`/upwork/requests/${id}`),
  createUpworkRequest: (body: Record<string, unknown>) =>
    request("/upwork/requests", { method: "POST", body: JSON.stringify(body) }),
  updateUpworkRequest: (id: string, body: Record<string, unknown>) =>
    request(`/upwork/requests/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  submitUpworkRequest: (id: string) => request(`/upwork/requests/${id}/submit`, { method: "PATCH" }),
  reviewUpworkRequest: (id: string, body: { status: string; reviewNotes?: string }) =>
    request(`/upwork/requests/${id}/review`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteUpworkRequest: (id: string) => request(`/upwork/requests/${id}`, { method: "DELETE" }),
  getUpworkWeeklyTarget: (params: Record<string, string> = {}) =>
    request(`/upwork/requests/weekly-target?${new URLSearchParams(params).toString()}`),
  getUpworkAchievement: (params: Record<string, string> = {}) =>
    request(`/upwork/requests/achievement?${new URLSearchParams(params).toString()}`),
  getUpworkRequestsDashboardSummary: (params: Record<string, string> = {}) =>
    request(`/upwork/requests/dashboard-summary?${new URLSearchParams(params).toString()}`),
  getCaseStudies: () => request("/settings/case-studies"),
  createCaseStudy: (body: { title?: string; rawStory: string; submittedIndustry: string }) =>
    request("/settings/case-studies", { method: "POST", body: JSON.stringify(body) }),
  retryCaseStudy: (id: string) => request(`/settings/case-studies/${id}/retry`, { method: "POST" }),
  deleteCaseStudy: (id: string) => request(`/settings/case-studies/${id}`, { method: "DELETE" }),
  getUsers: () => request("/users"),
  createUser: (body: Record<string, unknown>) =>
    request("/users", { method: "POST", body: JSON.stringify(body) }),
  activateUser: (id: string) => request(`/users/${id}/activate`, { method: "PATCH" }),
  deactivateUser: (id: string) => request(`/users/${id}/deactivate`, { method: "PATCH" }),
  deleteUser: (id: string) => request(`/users/${id}`, { method: "DELETE" }),
  changeUserRole: (id: string, role: string) => request(`/users/${id}/role/${role}`, { method: "PATCH" }),
  transferPrimaryAdmin: (id: string) => request(`/users/${id}/primary-admin`, { method: "PATCH" }),
  getMe: () => request("/users/me"),
  getUserAccess: (id: string) => request(`/users/${id}/access`),
  updateUserAccess: (id: string, body: Record<string, unknown>) =>
    request(`/users/${id}/access`, { method: "PATCH", body: JSON.stringify(body) }),
  getAuditLogs: (params: Record<string, string> = {}) =>
    request(`/admin/audit-logs?${new URLSearchParams(params).toString()}`),
  updateProfile: (body: {
    displayName?: string;
    jobTitle?: string;
    phone?: string;
    upworkChatReminderEnabled?: boolean;
    upworkChatReminderThresholdMinutes?: number;
  }) => request("/users/me/profile", { method: "PATCH", body: JSON.stringify(body) }),
  changePassword: (body: { currentPassword: string; newPassword: string; confirmPassword: string }) =>
    request("/users/me/password", { method: "POST", body: JSON.stringify(body) }),
  removeAvatar: () => request("/users/me/avatar", { method: "DELETE" }),
  uploadAvatar: async (file: File) => {
    const token = getAccessToken();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE_URL}/users/me/avatar`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message ?? `Upload failed with ${res.status}`);
    }
    return res.json();
  },

  // ---- Global search (Part: EBOS-inspired shell redesign round 2,
  // 2026-10-21) ----
  globalSearch: (q: string) =>
    request<{
      leads: { id: string; title: string; subtitle?: string; href: string }[];
      emails: { id: string; title: string; subtitle?: string; href: string }[];
      social: { id: string; title: string; subtitle?: string; href: string }[];
      upwork: { id: string; title: string; subtitle?: string; href: string }[];
    }>(`/search?${new URLSearchParams({ q }).toString()}`),

  // ---- AI chat assistant (Part: EBOS-inspired shell redesign round 2,
  // 2026-10-21) — stateless server-side, see AssistantService's own
  // docblock; `history` is the frontend's own in-memory conversation so far. ----
  sendAssistantMessage: (message: string, history?: { role: "user" | "assistant"; content: string }[]) =>
    request<{ reply: string }>("/assistant/message", {
      method: "POST",
      body: JSON.stringify({ message, history }),
    }),

  // ---- Email Hub ----
  getEmailHubAccounts: () => request("/email-hub/accounts"),
  getEmailHubStats: () => request("/email-hub/stats"),
  getEmailTags: () => request("/email-hub/tags"),
  getTrackedEmails: () => request("/email-hub/tracked-emails"),
  getIgnoredSenders: () =>
    request<
      {
        id: string;
        ruleType: "SENDER" | "DOMAIN";
        fromEmail: string | null;
        senderDomain: string | null;
        createdAt: string;
        createdByUserId: string | null;
        createdByName: string | null;
        count: number;
      }[]
    >("/email-hub/ignored-senders"),
  unignoreRule: (ruleId: string) => request(`/email-hub/ignored-senders/${ruleId}`, { method: "DELETE" }),
  createEmailTag: (body: { name: string; color?: string }) =>
    request("/email-hub/tags", { method: "POST", body: JSON.stringify(body) }),
  updateEmailTag: (id: string, body: { name?: string; color?: string }) =>
    request(`/email-hub/tags/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteEmailTag: (id: string) => request(`/email-hub/tags/${id}`, { method: "DELETE" }),
  getEmailMessages: (params: Record<string, string> = {}) =>
    request(`/email-hub/messages?${new URLSearchParams(params).toString()}`),
  bulkEmailAction: (body: { messageIds: string[]; action: string; tagId?: string; ignoreScope?: "SENDER" | "DOMAIN" }) =>
    request("/email-hub/messages/bulk", { method: "POST", body: JSON.stringify(body) }),
  replyToEmail: (
    messageId: string,
    body: {
      bodyHtml: string;
      replyAll?: boolean;
      cc?: string[];
      bcc?: string[];
      attachments?: OutboundAttachmentInput[];
      trackOpen?: boolean;
      /** Send-from override — omit to send from the account that received
       *  the original message (the previous, only behavior). */
      accountId?: string;
    },
  ) => request(`/email-hub/messages/${messageId}/reply`, { method: "POST", body: JSON.stringify(body) }),
  composeEmail: (body: {
    accountId: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    bodyHtml: string;
    attachments?: OutboundAttachmentInput[];
    trackOpen?: boolean;
  }) => request("/email-hub/compose", { method: "POST", body: JSON.stringify(body) }),
  getEmailThread: (id: string) => request(`/email-hub/threads/${id}`),
  addEmailThreadToLead: (id: string) => request(`/email-hub/threads/${id}/add-to-lead`, { method: "POST" }),
  getEmailAccountAccess: (accountId: string) => request(`/settings/email-accounts/${accountId}/access`),
  grantEmailAccountAccess: (accountId: string, body: { userId: string; canReply?: boolean }) =>
    request(`/settings/email-accounts/${accountId}/access`, { method: "POST", body: JSON.stringify(body) }),
  revokeEmailAccountAccess: (accountId: string, userId: string) =>
    request(`/settings/email-accounts/${accountId}/access/${userId}`, { method: "DELETE" }),

  // ---- Social Media ----
  getSocialCapabilities: () => request("/social-media/capabilities"),
  getSocialAccounts: () => request("/social-media/accounts"),
  getSocialStats: () => request("/social-media/stats"),
  getSocialAnalytics: (params: Record<string, string> = {}) =>
    request(`/social-media/analytics?${new URLSearchParams(params).toString()}`),
  getSocialAnalyticsHistory: (accountId: string) => request(`/social-media/analytics/accounts/${accountId}/history`),
  getAccountFeed: (accountId: string) => request(`/social-media/accounts/${accountId}/feed`),
  likeSocialFeedPost: (accountId: string, externalPostId: string) =>
    request(`/social-media/accounts/${accountId}/feed/${encodeURIComponent(externalPostId)}/like`, { method: "POST" }),
  getSocialPosts: (params: Record<string, string> = {}) =>
    request(`/social-media/posts?${new URLSearchParams(params).toString()}`),
  getSocialPost: (id: string) => request(`/social-media/posts/${id}`),
  createSocialPost: (body: Record<string, unknown>) =>
    request("/social-media/posts", { method: "POST", body: JSON.stringify(body) }),
  updateSocialPost: (id: string, body: Record<string, unknown>) =>
    request(`/social-media/posts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  submitSocialPost: (id: string) => request(`/social-media/posts/${id}/submit`, { method: "POST" }),
  approveSocialPost: (id: string) => request(`/social-media/posts/${id}/approve`, { method: "POST" }),
  rejectSocialPost: (id: string, reason: string) =>
    request(`/social-media/posts/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),
  scheduleSocialPost: (id: string, scheduledAt?: string) =>
    request(`/social-media/posts/${id}/schedule`, { method: "POST", body: JSON.stringify({ scheduledAt }) }),
  unscheduleSocialPost: (id: string) => request(`/social-media/posts/${id}/unschedule`, { method: "POST" }),
  retrySocialPost: (id: string) => request(`/social-media/posts/${id}/retry`, { method: "POST" }),
  deleteSocialPost: (id: string) => request(`/social-media/posts/${id}`, { method: "DELETE" }),
  generateSocialContent: (body: Record<string, unknown>) =>
    request("/social-media/generate", { method: "POST", body: JSON.stringify(body) }),

  getSocialMedia: (folderId?: string) => request(`/social-media/media${folderId ? `?folderId=${folderId}` : ""}`),
  uploadSocialMedia: async (file: File, folderId?: string) => {
    const token = getAccessToken();
    const form = new FormData();
    form.append("file", file);
    if (folderId) form.append("folderId", folderId);
    const res = await fetch(`${API_BASE_URL}/social-media/media`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message ?? `Upload failed with ${res.status}`);
    }
    return res.json();
  },
  deleteSocialMedia: (id: string) => request(`/social-media/media/${id}`, { method: "DELETE" }),
  getSocialMediaFolders: () => request("/social-media/media-folders"),
  createSocialMediaFolder: (body: { name: string; parentId?: string }) =>
    request("/social-media/media-folders", { method: "POST", body: JSON.stringify(body) }),

  getSocialHashtagGroups: () => request("/social-media/hashtag-groups"),
  createSocialHashtagGroup: (body: { name: string; hashtags: string[] }) =>
    request("/social-media/hashtag-groups", { method: "POST", body: JSON.stringify(body) }),
  updateSocialHashtagGroup: (id: string, body: { name?: string; hashtags?: string[] }) =>
    request(`/social-media/hashtag-groups/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSocialHashtagGroup: (id: string) => request(`/social-media/hashtag-groups/${id}`, { method: "DELETE" }),

  getSocialTemplates: () => request("/social-media/templates"),
  createSocialTemplate: (body: { name: string; category: string; bodyTemplate: string }) =>
    request("/social-media/templates", { method: "POST", body: JSON.stringify(body) }),
  updateSocialTemplate: (id: string, body: { name?: string; category?: string; bodyTemplate?: string }) =>
    request(`/social-media/templates/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSocialTemplate: (id: string) => request(`/social-media/templates/${id}`, { method: "DELETE" }),

  getSocialAutomations: () => request("/social-media/automations"),
  createSocialAutomation: (body: Record<string, unknown>) =>
    request("/social-media/automations", { method: "POST", body: JSON.stringify(body) }),
  updateSocialAutomation: (id: string, body: Record<string, unknown>) =>
    request(`/social-media/automations/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSocialAutomation: (id: string) => request(`/social-media/automations/${id}`, { method: "DELETE" }),
  getSocialAutomationRuns: (id: string) => request(`/social-media/automations/${id}/runs`),

  // ---- Social Media Settings ----
  getSocialSettingsAccounts: () => request("/settings/social-media/accounts"),
  createSocialAccount: (body: { platform: string; username: string; displayName?: string }) =>
    request("/settings/social-media/accounts", { method: "POST", body: JSON.stringify(body) }),
  updateSocialAccountSettings: (id: string, body: Record<string, unknown>) =>
    request(`/settings/social-media/accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  disconnectSocialAccount: (id: string) => request(`/settings/social-media/accounts/${id}/disconnect`, { method: "POST" }),
  deleteSocialAccount: (id: string) => request(`/settings/social-media/accounts/${id}`, { method: "DELETE" }),
  subscribeSocialAccountWebhook: (id: string) => request(`/settings/social-media/accounts/${id}/subscribe-webhook`, { method: "POST" }),
  syncSocialInboxAccountNow: (id: string) => request(`/social-inbox/accounts/${id}/sync`, { method: "POST" }),
  connectSocialAccount: (platform: string, oauthAppId?: string) =>
    request<{ url: string }>(`/settings/social-media/accounts/${platform}/connect`, {
      method: "POST",
      body: JSON.stringify({ oauthAppId }),
    }),
  getSocialOAuthApps: (platform?: string) =>
    request(`/settings/social-media/oauth-apps${platform ? `?platform=${platform}` : ""}`),
  createSocialOAuthApp: (body: { platform: string; name: string; clientId: string; clientSecret: string }) =>
    request("/settings/social-media/oauth-apps", { method: "POST", body: JSON.stringify(body) }),
  deleteSocialOAuthApp: (id: string) => request(`/settings/social-media/oauth-apps/${id}`, { method: "DELETE" }),
  getPendingSocialSelection: (pendingId: string) => request(`/settings/social-media/accounts/pending/${pendingId}`),
  selectPendingSocialAccount: (pendingId: string, externalAccountId: string) =>
    request(`/settings/social-media/accounts/pending/${pendingId}/select`, {
      method: "POST",
      body: JSON.stringify({ externalAccountId }),
    }),
  getSocialAccountAccess: (accountId: string) => request(`/settings/social-media/accounts/${accountId}/access`),
  grantSocialAccountAccess: (accountId: string, body: { userId: string; canView?: boolean; canPublish?: boolean; canApprove?: boolean }) =>
    request(`/settings/social-media/accounts/${accountId}/access`, { method: "POST", body: JSON.stringify(body) }),
  revokeSocialAccountAccess: (accountId: string, userId: string) =>
    request(`/settings/social-media/accounts/${accountId}/access/${userId}`, { method: "DELETE" }),

  // ---- Social Inbox (Unified DM Monitoring) ----
  getSocialInboxStats: () => request("/social-inbox/stats"),
  getSocialInboxConversations: (params: Record<string, string> = {}) =>
    request(`/social-inbox/conversations?${new URLSearchParams(params).toString()}`),
  getSocialInboxConversation: (id: string) => request(`/social-inbox/conversations/${id}`),
  updateSocialInboxConversation: (id: string, body: { status?: string; assignedToUserId?: string; contactName?: string }) =>
    request(`/social-inbox/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  replySocialInboxConversation: (id: string, text: string) =>
    request(`/social-inbox/conversations/${id}/reply`, { method: "POST", body: JSON.stringify({ text }) }),
  replySocialInboxConversationWithMedia: async (id: string, file: File, caption?: string) => {
    const token = getAccessToken();
    const form = new FormData();
    form.append("file", file);
    if (caption) form.append("caption", caption);
    const res = await fetch(`${API_BASE_URL}/social-inbox/conversations/${id}/reply-media`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message ?? `Upload failed with ${res.status}`);
    }
    return res.json();
  },
  startSocialConversation: (accountId: string, to: string, text: string) =>
    request(`/social-inbox/accounts/${accountId}/start`, { method: "POST", body: JSON.stringify({ to, text }) }),
  createSocialInboxNote: (id: string, note: string) =>
    request(`/social-inbox/conversations/${id}/notes`, { method: "POST", body: JSON.stringify({ note }) }),
  updateSocialInboxNote: (id: string, noteId: string, note: string) =>
    request(`/social-inbox/conversations/${id}/notes/${noteId}`, { method: "PATCH", body: JSON.stringify({ note }) }),
  deleteSocialInboxNote: (id: string, noteId: string) =>
    request(`/social-inbox/conversations/${id}/notes/${noteId}`, { method: "DELETE" }),

  // ---- WhatsApp Team Inbox (QR session) ----
  startWhatsAppQrSession: (label?: string) =>
    request("/social-media/whatsapp-qr/sessions", { method: "POST", body: JSON.stringify({ label }) }),
  reconnectWhatsAppQrSession: (accountId: string) =>
    request(`/social-media/whatsapp-qr/sessions/${accountId}/reconnect`, { method: "POST" }),
  getWhatsAppQrSessionStatus: (accountId: string) => request(`/social-media/whatsapp-qr/sessions/${accountId}/status`),
  logoutWhatsAppQrSession: (accountId: string) =>
    request(`/social-media/whatsapp-qr/sessions/${accountId}/logout`, { method: "POST" }),

  // ---- Social Engagement Center (comments on our own posts) ----
  getSocialEngagementStats: () => request("/social-engagement/stats"),
  syncSocialEngagementAccountNow: (accountId: string) => request(`/social-engagement/accounts/${accountId}/sync`, { method: "POST" }),
  // Post-centric (Part: Social Hub Engagement post-centric redesign,
  // 2026-09-07) -- one row per post with comments, real post content
  // fetched only when a specific post is opened. Preferred over the flat
  // comments/comment-detail pair below, which stay for other uses
  // (assignment queries, stats) rather than as the primary browsing UI.
  getSocialEngagementPosts: (params: Record<string, string> = {}) =>
    request(`/social-engagement/posts?${new URLSearchParams(params).toString()}`),
  getSocialEngagementPost: (accountId: string, postId: string) =>
    request(`/social-engagement/accounts/${accountId}/posts/${encodeURIComponent(postId)}`),
  getSocialEngagementComments: (params: Record<string, string> = {}) =>
    request(`/social-engagement/comments?${new URLSearchParams(params).toString()}`),
  getSocialEngagementComment: (id: string) => request(`/social-engagement/comments/${id}`),
  updateSocialEngagementComment: (id: string, body: { status?: string; assignedToUserId?: string }) =>
    request(`/social-engagement/comments/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  replySocialEngagementComment: (id: string, text: string) =>
    request(`/social-engagement/comments/${id}/reply`, { method: "POST", body: JSON.stringify({ text }) }),
  likeSocialEngagementComment: (id: string) => request(`/social-engagement/comments/${id}/like`, { method: "POST" }),

  // ---- Meta Ads ----
  getMetaAdsOAuthUrl: () => request("/meta-ads/oauth/url") as Promise<{ url: string }>,
  getMetaAdsPendingSelection: (pendingId: string) => request(`/meta-ads/pending/${pendingId}`),
  selectMetaAdAccounts: (pendingId: string, externalAccountIds: string[]) =>
    request("/meta-ads/accounts/select", { method: "POST", body: JSON.stringify({ pendingId, externalAccountIds }) }),
  getMetaAdsAccounts: () => request("/meta-ads/accounts"),
  disconnectMetaAdAccount: (id: string) => request(`/meta-ads/accounts/${id}`, { method: "DELETE" }),
  syncMetaAdAccount: (id: string) => request(`/meta-ads/accounts/${id}/sync`, { method: "POST" }),
  getMetaAdsOverview: (accountId: string, params: Record<string, string> = {}) =>
    request(`/meta-ads/accounts/${accountId}/overview?${new URLSearchParams(params).toString()}`),
  getMetaAdsTimeseries: (accountId: string, params: Record<string, string> = {}) =>
    request(`/meta-ads/accounts/${accountId}/timeseries?${new URLSearchParams(params).toString()}`),
  getMetaAdsCampaigns: (accountId: string, params: Record<string, string> = {}) =>
    request(`/meta-ads/accounts/${accountId}/campaigns?${new URLSearchParams(params).toString()}`),
  getMetaAdsAdSets: (accountId: string, params: Record<string, string> = {}) =>
    request(`/meta-ads/accounts/${accountId}/adsets?${new URLSearchParams(params).toString()}`),
  getMetaAdsAds: (accountId: string, params: Record<string, string> = {}) =>
    request(`/meta-ads/accounts/${accountId}/ads?${new URLSearchParams(params).toString()}`),

  // ---- Upwork API integration (gated by upworkApiAccess module flag) ----
  getUpworkApiCallbackUrl: () => request("/upwork-api/callback-url") as Promise<{ callbackUrl: string }>,
  getUpworkApiOAuthUrl: () => request("/upwork-api/connect") as Promise<{ url: string }>,
  getUpworkApiStatus: () => request("/upwork-api/status"),
  disconnectUpworkApi: () => request("/upwork-api/connection", { method: "DELETE" }),
  // Manual organization-ID override (Part: Upwork API integration,
  // 2026-10-22) — Upwork's automatic org-detection is blocked by a scope
  // this app doesn't have, so every call defaults to the authenticating
  // user's personal account unless this is set explicitly. Validates the
  // ID live against Upwork and returns its real name, or throws with
  // Upwork's own error if it's wrong.
  setUpworkApiOrganizationId: (organizationId: string) =>
    request<{ organizationId: string; organizationName: string }>("/upwork-api/organization-id", {
      method: "PUT",
      body: JSON.stringify({ organizationId }),
    }),
  // Organization & Agency (Part: Upwork API integration — Organization
  // domain, 2026-10-23). company/staffs are null + companyDetailsAvailable
  // false when blocked by a missing Upwork scope -- never fabricated.
  getUpworkApiAgencyProfile: () =>
    request<{
      profile: {
        id: string;
        rid: string | null;
        legacyId: string | null;
        name: string | null;
        type: "BUSINESS" | "SOLE_PROPRIETOR" | null;
        legacyType: "CLIENT" | "VENDOR" | null;
        active: boolean | null;
        hidden: boolean | null;
        photoUrl: string | null;
        creationDate: string | null;
        flag: { client: boolean; vendor: boolean; agency: boolean; individual: boolean } | null;
        parentOrganization: { id: string; name: string | null } | null;
      };
      companyDetails: {
        id: string;
        name: string | null;
        description: string | null;
        displayName: string | null;
        logoURL: string | null;
        companyName: string | null;
        country: { name: string | null } | null;
        state: string | null;
        city: string | null;
        zip: string | null;
        timezone: string | null;
        billingType: string | null;
        summary: string | null;
        staffsTotalCount: number | null;
      } | null;
      companyDetailsAvailable: boolean;
      companyDetailsLimitation: string | null;
    }>("/upwork-api/agency-profile"),
  updateUpworkApiOrganization: (input: { organizationName: string; hidden?: boolean; vatId?: string; phoneNumber?: string; timezone?: string }) =>
    request<{ id: string | null; success: boolean }>("/upwork-api/organization", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  // Common Entities (Part: Upwork API integration — Common Entities domain,
  // 2026-10-23) -- static Upwork reference data, 24h server-side cache.
  getUpworkApiCommonEntities: () =>
    request<{
      countries: { id: string; name: string; twoLetterAbbreviation: string | null; threeLetterAbbreviation: string | null; region: string; phoneCode: string | null; active: boolean | null }[];
      languages: { iso639Code: string; englishName: string; active: boolean }[];
      regions: { id: string; name: string; parentRegion: { id: string; name: string } | null }[];
      cachedAt: string;
    }>("/upwork-api/common-entities"),
  // Transactions & Financial History (Part: Upwork API integration —
  // Transactions domain, 2026-10-23).
  getUpworkApiTransactions: () =>
    request<{
      totalCount: number;
      countBySubtype: { subtype: string | null; currency: string | null; count: number }[];
      recent: {
        id: string;
        occurredAt: string | null;
        type: string | null;
        accountingSubtype: string | null;
        description: string | null;
        amountDisplay: string | null;
        amountCurrency: string | null;
        paymentStatus: string | null;
      }[];
    }>("/upwork-api/transactions"),
  // Work History (Part: Upwork API integration — Work History domain,
  // 2026-10-23) -- scoped to freelancers with a verified agency
  // relationship (proposal/invite history), never a blanket personal pull.
  getUpworkApiWorkHistory: () =>
    request<{
      totalCount: number;
      freelancerCount: number;
      recent: {
        id: string;
        freelancerName: string | null;
        title: string | null;
        status: string | null;
        startDate: string | null;
        endDate: string | null;
        totalCharge: string | null;
        totalHours: string | null;
        feedbackToFreelancerScore: number | null;
        feedbackToClientScore: number | null;
      }[];
    }>("/upwork-api/work-history"),
  // Agency Tools (Part: Upwork API integration — companySelector/Talent
  // Search/Work Diary/Team Invite, 2026-10-23) — primary-admin only.
  getUpworkApiOrganizations: () =>
    request<{ title: string; organizationId: string; organizationRid: string | null; organizationType: string | null; organizationLegacyType: string | null }[]>(
      "/upwork-api/agency-tools/organizations",
    ),
  searchUpworkTalent: (keyword: string, after?: string | null) => {
    const params = new URLSearchParams({ keyword });
    if (after) params.set("after", after);
    return request<{
      totalCount: number;
      endCursor: string | null;
      hasNextPage: boolean;
      results: { shortName: string | null; ciphertext: string | null }[];
    }>(`/upwork-api/agency-tools/talent-search?${params.toString()}`);
  },
  listUpworkWorkDiaryContracts: () =>
    request<{ upworkContractId: string; title: string | null; freelancerName: string | null; status: string | null }[]>(
      "/upwork-api/agency-tools/work-diary/contracts",
    ),
  getUpworkWorkDiary: (contractId: string, date: string) =>
    request<{
      workDiaryMetadata: { timezoneOffset: string } | null;
      workDiaryTimeCells: {
        cellDateTime: { displayValue: string } | null;
        activityLevel: number | null;
        memo: string | null;
        hasScreenshot: boolean | null;
        screenshotImageUrlMedium: string | null;
        task: { description: string | null } | null;
      }[];
    }>(`/upwork-api/agency-tools/work-diary?contractId=${encodeURIComponent(contractId)}&date=${encodeURIComponent(date)}`),
  inviteUpworkTeamMember: (body: { email: string; targetOrganizationId: string; landingUrl: string }) =>
    request<{
      succeeded: { id: string; token: string | null }[];
      failed: { code: string | null; message: string | null; invitation: { username: string | null } | null }[];
    }>("/upwork-api/agency-tools/invite-to-team", { method: "POST", body: JSON.stringify(body) }),
  // Freelancer Profiles (spec Module H).
  getUpworkApiFreelancerProfiles: () =>
    request<{
      totalCount: number;
      profiles: {
        id: string;
        freelancerUserId: string;
        freelancerName: string | null;
        topRatedStatus: string | null;
        totalEarnings: number | null;
        totalJobs: number | null;
        totalFeedback: number | null;
        lastWorkedOn: string | null;
        skills: string[];
      }[];
    }>("/upwork-api/freelancer-profiles"),
  // Marketplace Job Postings + Job Details (spec Modules G + S).
  getUpworkApiMarketplaceJobs: (q?: string, after?: string, first?: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (after) params.set("after", after);
    if (first) params.set("first", String(first));
    const qs = params.toString();
    return request<{
      totalCount: number | null;
      dataScope: string;
      pageInfo: { endCursor: string | null; hasNextPage: boolean };
      jobs: UpworkApiMarketplaceJob[];
    }>(`/upwork-api/marketplace-jobs${qs ? `?${qs}` : ""}`);
  },
  getUpworkApiMarketplaceJobClientInsights: (jobId: string) =>
    request<
      | { available: false }
      | {
          available: true;
          avgHourlyRate: string | null;
          totalAssignments: number | null;
          activeAssignments: number | null;
          totalJobsWithHires: number | null;
          hiredInPast: boolean | null;
          feedbackCount: number | null;
          score: number | null;
          jobsFilled: number | null;
          jobsOpen: number | null;
          jobsPosted: number | null;
          projectType: string | null;
          talentType: string | null;
          preferredCountries: string[];
          minHoursPerWeek: number | null;
          minJobSuccessScore: number | null;
          shouldHavePortfolio: boolean;
          risingTalent: boolean;
          workHistoryCounts: { ongoingHourly: number; ongoingFixed: number; completedHourly: number; completedFixed: number; other: number };
          workHistorySampleSize: number;
        }
    >(`/upwork-api/marketplace-jobs/${jobId}/client-insights`),
  // Job Market Analytics (Part: Job Market Analytics, 2026-12-01, explicit
  // user request) — historical trend analysis over every synced Upwork
  // marketplace job posting, distinct from the live on-demand search above.
  // Filters extended to a full hour/day/week/month/quarter/6-months/year/
  // custom range (Part: Job Market Analytics filters, 2026-12-02, explicit
  // user request — "each and every filter should be needed in the
  // module") — every endpoint here shares the same {range, from, to} shape
  // via marketJobsRangeQS so the one filter bar on the page drives all
  // three consistently.
  getMarketJobsOverview: (filter?: MarketJobsRangeFilter) =>
    request<{
      rangeFrom: string;
      rangeTo: string;
      totalPostingsInWindow: number;
      totalPostingsAllTime: number;
      hourlyCount: number;
      fixedCount: number;
      avgApplicants: number | null;
      enterpriseCount: number;
      byWeek: { week: string; count: number }[];
      byMonth: { month: string; count: number }[];
      byHourUtc: { hour: number; count: number }[];
      byWeekday: { weekday: string; count: number }[];
      topCategories: { label: string; count: number }[];
      topSubcategories: { label: string; count: number }[];
      topSkills: { label: string; count: number }[];
      byExperienceLevel: { label: string; count: number }[];
      byPricingType: { label: string; count: number }[];
      topClientCountries: { label: string; count: number }[];
    }>(`/upwork-api/market-jobs/overview${marketJobsRangeQS(filter)}`, { headers: jobMarketUnlockHeaders() }),
  // Keyword/skill research across every real category & subcategory (Part:
  // all-categories keyword research rebuild, 2026-12-08) -- reads a
  // precomputed daily snapshot (regenerated at 12pm PKT), not a live query;
  // see KeywordResearchSnapshot's own docblock. Only the 4 cached range
  // keys are valid here, not the full MarketJobsRangeName set the rest of
  // this module's endpoints take.
  getMarketJobsKeywordResearch: (range?: KeywordResearchRangeKey) =>
    request<KeywordResearchSnapshot>(
      `/upwork-api/market-jobs/keyword-research${range ? `?range=${range}` : ""}`,
      { headers: jobMarketUnlockHeaders() },
    ),
  // Manual "Refresh now" -- forces an immediate recompute of one range's
  // snapshot without waiting for the next daily tick.
  refreshMarketJobsKeywordResearch: (range?: KeywordResearchRangeKey) =>
    request<KeywordResearchSnapshot>(
      `/upwork-api/market-jobs/keyword-research/refresh${range ? `?range=${range}` : ""}`,
      { method: "POST", headers: jobMarketUnlockHeaders() },
    ),
  // History module (Part: keyword research history, 2026-12-08, explicit
  // user request -- "create a module in which i can see the history as
  // well," asked right after learning the main snapshot overwrites in
  // place). List is lightweight (no full report per entry); open one
  // entry's full report via getMarketJobsKeywordResearchHistoryEntry.
  getMarketJobsKeywordResearchHistory: (range: KeywordResearchRangeKey, limit?: number) => {
    const params = new URLSearchParams({ range });
    if (limit) params.set("limit", String(limit));
    return request<KeywordResearchHistoryEntry[]>(
      `/upwork-api/market-jobs/keyword-research/history?${params.toString()}`,
      { headers: jobMarketUnlockHeaders() },
    );
  },
  getMarketJobsKeywordResearchHistoryEntry: (id: string) =>
    request<KeywordResearchSnapshot>(
      `/upwork-api/market-jobs/keyword-research/history/${id}`,
      { headers: jobMarketUnlockHeaders() },
    ),
  // The conclusion across stored history (Part: history conclusion,
  // 2026-12-08) -- what held up over time vs. what was a one-day blip,
  // which no single snapshot can show.
  getMarketJobsKeywordResearchHistoryInsights: (range: KeywordResearchRangeKey) =>
    request<KeywordResearchHistoryInsights>(
      `/upwork-api/market-jobs/keyword-research/history/insights?range=${range}`,
      { headers: jobMarketUnlockHeaders() },
    ),
  getMarketJobsRecent: (filter?: MarketJobsRangeFilter, limit?: number) =>
    request<
      {
        id: string;
        upworkJobId: string;
        title: string;
        category: string | null;
        subcategory: string | null;
        skills: string[];
        experienceLevel: string | null;
        pricingType: string;
        fixedAmountRaw: string | null;
        hourlyBudgetMinRaw: string | null;
        hourlyBudgetMaxRaw: string | null;
        totalApplicants: number | null;
        clientCountry: string | null;
        publishedDateTime: string;
      }[]
    >(`/upwork-api/market-jobs/recent${marketJobsRangeQS(filter, limit)}`, { headers: jobMarketUnlockHeaders() }),
  // Job Market Analytics password gate (Part: access lockdown, 2026-12-02).
  getJobMarketPasswordStatus: () => request<{ isSet: boolean }>("/upwork-api/market-jobs/password-status"),
  setJobMarketPassword: (password: string) =>
    request<{ isSet: boolean }>("/upwork-api/market-jobs/password", { method: "PATCH", body: JSON.stringify({ password }) }),
  clearJobMarketPassword: () => request<{ isSet: boolean }>("/upwork-api/market-jobs/password", { method: "DELETE" }),
  unlockJobMarket: (password: string) =>
    request<{ token: string; expiresIn: string }>("/upwork-api/market-jobs/unlock", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  // Job Search (Part: Job Search filter overhaul, 2026-12-02) — real
  // server-side filtering + pagination over the synced marketplace-job
  // table, replacing the old live-search-page's client-side-only filtering
  // (see MarketJobsSearchQuery's own fields for what each one does).
  // `category` (Part: category-scoped subcategories, 2026-12-02) narrows
  // just the subcategories list server-side to the given category(ies) --
  // every other facet stays unscoped. Omit/empty to get the full
  // unscoped subcategory list (e.g. before any category is picked).
  getMarketJobsSearchFacets: (category?: string[]) => {
    const params = new URLSearchParams();
    (category ?? []).forEach((c) => params.append("category", c));
    const qs = params.toString();
    return request<{
      categories: { value: string; count: number }[];
      subcategories: { value: string; count: number }[];
      experienceLevels: { value: string; count: number }[];
      durations: { value: string; count: number }[];
      engagements: { value: string; count: number }[];
      countries: { value: string; count: number }[];
      skills: { value: string; label: string; count: number }[];
      priceBounds: { min: number; max: number };
    }>(`/upwork-api/market-jobs/search-facets${qs ? `?${qs}` : ""}`);
  },
  searchMarketJobs: (query: MarketJobsSearchQuery) => {
    const params = new URLSearchParams();
    const push = (key: string, value: string | number | boolean | undefined) => {
      if (value === undefined || value === "") return;
      params.append(key, String(value));
    };
    push("q", query.q);
    (query.category ?? []).forEach((v) => params.append("category", v));
    (query.subcategory ?? []).forEach((v) => params.append("subcategory", v));
    (query.experienceLevel ?? []).forEach((v) => params.append("experienceLevel", v));
    (query.duration ?? []).forEach((v) => params.append("duration", v));
    (query.engagement ?? []).forEach((v) => params.append("engagement", v));
    (query.country ?? []).forEach((v) => params.append("country", v));
    (query.skills ?? []).forEach((v) => params.append("skills", v));
    push("pricingType", query.pricingType);
    push("priceMin", query.priceMin);
    push("priceMax", query.priceMax);
    push("postedWithinHours", query.postedWithinHours);
    push("postedAfter", query.postedAfter);
    push("postedBefore", query.postedBefore);
    push("paymentVerifiedOnly", query.paymentVerifiedOnly);
    push("enterpriseOnly", query.enterpriseOnly);
    push("minClientHires", query.minClientHires);
    push("maxApplicants", query.maxApplicants);
    push("sortBy", query.sortBy);
    push("page", query.page);
    push("pageSize", query.pageSize);
    return request<{
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
      jobs: UpworkApiMarketplaceJob[];
    }>(`/upwork-api/market-jobs/search?${params.toString()}`);
  },
  // Ontology & Reference Data (spec Module F).
  getUpworkApiOntology: () =>
    request<{
      categories: { id: string; preferredLabel: string }[];
      skills: { id: string; ontologyId: string; preferredLabel: string; definition: string | null }[];
      cachedAt: string;
    }>("/upwork-api/ontology"),
  // Contract Proposals (spec Module L), read-only.
  getUpworkApiContractProposals: (page = 1) =>
    request<{
      totalCount: number;
      page: number;
      contracts: { id: string; referenceContractRid: string | null; createdDate: string | null; jobTitle: string | null; clientName: string | null }[];
    }>(`/upwork-api/contract-proposals?page=${page}`),
  // Submit Proposals to Jobs (spec Module Q) -- real mutation, real
  // Connects spend. Requires confirmed: true after explicit user review.
  submitUpworkApiProposal: (input: {
    confirmed: boolean;
    selectedContractorId: string;
    oDeskUserID: string;
    jobReference: string;
    chargedAmount: number;
    coverLetter: string;
    occupationId?: string;
    estimatedDuration?: number;
    questions?: { question: string; answer: string }[];
    attachments?: string[];
  }) =>
    request<{ newProposalId: string | null; status: string | null; error: string | null }>("/upwork-api/submit-proposal", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  // Agency Overview (Part: Upwork API integration — Agency Overview
  // domain, 2026-10-23) -- pure composition of already-verified domain
  // services, adds no new Upwork API calls of its own.
  getUpworkApiAgencyOverview: () =>
    request<{
      connected: boolean;
      status: string;
      organizationName?: string | null;
      lastSyncAt?: string | null;
      lastSyncError?: string | null;
      agencyFlag?: { client: boolean; vendor: boolean; agency: boolean; individual: boolean } | null;
      connects?: { balance?: number; unavailable?: boolean; reason?: string };
      proposals?: { totalCount?: number; unavailable?: boolean; reason?: string };
      invites?: { totalCount?: number; unavailable?: boolean; reason?: string };
      transactions?: { totalCount?: number; unavailable?: boolean; reason?: string };
      workHistory?: { totalCount?: number; freelancerCount?: number; unavailable?: boolean; reason?: string };
      freelancerProfiles?: { totalCount?: number; unavailable?: boolean; reason?: string };
      rooms?: { totalCount?: number; totalUnread?: number; unavailable?: boolean; reason?: string };
      contracts?: { unavailable: boolean; reason: string };
      offers?: { unavailable: boolean; reason: string };
      timesheets?: { unavailable: boolean; reason: string };
      snapshots?: { unavailable: boolean; reason: string };
      activity?: { unavailable: boolean; reason: string };
      clientProposals?: { unavailable: boolean; reason: string };
    }>("/upwork-api/agency-overview"),
  // Rooms & Messages (Part: Upwork API integration — Rooms & Messages
  // domain, 2026-10-23) -- read-only, no send-message capability.
  getUpworkApiRooms: () =>
    request<{
      totalCount: number;
      totalUnread: number;
      rooms: {
        id: string;
        roomName: string | null;
        roomType: string | null;
        numUsers: number | null;
        numUnread: number | null;
        latestMessage: string | null;
        latestMessageAt: string | null;
        latestMessageFrom: string | null;
      }[];
    }>("/upwork-api/rooms"),
  resyncUpworkApiRooms: () => request<{ resynced: boolean }>("/upwork-api/rooms/resync", { method: "POST" }),
  getUpworkApiRoomMessages: (roomId: string) =>
    request<{
      roomId: string;
      roomName: string | null;
      messages: { id: string; message: string | null; senderName: string | null; senderIsAgency: boolean; createdAt: string }[];
    }>(`/upwork-api/rooms/${roomId}/messages`),
  markUpworkApiRoomRead: (roomId: string) => request<{ read: boolean }>(`/upwork-api/rooms/${roomId}/mark-read`, { method: "POST" }),
  markUpworkApiDelayedResponseHandled: (roomId: string) =>
    request<{ responded: boolean }>(`/upwork-api/rooms/${roomId}/mark-responded`, { method: "POST" }),
  getUpworkApiDelayedResponses: () =>
    request<{
      totalCount: number;
      counts: { GRAPHICS: number; TECH: number; UNASSIGNED: number };
      rooms: {
        id: string;
        roomName: string | null;
        roomType: string | null;
        numUsers: number | null;
        numUnread: number | null;
        latestMessage: string | null;
        latestMessageAt: string | null;
        latestMessageFrom: string | null;
        minutesPending: number | null;
        groups: ("GRAPHICS" | "TECH")[];
      }[];
    }>("/upwork-api/rooms-delayed"),
  // Connects usage (Part: Upwork API integration — Connects usage domain,
  // 2026-10-22) — the first of the 7 data domains backed by real synced
  // data instead of a "not live yet" error.
  getUpworkApiConnectsUsage: () =>
    request<{
      current: { connectsBalance: number; rolloverBalance: number; connectsBalanceFree: number; connectsBalancePaid: number; capturedAt: string } | null;
      history: { capturedAt: string; connectsBalance: number }[];
      categoryBreakdown: { trendDays: number; bidding: number; invites: number; other: number };
      recentTransactions: {
        id: string;
        occurredAt: string;
        transactionType: "CREDIT" | "DEBIT" | "REFUND_CREDIT";
        reason: string | null;
        amountDisplay: string;
        jobId: string | null;
        jobTitle: string | null;
      }[];
    }>("/upwork-api/connects-usage"),
  // Bidding/proposals (Part: Upwork API integration — Bidding/proposals
  // domain, 2026-10-22) — second of the 7 data domains backed by real
  // synced data.
  getUpworkApiProposals: () =>
    request<{
      countByStatus: Record<string, number>;
      totalCount: number;
      recent: {
        id: string;
        jobTitle: string | null;
        freelancerName: string | null;
        status: string;
        statusReason: string | null;
        chargeRateDisplay: string | null;
        viewedByClient: boolean | null;
        upworkCreatedAt: string | null;
        upworkModifiedAt: string | null;
      }[];
    }>("/upwork-api/proposals"),
  // Invites (Part: Upwork API integration — Invites domain, 2026-10-22) —
  // deliberately a SEPARATE endpoint/dataset from proposals above, per
  // explicit user requirement ("I want them separate, bids and invites
  // separately").
  getUpworkApiInvites: () =>
    request<{
      countByStatus: Record<string, number>;
      totalCount: number;
      recent: {
        id: string;
        context: "Freelancer" | "Agency" | null;
        jobTitle: string | null;
        clientName: string | null;
        freelancerName: string | null;
        status: string | null;
        invitationLetter: string | null;
        acceptanceDuration: string | null;
        upfrontPaymentPct: number | null;
        upworkCreatedAt: string | null;
        upworkModifiedAt: string | null;
      }[];
    }>("/upwork-api/invites"),

  // ---- Upwork Proposal Writing (gated by upworkProposalWritingAccess module flag) ----
  generateUpworkCoverLetter: (
    jobUrl: string,
    manual?: {
      manualTitle?: string;
      manualDescription?: string;
      manualBudget?: string;
      manualClientCountry?: string;
      manualClientTotalSpent?: string;
      manualPostedMinutesAgo?: number;
      knownClientName?: string;
    },
    extractedJob?: {
      title?: string;
      description?: string;
      postedAt?: string;
      facts?: Record<string, string>;
      client?: Record<string, string>;
      skills?: string[];
    },
  ) =>
    request("/upwork-proposal-writing/generate", {
      method: "POST",
      body: JSON.stringify({ jobUrl, ...manual, ...(extractedJob ? { extractedJob } : {}) }),
    }),
  getUpworkProposalWritingDrafts: () => request("/upwork-proposal-writing/drafts"),
  getUpworkProposalWritingSettings: () => request("/upwork-proposal-writing/settings"),
  updateUpworkProposalWritingSettings: (body: {
    agencyBackground?: string;
    instructions?: string;
    technicalWordLimit?: number;
    nonTechnicalWordLimit?: number;
    excludedCountries?: string[];
    newClientWindowMonths?: number;
    minHiresPerYear?: number;
  }) => request("/upwork-proposal-writing/settings", { method: "PUT", body: JSON.stringify(body) }),
  getUpworkFreelancerProfiles: () => request("/upwork-proposal-writing/freelancer-profiles"),
  createUpworkFreelancerProfile: (body: { name: string; niche: string; group?: "GRAPHICS" | "TECH" }) =>
    request("/upwork-proposal-writing/freelancer-profiles", { method: "POST", body: JSON.stringify(body) }),
  updateUpworkFreelancerProfile: (id: string, body: { name?: string; niche?: string; active?: boolean; group?: "GRAPHICS" | "TECH" | null }) =>
    request(`/upwork-proposal-writing/freelancer-profiles/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteUpworkFreelancerProfile: (id: string) =>
    request(`/upwork-proposal-writing/freelancer-profiles/${id}`, { method: "DELETE" }),
  getUpworkDiscoveredJobs: () => request("/upwork-proposal-writing/discovered-jobs"),
  ingestUpworkDiscoveredJobs: (jobs: unknown[]) =>
    request("/upwork-proposal-writing/discovered-jobs/ingest", { method: "POST", body: JSON.stringify({ jobs }) }),

  // ---- Invite Proposal Writing (same upworkProposalWritingAccess flag) ----
  generateUpworkInviteCoverLetter: (inviteText: string, knownClientName?: string) =>
    request("/upwork-proposal-writing/generate-invite", {
      method: "POST",
      body: JSON.stringify({ inviteText, knownClientName: knownClientName || undefined }),
    }),
  getUpworkInviteProposalDrafts: () => request("/upwork-proposal-writing/invite-drafts"),

  // ---- LinkedIn Outreach (Part: LinkedIn Outreach, shared-session shift
  // handoff — multi-account 2026-10-30) ----
  // Live mouse/keyboard control itself goes over the socket
  // (`linkedinSession.input`, see lib/realtime.ts), not through here.
  listLinkedinOutreachAccounts: () => request("/linkedin-outreach/accounts"),
  addLinkedinOutreachAccount: (label: string) =>
    request("/linkedin-outreach/accounts", { method: "POST", body: JSON.stringify({ label }) }),
  removeLinkedinOutreachAccount: (accountId: string) =>
    request(`/linkedin-outreach/accounts/${accountId}`, { method: "DELETE" }),
  claimLinkedinOutreachSession: (accountId: string) =>
    request(`/linkedin-outreach/accounts/${accountId}/claim`, { method: "POST" }),
  takeoverLinkedinOutreachSession: (accountId: string) =>
    request(`/linkedin-outreach/accounts/${accountId}/takeover`, { method: "POST" }),
  releaseLinkedinOutreachSession: (accountId: string) =>
    request(`/linkedin-outreach/accounts/${accountId}/release`, { method: "POST" }),
  logoutLinkedinOutreachSession: (accountId: string) =>
    request(`/linkedin-outreach/accounts/${accountId}/logout`, { method: "POST" }),

  // ---- Dashboard Center (Part: Dashboard Center, 2026-09-30) ----
  getDashboardOverview: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/overview?${new URLSearchParams(params).toString()}`),
  getDashboardLeadsKpis: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/leads/kpis?${new URLSearchParams(params).toString()}`),
  getDashboardLeadsSources: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/leads/source-breakdown?${new URLSearchParams(params).toString()}`),
  getDashboardLeadsNiches: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/leads/niche-breakdown?${new URLSearchParams(params).toString()}`),
  getDashboardLeadsAudit: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/leads/audit?${new URLSearchParams(params).toString()}`),

  getDashboardEmailKpis: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/email/kpis?${new URLSearchParams(params).toString()}`),
  getDashboardEmailQueue: () => request("/dashboard-center/email/queue"),
  getDashboardEmailSessions: () => request("/dashboard-center/email/sessions"),
  getDashboardEmailStageFunnel: () => request("/dashboard-center/email/stage-funnel"),
  getDashboardEmailTimeseries: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/email/timeseries?${new URLSearchParams(params).toString()}`),

  getDashboardInboxAccounts: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/inbox/accounts?${new URLSearchParams(params).toString()}`),
  getDashboardInboxVolume: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/inbox/volume?${new URLSearchParams(params).toString()}`),
  getDashboardInboxLeadsFromEmail: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/inbox/leads-from-email?${new URLSearchParams(params).toString()}`),

  getDashboardSocialKpis: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/social/kpis?${new URLSearchParams(params).toString()}`),
  getDashboardSocialPlatforms: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/social/platforms?${new URLSearchParams(params).toString()}`),
  getDashboardSocialTeam: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/social/team?${new URLSearchParams(params).toString()}`),

  getDashboardUpworkKpis: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/upwork/kpis?${new URLSearchParams(params).toString()}`),
  getDashboardUpworkMonthly: () => request("/dashboard-center/upwork/monthly"),
  getDashboardUpworkSubmitters: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/upwork/submitters?${new URLSearchParams(params).toString()}`),
  getDashboardUpworkConnectPurchases: () => request("/dashboard-center/upwork/connect-purchases"),
  getDashboardConnectsOverview: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/connects/overview?${new URLSearchParams(params).toString()}`),
  getDashboardConnectsDailyTrend: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/connects/daily-trend?${new URLSearchParams(params).toString()}`),
  getDashboardConnectsTransactions: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/connects/transactions?${new URLSearchParams(params).toString()}`),
  createDashboardUpworkConnectPurchase: (body: { purchasedAt: string; connectsAmount: number; totalCost: number; currency?: string; notes?: string }) =>
    request("/dashboard-center/upwork/connect-purchases", { method: "POST", body: JSON.stringify(body) }),
  deleteDashboardUpworkConnectPurchase: (id: string) =>
    request(`/dashboard-center/upwork/connect-purchases/${id}`, { method: "DELETE" }),
  importDashboardUpworkConnectPurchases: (csv: string) =>
    request("/dashboard-center/upwork/connect-purchases/import", { method: "POST", body: JSON.stringify({ csv }) }) as Promise<{
      rowsInFile: number;
      connectRowsFound: number;
      imported: number;
      alreadyImported: number;
      skipped: { row: number; reason: string }[];
    }>,

  getDashboardPipelineFunnel: () => request("/dashboard-center/pipeline/funnel"),
  getDashboardPipelineStageTiming: () => request("/dashboard-center/pipeline/stage-timing"),
  getDashboardPipelineAging: () => request("/dashboard-center/pipeline/aging"),

  getDashboardTeamPerformance: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/team/performance?${new URLSearchParams(params).toString()}`),

  getDashboardActivity: (params: Record<string, string> = {}) =>
    request(`/dashboard-center/activity?${new URLSearchParams(params).toString()}`),

  getDashboardBenchmarks: () => request("/dashboard-center/benchmarks"),
  setDashboardBenchmark: (metricKey: string, targetValue: number) =>
    request("/dashboard-center/benchmarks", { method: "POST", body: JSON.stringify({ metricKey, targetValue }) }),
  deleteDashboardBenchmark: (metricKey: string) =>
    request(`/dashboard-center/benchmarks/${encodeURIComponent(metricKey)}`, { method: "DELETE" }),
};
