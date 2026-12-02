"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api, MarketJobsSearchQuery, UpworkApiMarketplaceJob } from "../lib/api-client";
import { SectionCard, KpiStrip, StatTile } from "./chart-kit";
import { Modal } from "./ui/modal";
import { Checkbox } from "./ui/checkbox";
import { RangeSlider } from "./ui/range-slider";
import { UpworkAgencyConnectionGate, UpworkConnectionStatus } from "./upwork-agency-connection-gate";
import { InitialsAvatar } from "./avatar";
import { RecordRow } from "./record-list";

type MarketplaceJob = UpworkApiMarketplaceJob;

interface ClientInsights {
  available: boolean;
  avgHourlyRate?: string | null;
  totalAssignments?: number | null;
  activeAssignments?: number | null;
  totalJobsWithHires?: number | null;
  hiredInPast?: boolean | null;
  feedbackCount?: number | null;
  score?: number | null;
  jobsFilled?: number | null;
  jobsOpen?: number | null;
  jobsPosted?: number | null;
  projectType?: string | null;
  talentType?: string | null;
  preferredCountries?: string[];
  minHoursPerWeek?: number | null;
  minJobSuccessScore?: number | null;
  shouldHavePortfolio?: boolean;
  risingTalent?: boolean;
  workHistoryCounts?: { ongoingHourly: number; ongoingFixed: number; completedHourly: number; completedFixed: number; other: number };
  workHistorySampleSize?: number;
}

interface FreelancerProfile {
  id: string;
  name: string;
  niche: string;
  active: boolean;
}

const JUST_POSTED_WINDOW_MIN = 60;
/** Confirmed against real production niches (Part: profile-matching fix,
 *  2026-10-23, explicit bug report — a web-dev job was suggested to a
 *  graphic designer). Freelancer niches are written as taglines
 *  ("Senior Graphic Designer | Canva, Photoshop & Visual Branding
 *  Expert"), and "expert"/"specialist"/"senior"/"professional"/
 *  "experienced" show up as filler in most of them regardless of actual
 *  trade — 5 of the 18 real profiles in this org contain "expert" alone.
 *  Job titles use the exact same filler words just as often, so without
 *  stripping them a web-dev job can out-score the correct web developer
 *  by coincidentally matching a designer's leftover "senior"/"expert"
 *  instead of anything specialty-specific. */
const STOPWORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "development",
  "design",
  "services",
  "expert",
  "specialist",
  "senior",
  "professional",
  "experienced",
]);
const PAGE_SIZE_OPTIONS = [15, 25, 50, 100];
const POSTED_WITHIN_OPTIONS: { value: string; label: string; hours?: number }[] = [
  { value: "any", label: "Any time" },
  { value: "1", label: "Last hour", hours: 1 },
  { value: "24", label: "Last 24 hours", hours: 24 },
  { value: "72", label: "Last 3 days", hours: 72 },
  { value: "168", label: "Last 7 days", hours: 168 },
  { value: "720", label: "Last 30 days", hours: 720 },
  { value: "custom", label: "Custom range" },
];
const SORT_OPTIONS: { value: NonNullable<MarketJobsSearchQuery["sortBy"]>; label: string }[] = [
  { value: "NEWEST", label: "Newest first" },
  { value: "OLDEST", label: "Oldest first" },
  { value: "BUDGET_HIGH", label: "Budget: high to low" },
  { value: "BUDGET_LOW", label: "Budget: low to high" },
  { value: "APPLICANTS_LOW", label: "Fewest proposals" },
  { value: "APPLICANTS_HIGH", label: "Most proposals" },
];

function minutesAgo(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 60000;
}

function timeAgoLabel(iso: string): string {
  const m = minutesAgo(iso);
  if (m < 1) return "just now";
  if (m < 60) return `${Math.floor(m)}m ago`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function jobHaystack(job: MarketplaceJob): string {
  return [job.title, job.category ?? "", job.subcategory ?? "", ...job.skills.map((s) => s.prettyName)].join(" ").toLowerCase();
}

function nicheWordList(niche: string): string[] {
  return niche.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/** Group jobs by which freelancer profile they're recommended for (Part:
 *  Marketplace Jobs grouping, 2026-10-23) -- applied to whatever single page
 *  of results is currently loaded, same as before; this is a convenience
 *  secondary grouping, not part of the real server-side filter/pagination
 *  (see MarketJobsSearchQuery for that). */
function categorizeByProfile(jobs: MarketplaceJob[], profiles: FreelancerProfile[]): { label: string; jobs: MarketplaceJob[] }[] {
  if (profiles.length === 0) return [{ label: "Jobs", jobs }];

  const buckets = new Map<string, MarketplaceJob[]>();
  for (const p of profiles) buckets.set(p.id, []);
  buckets.set("other", []);

  for (const job of jobs) {
    const match = matchProfile(job, profiles);
    buckets.get(match ? match.profile.id : "other")!.push(job);
  }

  return [
    ...profiles.map((p) => ({ label: `Jobs for ${p.name}`, jobs: buckets.get(p.id)! })),
    { label: "Other", jobs: buckets.get("other")! },
  ].filter((g) => g.jobs.length > 0);
}

/** Upwork's real public job-posting URL (Part: "copy job link" fix,
 *  2026-10-23) -- `ciphertext` can be null for a row synced before that
 *  column existed (Part: Job Search filter overhaul, 2026-12-02); callers
 *  must check for that rather than building a broken link. */
function jobUrl(job: MarketplaceJob): string | null {
  return job.ciphertext ? `https://www.upwork.com/jobs/${job.ciphertext}` : null;
}

const PROPOSAL_PREFILL_KEY = "outly-marketplace-job-prefill";

function buildExtractedJobPayload(job: MarketplaceJob) {
  const facts: Record<string, string> = {};
  if (job.budgetDisplay) facts["Budget"] = job.budgetDisplay;
  if (job.experienceLevel) facts["Experience Level"] = job.experienceLevel;
  if (job.durationLabel) facts["Project Length"] = job.durationLabel;
  if (job.engagement) facts["Hours"] = job.engagement;

  const client: Record<string, string> = {};
  if (job.client.country) client["Country"] = job.client.country;
  if (job.client.totalSpentDisplay) client["Total spent"] = job.client.totalSpentDisplay;
  if (job.client.totalHires != null) client["Hires"] = String(job.client.totalHires);
  if (job.client.verificationStatus) client["Payment method"] = job.client.verificationStatus === "VERIFIED" ? "Verified" : job.client.verificationStatus;

  return {
    title: job.title,
    description: job.description,
    postedAt: job.publishedDateTime,
    facts,
    client,
    skills: job.skills.map((s) => s.prettyName),
  };
}

function matchProfile(job: MarketplaceJob, profiles: FreelancerProfile[]): { profile: FreelancerProfile; matchedWords: string[] } | null {
  const haystack = jobHaystack(job);
  let best: { profile: FreelancerProfile; score: number; matchedWords: string[] } | null = null;
  for (const profile of profiles) {
    const words = nicheWordList(profile.niche);
    if (words.length === 0) continue;
    const matchedWords = words.filter((w) => haystack.includes(w));
    if (matchedWords.length === 0) continue;
    const score = matchedWords.length / words.length;
    if (!best || score > best.score || (score === best.score && matchedWords.length > best.matchedWords.length)) {
      best = { profile, score, matchedWords };
    }
  }
  return best ? { profile: best.profile, matchedWords: best.matchedWords } : null;
}

function Badge({ children, tone }: { children: React.ReactNode; tone?: "accent" | "good" | "bad" | "neutral" }) {
  const cls =
    tone === "accent"
      ? "bg-accent/15 text-accent"
      : tone === "good"
        ? "bg-good/15 text-good"
        : tone === "bad"
          ? "bg-bad/15 text-bad"
          : "bg-ink/8 text-ink/60";
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${cls}`}>{children}</span>;
}

function JobRow({ job, profiles, onOpen }: { job: MarketplaceJob; profiles: FreelancerProfile[]; onOpen: () => void }) {
  const justPosted = minutesAgo(job.publishedDateTime) <= JUST_POSTED_WINDOW_MIN;
  const match = matchProfile(job, profiles);
  return (
    <RecordRow
      onClick={onOpen}
      unread={justPosted}
      avatar={<InitialsAvatar seed={job.id} label={job.title} sizeClass="h-9 w-9 text-xs" />}
      primary={job.title}
      timestamp={timeAgoLabel(job.publishedDateTime)}
      timestampUnread={justPosted}
      tertiary={job.description}
      footer={
        <div className="flex min-w-0 flex-col gap-1.5">
          {job.skills.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {job.skills.slice(0, 4).map((s) => (
                <span key={s.name} className="max-w-[160px] truncate rounded-full bg-ink/8 px-2 py-0.5 text-[10px] text-ink/55">
                  {s.prettyName}
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge>Upwork</Badge>
            {justPosted && <Badge tone="accent">New</Badge>}
            {match && <Badge tone="good">Apply as {match.profile.name}</Badge>}
            <Badge>{job.jobType === "HOURLY" ? "Hourly" : "Fixed price"}</Badge>
            {job.budgetDisplay && <Badge>{job.budgetDisplay}</Badge>}
            {job.experienceLevel && <Badge>{job.experienceLevel}</Badge>}
            {job.client.verificationStatus === "VERIFIED" ? (
              <Badge tone="good">Payment verified</Badge>
            ) : (
              <Badge tone="bad">Payment not verified</Badge>
            )}
            {job.applied && <Badge tone="good">Applied</Badge>}
            <span className="shrink-0 text-[11px] text-ink/40">{job.totalApplicants} applicants</span>
          </div>
        </div>
      }
    />
  );
}

function JobDetail({ job, profiles }: { job: MarketplaceJob; profiles: FreelancerProfile[] }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const match = matchProfile(job, profiles);
  const url = jobUrl(job);

  const insightsQuery = useQuery({
    queryKey: ["upwork-api-marketplace-job-client-insights", job.id],
    queryFn: () => api.getUpworkApiMarketplaceJobClientInsights(job.id) as Promise<ClientInsights>,
  });
  const insights = insightsQuery.data;

  async function copyLink() {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function generateProposal() {
    sessionStorage.setItem(PROPOSAL_PREFILL_KEY, JSON.stringify({ url: url ?? "", job: buildExtractedJobPayload(job) }));
    router.push(`/upwork/proposal-writing?url=${encodeURIComponent(url ?? "")}&fromMarketplace=1`);
  }

  return (
    <div className="flex min-w-0 flex-col gap-5 text-sm">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={generateProposal}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
        >
          Generate Proposal
        </button>
        <button
          type="button"
          onClick={copyLink}
          disabled={!url}
          className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-ink/70 transition-colors hover:bg-ink/5 disabled:opacity-40"
        >
          {copied ? "Link copied" : "Copy job link"}
        </button>
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-ink/70 transition-colors hover:bg-ink/5"
          >
            Open in Upwork ↗
          </a>
        ) : (
          <span className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs text-ink/35" title="This posting was synced before Upwork's job link was captured — it'll appear on the next sync.">
            Link unavailable yet
          </span>
        )}
      </div>

      {match && (
        <div className="min-w-0 rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-accent">Recommended profile to apply from</p>
          <p className="mt-1 break-words text-sm font-medium text-ink">{match.profile.name}</p>
          <p className="break-words text-xs text-ink/55">
            Niche: {match.profile.niche} · matched on {match.matchedWords.join(", ")}
          </p>
        </div>
      )}
      {!match && profiles.length > 0 && (
        <p className="text-xs text-ink/45">No freelancer profile&apos;s niche matches this job closely — review manually before applying.</p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge>Upwork</Badge>
        {minutesAgo(job.publishedDateTime) <= JUST_POSTED_WINDOW_MIN && <Badge tone="accent">New</Badge>}
        {job.premium && <Badge>Premium</Badge>}
        {job.enterprise && <Badge>Enterprise</Badge>}
        {job.applied && <Badge tone="good">Applied</Badge>}
        {job.experienceLevel && <Badge>{job.experienceLevel}</Badge>}
        {job.category && <Badge>{job.category}</Badge>}
        {job.subcategory && <Badge>{job.subcategory}</Badge>}
      </div>

      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div className="min-w-0">
          <dt className="text-ink/50">Job type</dt>
          <dd className="break-words font-medium text-ink">{job.jobType === "HOURLY" ? "Hourly" : "Fixed price"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Budget</dt>
          <dd className="break-words font-medium text-ink">
            {job.jobType === "FIXED"
              ? job.fixedAmount ?? "—"
              : job.hourlyBudgetMin || job.hourlyBudgetMax
                ? `${job.hourlyBudgetMin ?? "?"}–${job.hourlyBudgetMax ?? "?"}/hr`
                : job.weeklyBudget
                  ? `${job.weeklyBudget}/week`
                  : "Not provided"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Duration</dt>
          <dd className="break-words font-medium text-ink">{job.durationLabel ?? "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Engagement</dt>
          <dd className="break-words font-medium text-ink">{job.engagement ?? "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Freelancers to hire</dt>
          <dd className="break-words font-medium text-ink">{job.freelancersToHire}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Applicants</dt>
          <dd className="break-words font-medium text-ink">{job.totalApplicants}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-ink/50">Posted</dt>
          <dd className="break-words font-medium text-ink">{new Date(job.publishedDateTime).toLocaleString()}</dd>
        </div>
        {job.renewedDateTime && (
          <div className="min-w-0">
            <dt className="text-ink/50">Renewed</dt>
            <dd className="break-words font-medium text-ink">{new Date(job.renewedDateTime).toLocaleString()}</dd>
          </div>
        )}
        {job.preferredFreelancerLocation.length > 0 && (
          <div className="col-span-2 min-w-0">
            <dt className="text-ink/50">Preferred location{job.preferredFreelancerLocationMandatory ? " (required)" : ""}</dt>
            <dd className="break-words font-medium text-ink">{job.preferredFreelancerLocation.join(", ")}</dd>
          </div>
        )}
      </dl>

      {job.activity && (
        <div className="min-w-0">
          <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink/55">Activity on this job</h4>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="min-w-0">
              <dt className="text-ink/50">Proposals</dt>
              <dd className="font-medium text-ink">{job.totalApplicants}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink/50">Interviewing</dt>
              <dd className="font-medium text-ink">{job.activity.totalInvitedToInterview}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink/50">Invites sent</dt>
              <dd className="font-medium text-ink">{job.activity.invitesSent}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-ink/50">Unanswered invites</dt>
              <dd className="font-medium text-ink">{job.activity.totalUnansweredInvites}</dd>
            </div>
            {job.activity.avgBidRate && (
              <div className="col-span-2 min-w-0">
                <dt className="text-ink/50">Other freelancers&apos; bids</dt>
                <dd className="break-words font-medium text-ink">
                  {job.activity.minBidRate ?? "?"}–{job.activity.maxBidRate ?? "?"}/hr (avg {job.activity.avgBidRate}/hr)
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}

      {job.skills.length > 0 && (
        <div className="min-w-0">
          <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink/55">Skills</h4>
          <div className="flex flex-wrap gap-1.5">
            {job.skills.map((s) => (
              <span
                key={s.name}
                className={`max-w-full break-words rounded-full px-2.5 py-1 text-xs ${s.highlighted ? "bg-accent/15 text-accent" : "bg-ink/8 text-ink/65"}`}
              >
                {s.prettyName}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="min-w-0">
        <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink/55">Description</h4>
        <p className="whitespace-pre-wrap break-words text-sm text-ink/80">{job.description}</p>
      </div>

      <div className="min-w-0">
        <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink/55">Client</h4>
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div className="min-w-0">
            <dt className="text-ink/50">Payment verification</dt>
            <dd className={`break-words font-medium ${job.client.verificationStatus === "VERIFIED" ? "text-good" : "text-bad"}`}>
              {job.client.verificationStatus === "VERIFIED" ? "Verified" : `Not verified${job.client.verificationStatus ? ` (${job.client.verificationStatus})` : ""}`}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-ink/50">Country</dt>
            <dd className="break-words font-medium text-ink">{job.client.country ?? "—"}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-ink/50">Total hires</dt>
            <dd className="font-medium text-ink">{job.client.totalHires}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-ink/50">Jobs posted</dt>
            <dd className="font-medium text-ink">{job.client.totalPostedJobs}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-ink/50">Reviews</dt>
            <dd className="font-medium text-ink">
              {job.client.totalReviews} ({job.client.totalFeedback ? job.client.totalFeedback.toFixed(2) : "—"}★)
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-ink/50">Total spent</dt>
            <dd className="break-words font-medium text-ink">{job.client.hasFinancialPrivacy ? "Private" : job.client.totalSpentDisplay ?? "—"}</dd>
          </div>
        </dl>
      </div>

      <div className="min-w-0">
        <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink/55">Client insights</h4>
        {insightsQuery.isLoading && <p className="text-xs text-ink/45">Loading…</p>}
        {insights && !insights.available && (
          <p className="text-xs text-ink/45">Not available for this job — Upwork restricts this data for a minority of postings.</p>
        )}
        {insights?.available && (
          <div className="flex min-w-0 flex-col gap-3 text-xs">
            <dl className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <dt className="text-ink/50">Avg. hourly rate paid</dt>
                <dd className="break-words font-medium text-ink">{insights.avgHourlyRate ?? "—"}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink/50">Jobs posted / filled / open</dt>
                <dd className="break-words font-medium text-ink">
                  {insights.jobsPosted ?? "—"} / {insights.jobsFilled ?? "—"} / {insights.jobsOpen ?? "—"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink/50">Hires (lifetime)</dt>
                <dd className="font-medium text-ink">{insights.totalJobsWithHires ?? "—"}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink/50">Feedback score</dt>
                <dd className="font-medium text-ink">
                  {insights.score != null ? insights.score.toFixed(2) : "—"} ({insights.feedbackCount ?? 0} reviews)
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink/50">Project type</dt>
                <dd className="break-words font-medium text-ink">{insights.projectType ?? "—"}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink/50">Talent type</dt>
                <dd className="break-words font-medium text-ink">{insights.talentType === "ANY" ? "Any" : insights.talentType ?? "—"}</dd>
              </div>
              {insights.minHoursPerWeek != null && (
                <div className="min-w-0">
                  <dt className="text-ink/50">Min. hours/week</dt>
                  <dd className="font-medium text-ink">{insights.minHoursPerWeek}</dd>
                </div>
              )}
              {(insights.preferredCountries?.length ?? 0) > 0 && (
                <div className="col-span-2 min-w-0">
                  <dt className="text-ink/50">Preferred countries</dt>
                  <dd className="break-words font-medium text-ink">{insights.preferredCountries!.join(", ")}</dd>
                </div>
              )}
            </dl>

            {insights.workHistoryCounts && (
              <div className="min-w-0">
                <p className="mb-1 text-ink/50">
                  Client&apos;s other jobs, by type and status (from the last {insights.workHistorySampleSize} job
                  {insights.workHistorySampleSize === 1 ? "" : "s"} on record)
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="min-w-0 rounded-md border border-[var(--line)] px-2 py-1.5 text-center">
                    <p className="text-[10px] text-ink/50">Ongoing hourly</p>
                    <p className="font-medium text-ink">{insights.workHistoryCounts.ongoingHourly}</p>
                  </div>
                  <div className="min-w-0 rounded-md border border-[var(--line)] px-2 py-1.5 text-center">
                    <p className="text-[10px] text-ink/50">Ongoing fixed</p>
                    <p className="font-medium text-ink">{insights.workHistoryCounts.ongoingFixed}</p>
                  </div>
                  <div className="min-w-0 rounded-md border border-[var(--line)] px-2 py-1.5 text-center">
                    <p className="text-[10px] text-ink/50">Completed hourly</p>
                    <p className="font-medium text-ink">{insights.workHistoryCounts.completedHourly}</p>
                  </div>
                  <div className="min-w-0 rounded-md border border-[var(--line)] px-2 py-1.5 text-center">
                    <p className="text-[10px] text-ink/50">Completed fixed</p>
                    <p className="font-medium text-ink">{insights.workHistoryCounts.completedFixed}</p>
                  </div>
                </div>
                {insights.workHistoryCounts.other > 0 && (
                  <p className="mt-1 text-[11px] text-ink/40">
                    +{insights.workHistoryCounts.other} more with an unclear status — not counted as ongoing or completed.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <p className="break-words text-[11px] text-ink/40">Record #{job.recordNumber ?? "—"} · Upwork ID {job.id}</p>
    </div>
  );
}

/** Checkbox list used for every multi-select facet (category, subcategory,
 *  experience level, duration, engagement, country, skills). Caps the
 *  visible rows with a "Show more" toggle for long facets (country/skills
 *  can run into the hundreds) rather than dumping an unusable wall of
 *  checkboxes (Part: Job Search filter overhaul, 2026-12-02). Every flex
 *  child here carries `min-w-0` (Part: filter-alignment fix, 2026-12-02,
 *  explicit user report — long option text was breaking the row layout) --
 *  without it, a flex item's default `min-width: auto` refuses to shrink
 *  below its own text's intrinsic width, which silently defeats `truncate`
 *  and pushes the count badge out of the sidebar instead of eliding the
 *  label with an ellipsis. */
function FacetCheckboxList({
  options,
  selected,
  onToggle,
  limit = 8,
}: {
  options: { value: string; label?: string; count: number }[];
  selected: string[];
  onToggle: (value: string) => void;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (options.length === 0) return <p className="text-xs text-ink/40">No data synced yet.</p>;
  const visible = expanded ? options : options.slice(0, limit);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {visible.map((o) => (
        <Checkbox
          key={o.value}
          checked={selected.includes(o.value)}
          onCheckedChange={() => onToggle(o.value)}
          label={
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2 text-xs" title={o.label ?? o.value}>
              <span className="min-w-0 truncate">{o.label ?? o.value}</span>
              <span className="shrink-0 text-ink/40">{o.count}</span>
            </span>
          }
        />
      ))}
      {options.length > limit && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="self-start text-[11px] text-accent hover:underline">
          {expanded ? "Show less" : `Show ${options.length - limit} more`}
        </button>
      )}
    </div>
  );
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 border-b border-[var(--line)] py-4 first:pt-0 last:border-0">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink/55">{title}</h4>
      {children}
    </div>
  );
}

function toggleInArray(arr: string[], value: string): string[] {
  return arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value];
}

export interface MarketplaceJobsBrowserProps {
  /** Locks the search to enterprise-only postings and hides the now-redundant
   *  "Enterprise clients only" checkbox (Part: Enterprise Jobs module,
   *  2026-12-02, explicit user request — a separate module that only ever
   *  shows enterprise-level jobs). The underlying data/filters/pagination
   *  are identical to Marketplace Jobs; this is the same browser with one
   *  filter pre-set and locked, not a separate implementation. */
  enterpriseOnlyLocked?: boolean;
  pageTitle: string;
  pageSubtitle: string;
  connectionGateTitle: string;
}

/** Job Search (Part: Job Search filter overhaul, 2026-12-02, explicit user
 *  request — real server-side filtering/pagination over the full synced
 *  marketplace-job table so every matching job is reachable by paging, with
 *  or without filters, not just whatever one page the old live search had
 *  already loaded; a comprehensive Upwork-style filter sidebar, incl. a
 *  free-text custom keyword box and a real price-range slider; same color
 *  tokens/design system as the rest of this app, not Upwork's own branding).
 *  Shared by both /upwork-agency/jobs and /upwork-agency/enterprise-jobs
 *  (Part: Enterprise Jobs module, 2026-12-02) via `enterpriseOnlyLocked`. */
export function MarketplaceJobsBrowser({ enterpriseOnlyLocked, pageTitle, pageSubtitle, connectionGateTitle }: MarketplaceJobsBrowserProps) {
  const statusQuery = useQuery({ queryKey: ["upwork-api-status"], queryFn: () => api.getUpworkApiStatus() as Promise<UpworkConnectionStatus> });
  const connected = Boolean(statusQuery.data?.connected);

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [openJobId, setOpenJobId] = useState<string | null>(null);

  const [category, setCategory] = useState<string[]>([]);
  const [subcategory, setSubcategory] = useState<string[]>([]);
  const [experienceLevel, setExperienceLevel] = useState<string[]>([]);
  const [duration, setDuration] = useState<string[]>([]);
  const [engagement, setEngagement] = useState<string[]>([]);
  const [country, setCountry] = useState<string[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [pricingType, setPricingType] = useState<"ALL" | "HOURLY" | "FIXED">("ALL");
  const [price, setPrice] = useState<{ min: number; max: number } | null>(null);
  const [postedPreset, setPostedPreset] = useState("any");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [paymentVerifiedOnly, setPaymentVerifiedOnly] = useState(true);
  const [enterpriseOnly, setEnterpriseOnly] = useState(Boolean(enterpriseOnlyLocked));
  const [minClientHires, setMinClientHires] = useState("");
  const [maxApplicants, setMaxApplicants] = useState("");
  const [profileFilter, setProfileFilter] = useState("all");
  const [sortBy, setSortBy] = useState<NonNullable<MarketJobsSearchQuery["sortBy"]>>("NEWEST");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const facetsQuery = useQuery({
    queryKey: ["market-jobs-search-facets"],
    queryFn: () => api.getMarketJobsSearchFacets(),
    enabled: connected,
  });

  // Seed the price slider's bounds from the real observed data the first
  // time facets load — not on every refetch, which would stomp whatever the
  // person has already dragged it to.
  useEffect(() => {
    if (facetsQuery.data && price === null) {
      setPrice({ min: facetsQuery.data.priceBounds.min, max: facetsQuery.data.priceBounds.max });
    }
  }, [facetsQuery.data, price]);

  const postedWithinHours = POSTED_WITHIN_OPTIONS.find((o) => o.value === postedPreset)?.hours;
  const bounds = facetsQuery.data?.priceBounds ?? { min: 0, max: 10000 };
  const priceIsNarrowed = price != null && (price.min > bounds.min || price.max < bounds.max);

  const query: MarketJobsSearchQuery = useMemo(
    () => ({
      q: q || undefined,
      category: category.length ? category : undefined,
      subcategory: subcategory.length ? subcategory : undefined,
      experienceLevel: experienceLevel.length ? experienceLevel : undefined,
      duration: duration.length ? duration : undefined,
      engagement: engagement.length ? engagement : undefined,
      country: country.length ? country : undefined,
      skills: skills.length ? skills : undefined,
      pricingType,
      priceMin: priceIsNarrowed ? price!.min : undefined,
      priceMax: priceIsNarrowed ? price!.max : undefined,
      postedWithinHours: postedPreset === "custom" ? undefined : postedWithinHours,
      postedAfter: postedPreset === "custom" && customFrom ? customFrom : undefined,
      postedBefore: postedPreset === "custom" && customTo ? customTo : undefined,
      paymentVerifiedOnly: paymentVerifiedOnly || undefined,
      enterpriseOnly: (enterpriseOnlyLocked || enterpriseOnly) || undefined,
      minClientHires: minClientHires.trim() ? Number(minClientHires) : undefined,
      maxApplicants: maxApplicants.trim() ? Number(maxApplicants) : undefined,
      sortBy,
      page,
      pageSize,
    }),
    [
      q, category, subcategory, experienceLevel, duration, engagement, country, skills, pricingType,
      price, priceIsNarrowed, postedPreset, postedWithinHours, customFrom, customTo, paymentVerifiedOnly,
      enterpriseOnly, enterpriseOnlyLocked, minClientHires, maxApplicants, sortBy, page, pageSize,
    ],
  );

  const jobsQuery = useQuery({
    queryKey: ["market-jobs-search", query],
    queryFn: () => api.searchMarketJobs(query),
    enabled: connected,
    placeholderData: keepPreviousData,
  });
  const result = jobsQuery.data;

  function resetToFirstPage() {
    setPage(1);
  }

  const profilesQuery = useQuery({
    queryKey: ["upwork-freelancer-profiles-for-jobs"],
    queryFn: () => api.getUpworkFreelancerProfiles() as Promise<FreelancerProfile[]>,
    enabled: connected,
    retry: false,
    throwOnError: false,
  });
  const activeProfiles = useMemo(() => (profilesQuery.data ?? []).filter((p) => p.active && p.niche.trim()), [profilesQuery.data]);

  const pageJobs = result?.jobs ?? [];
  const profileFiltered = useMemo(() => {
    if (profileFilter === "all") return pageJobs;
    return pageJobs.filter((j) => {
      const match = matchProfile(j, activeProfiles);
      if (profileFilter === "recommended") return match != null;
      return match?.profile.id === profileFilter;
    });
  }, [pageJobs, profileFilter, activeProfiles]);

  const groups = useMemo(() => categorizeByProfile(profileFiltered, activeProfiles), [profileFiltered, activeProfiles]);
  const appliedCount = pageJobs.filter((j) => j.applied).length;
  const openJob = pageJobs.find((j) => j.id === openJobId) ?? null;

  const hasFilters =
    category.length > 0 ||
    subcategory.length > 0 ||
    experienceLevel.length > 0 ||
    duration.length > 0 ||
    engagement.length > 0 ||
    country.length > 0 ||
    skills.length > 0 ||
    pricingType !== "ALL" ||
    priceIsNarrowed ||
    postedPreset !== "any" ||
    (!enterpriseOnlyLocked && enterpriseOnly) ||
    minClientHires.trim() !== "" ||
    maxApplicants.trim() !== "" ||
    profileFilter !== "all" ||
    !paymentVerifiedOnly;

  function clearFilters() {
    setCategory([]);
    setSubcategory([]);
    setExperienceLevel([]);
    setDuration([]);
    setEngagement([]);
    setCountry([]);
    setSkills([]);
    setPricingType("ALL");
    setPrice(facetsQuery.data ? { min: facetsQuery.data.priceBounds.min, max: facetsQuery.data.priceBounds.max } : null);
    setPostedPreset("any");
    setCustomFrom("");
    setCustomTo("");
    setPaymentVerifiedOnly(true);
    setEnterpriseOnly(Boolean(enterpriseOnlyLocked));
    setMinClientHires("");
    setMaxApplicants("");
    setProfileFilter("all");
    resetToFirstPage();
  }

  if (statusQuery.isLoading) return <p className="text-sm text-ink/55">Loading…</p>;
  if (!connected) return <UpworkAgencyConnectionGate title={connectionGateTitle} />;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">{pageTitle}</h1>
          <p className="mt-1 text-xs text-ink/55">{pageSubtitle}</p>
        </div>
        <a
          href={`https://www.upwork.com/nx/search/jobs/${q ? `?q=${encodeURIComponent(q)}` : ""}`}
          target="_blank"
          rel="noreferrer"
          className="h-9 shrink-0 rounded-md bg-accent px-3.5 text-xs font-medium text-white transition-opacity hover:opacity-90 flex items-center"
        >
          Open in Upwork ↗
        </a>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(search);
          resetToFirstPage();
        }}
      >
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by any custom keyword — title, skill, phrase…"
          className="h-10 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-transparent px-3 text-sm"
        />
        <button type="submit" className="h-10 shrink-0 rounded-md bg-accent px-5 text-sm font-medium text-white transition-opacity hover:opacity-90">
          Search
        </button>
      </form>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr] lg:items-start">
        {/* Upwork-style left filter sidebar (Part: Job Search filter overhaul,
            2026-12-02). Independently scrollable from the results column
            (Part: scroll-isolation fix, 2026-12-02, explicit user report —
            "jobs and the filters have their separate scroll bars so i can
            scroll without affecting the other thing"): `sticky` keeps it
            pinned while the page's own scroll container (apps/web's
            (dashboard)/layout.tsx <main>) moves the results column, and its
            own `max-h`/`overflow-y-auto` give it a second, independent
            scrollbar once the filter list itself is taller than the
            viewport -- scrolling inside one never moves the other. */}
        <aside className="card min-w-0 self-start p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Filters</h3>
            {hasFilters && (
              <button type="button" onClick={clearFilters} className="shrink-0 text-xs text-accent hover:underline">
                Clear all
              </button>
            )}
          </div>

          <FilterSection title="Job type">
            <div className="flex min-w-0 flex-col gap-1.5">
              {(["ALL", "FIXED", "HOURLY"] as const).map((t) => (
                <label key={t} className="flex min-w-0 items-center gap-2 text-xs text-ink/80">
                  <input
                    type="radio"
                    name="pricingType"
                    checked={pricingType === t}
                    onChange={() => {
                      setPricingType(t);
                      resetToFirstPage();
                    }}
                  />
                  <span className="min-w-0 truncate">{t === "ALL" ? "Fixed & hourly" : t === "FIXED" ? "Fixed price" : "Hourly"}</span>
                </label>
              ))}
            </div>
          </FilterSection>

          <FilterSection title="Budget">
            {price && (
              <RangeSlider
                min={bounds.min}
                max={bounds.max}
                valueMin={price.min}
                valueMax={price.max}
                onChange={(v) => {
                  setPrice(v);
                  resetToFirstPage();
                }}
              />
            )}
          </FilterSection>

          <FilterSection title="Posted">
            <div className="flex min-w-0 flex-col gap-1.5">
              {POSTED_WITHIN_OPTIONS.map((o) => (
                <label key={o.value} className="flex min-w-0 items-center gap-2 text-xs text-ink/80">
                  <input
                    type="radio"
                    name="postedWithin"
                    checked={postedPreset === o.value}
                    onChange={() => {
                      setPostedPreset(o.value);
                      resetToFirstPage();
                    }}
                  />
                  <span className="min-w-0 truncate">{o.label}</span>
                </label>
              ))}
              {postedPreset === "custom" && (
                <div className="mt-1 flex min-w-0 flex-col gap-1.5">
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => {
                      setCustomFrom(e.target.value);
                      resetToFirstPage();
                    }}
                    className="h-8 w-full min-w-0 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
                  />
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => {
                      setCustomTo(e.target.value);
                      resetToFirstPage();
                    }}
                    className="h-8 w-full min-w-0 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
                  />
                </div>
              )}
            </div>
          </FilterSection>

          <FilterSection title="Category">
            <FacetCheckboxList
              options={facetsQuery.data?.categories ?? []}
              selected={category}
              onToggle={(v) => {
                setCategory((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
            />
          </FilterSection>

          <FilterSection title="Sub-category">
            <FacetCheckboxList
              options={facetsQuery.data?.subcategories ?? []}
              selected={subcategory}
              onToggle={(v) => {
                setSubcategory((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
            />
          </FilterSection>

          <FilterSection title="Experience level">
            <FacetCheckboxList
              options={facetsQuery.data?.experienceLevels ?? []}
              selected={experienceLevel}
              onToggle={(v) => {
                setExperienceLevel((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
            />
          </FilterSection>

          <FilterSection title="Project length">
            <FacetCheckboxList
              options={facetsQuery.data?.durations ?? []}
              selected={duration}
              onToggle={(v) => {
                setDuration((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
            />
          </FilterSection>

          <FilterSection title="Hours per week">
            <FacetCheckboxList
              options={facetsQuery.data?.engagements ?? []}
              selected={engagement}
              onToggle={(v) => {
                setEngagement((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
            />
          </FilterSection>

          <FilterSection title="Client country">
            <FacetCheckboxList
              options={facetsQuery.data?.countries ?? []}
              selected={country}
              onToggle={(v) => {
                setCountry((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
              limit={6}
            />
          </FilterSection>

          <FilterSection title="Skills">
            <FacetCheckboxList
              options={facetsQuery.data?.skills.map((s) => ({ value: s.value, label: s.label, count: s.count })) ?? []}
              selected={skills}
              onToggle={(v) => {
                setSkills((c) => toggleInArray(c, v));
                resetToFirstPage();
              }}
              limit={10}
            />
          </FilterSection>

          <FilterSection title="Client">
            <div className="flex min-w-0 flex-col gap-2">
              <Checkbox
                checked={paymentVerifiedOnly}
                onCheckedChange={(v) => {
                  setPaymentVerifiedOnly(v);
                  resetToFirstPage();
                }}
                label={<span className="min-w-0 truncate text-xs">Payment verified only</span>}
              />
              {!enterpriseOnlyLocked && (
                <Checkbox
                  checked={enterpriseOnly}
                  onCheckedChange={(v) => {
                    setEnterpriseOnly(v);
                    resetToFirstPage();
                  }}
                  label={<span className="min-w-0 truncate text-xs">Enterprise clients only</span>}
                />
              )}
              <input
                type="number"
                min={0}
                value={minClientHires}
                onChange={(e) => {
                  setMinClientHires(e.target.value);
                  resetToFirstPage();
                }}
                placeholder="Min. client hires"
                className="h-8 w-full min-w-0 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
              />
              <input
                type="number"
                min={0}
                value={maxApplicants}
                onChange={(e) => {
                  setMaxApplicants(e.target.value);
                  resetToFirstPage();
                }}
                placeholder="Max. applicants"
                className="h-8 w-full min-w-0 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
              />
            </div>
          </FilterSection>

          {activeProfiles.length > 0 && (
            <FilterSection title="Freelancer profile match">
              <select
                value={profileFilter}
                onChange={(e) => setProfileFilter(e.target.value)}
                className="h-8 w-full min-w-0 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
              >
                <option value="all">Any profile</option>
                <option value="recommended">Preferred by any profile</option>
                {activeProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    Preferred by {p.name}
                  </option>
                ))}
              </select>
            </FilterSection>
          )}
        </aside>

        <div className="flex min-w-0 flex-col gap-6">
          {result && (
            <KpiStrip>
              <StatTile label="Matching this filter" value={result.total} />
              <StatTile label="This page" value={pageJobs.length} />
              <StatTile label="Applied (this page)" value={appliedCount} />
              <StatTile label="Page" value={`${result.page} of ${result.totalPages}`} />
            </KpiStrip>
          )}

          <SectionCard
            title="Results"
            subtitle={result ? `${result.total.toLocaleString()} job${result.total === 1 ? "" : "s"} match — paging covers every one of them, not just what's loaded.` : undefined}
            actions={
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as typeof sortBy);
                  resetToFirstPage();
                }}
                className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            }
          >
            {jobsQuery.isLoading && <p className="text-sm text-ink/55">Loading…</p>}
            {jobsQuery.error && <p className="text-sm text-bad">{(jobsQuery.error as Error).message}</p>}
            {result && pageJobs.length === 0 && <p className="text-sm text-ink/55">No jobs match this search/filters.</p>}
          </SectionCard>

          {groups.map(({ label, jobs: groupJobs }) => (
            <SectionCard key={label} title={label}>
              <div className="flex min-w-0 flex-col gap-2">
                {groupJobs.map((job) => (
                  <JobRow key={job.id} job={job} profiles={activeProfiles} onOpen={() => setOpenJobId(job.id)} />
                ))}
              </div>
            </SectionCard>
          ))}

          {result && result.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] px-3.5 py-2.5">
              <span className="text-xs text-ink/50">
                Showing {(result.page - 1) * result.pageSize + 1}–{Math.min(result.page * result.pageSize, result.total)} of{" "}
                {result.total.toLocaleString()}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-ink/55">
                  Rows per page
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      resetToFirstPage();
                    }}
                    className="h-8 rounded-md border border-[var(--line)] bg-transparent px-2 text-xs"
                  >
                    {PAGE_SIZE_OPTIONS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="h-8 rounded-md border border-[var(--line)] px-3 text-xs disabled:opacity-40">
                  Previous
                </button>
                <span className="text-xs text-ink/55">
                  Page {result.page} of {result.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= result.totalPages}
                  onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
                  className="h-8 rounded-md border border-[var(--line)] px-3 text-xs disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <Modal open={Boolean(openJob)} onOpenChange={(open) => !open && setOpenJobId(null)} variant="drawer-right" title={openJob?.title ?? "Job"} contentClassName="w-full max-w-xl">
        {openJob && <JobDetail job={openJob} profiles={activeProfiles} />}
      </Modal>
    </div>
  );
}
