# Changelog

High-signal record of what shipped, newest first. This is a curated summary,
not a mirror of `git log` — for exact commit-level detail on any item below,
`git log --oneline` is the authoritative source. Each feature's own current
shape lives in `docs/features/`; this file is just the timeline of how it
got there.

## 2026-12

- Fixed a second OOM-crash-loop incident class in Job Market Analytics
  (`generateForRange`, `getOverview`) and in the sending queue's `fire()` —
  three separate unbounded queries, all capped. See
  `pipeline-sequencer-sending.md` / `upwork-integration.md`.
- Campaign outreach entry paced by the Claude-call budget (N leads/hour,
  oldest first) — a retry multiplies real spend, not just wall time.
- Fixed: assigning leads to a campaign never actually promoted them into
  Pipeline.
- Fixed a client-side crash where keyword-research components choked on
  older-shaped cached/historical snapshots; fixed competitive categories
  showing no sub-category to boost.
- Job Market Analytics shipped in full: permanent auto-updating keyword/skill
  research per category/subcategory, a trend dashboard over every synced
  marketplace posting, full date-range filtering, and its own access lock
  (dedicated flag + org password) separate from general Upwork access. First
  OOM incident in this area fixed same month (keyword-snapshot generation).
- Campaigns rescoped to email-only — assigning a lead to a campaign no longer
  auto-triggers LinkedIn/website/buyer research.
- Full iOS 26 "Liquid Glass" visual theme, app-wide, light and dark.
- Fixed a WhatsApp `@lid`-JID bug breaking contact name/avatar lookups.
- Fixed a long-standing bug where leads got emails 2-5 of the sequence but
  never Email 1, dating back to 2026-09-23.
- Hostinger mailbox outage (all mailboxes rejecting with 554 5.7.1) — not a
  code bug; worked around with a bulk-resend endpoint.

## 2026-11

- Campaign lifecycle rebuilt: real status/send-target fields, a Claude-budget-
  aware drip scheduler, isolated per-campaign dashboards with an embedded
  drag-and-drop Pipeline board scoped to that campaign.
- LinkedIn Outreach: fixed for real by switching to Playwright keyboard/mouse
  input (raw CDP input wasn't reliable), added multi-account support and a
  persistent shared browser session for shift handoff.
- WhatsApp Team Inbox (QR session via Baileys) built, then hardened through
  a long series of real-world fixes: duplicate outbound replies, LID contact
  names/avatars, history backfill, stale-socket crashes, media send/view,
  realtime staleness.
- Upwork connects/earnings tracking: auto-computed purchase cost from the
  live ledger, fuzzy + exact (Contract ID) earnings matching against
  transactions, a dedicated Connects Dashboard with category/profile
  breakdowns.
- Click-to-sort and date-filtering rolled out across every major table in
  the app (Leads, Email Hub, and others via a shared hook).
- Access-control hardening: fixed a demoted user retaining admin access via
  a stale JWT role claim; fixed users landing on an unreachable module after
  login; restricted account connect/disconnect to the primary admin.

## 2026-10

- Upwork Agency module: a large multi-session build covering ~13 Upwork API
  domains (Organization, Transactions, Marketplace Jobs, Freelancer
  Profiles, Rooms & Messages, Work History, Offers, Activity, Contract/
  Client Proposals, Agency Overview), each gated by its own access flag, with
  a dedicated nav group and per-domain pages.
- Dashboard Center: per-user, per-tab access control shipped (12 flags),
  replacing the earlier flat ADMIN/MANAGER-only gate.
- Global search + an AI chat assistant added to the dashboard shell
  (`ai-assistant.md`), alongside an EBOS-inspired icon-rail nav redesign.
- A multi-phase "Outlook spec" UI redesign (theme tokens → top bar → app
  rail → reusable record list/detail panels → settings shell → compose/tab
  strip primitives), applied across Pipeline, Unified Inbox, Rooms &
  Messages, Marketplace Jobs and Social Media inbox.
- Social Inbox split from one centralized inbox into a dedicated Inbox+Feed
  per social platform.
- Dark mode v3 theme pass (orange/near-black, token-driven, app-wide).
- Meta Ads: fixed a date-range timezone bug and a broken Conversions/ROAS
  line.

## 2026-09

- Dashboard Center: Phases 2-9 built and deployed — every `/dashboards/*`
  page replaced its placeholder with real data, plus a new cross-module
  Executive Overview and an admin Benchmarks page.
- Meta Ads module added (read-only ads reporting, separate OAuth connection
  from Social Media).
- Upwork Proposal Writing module added: Gemini-drafted cover letters from a
  pasted job link, plus a Chrome extension for fetching Upwork job pages
  past their Cloudflare challenge.

## 2026-08

- **Production moved off the workstation onto a Hetzner Cloud VPS** (2026-08-
  26) — systemd services, `git pull` + build + restart, replacing the old
  Tailscale-Funnel-off-this-PC setup. See `docs/DEPLOYMENT.md`.
- Pipeline simplified: the four pre-outreach checkpoint stages collapsed into
  one entry stage (19 stages total, down from 23) — no agent or automation
  was ever actually gated on the removed ones.
- The 5-email AI-drafted sequence replaced the old 3-email flow (one of
  which silently fell back to a broken static template) — all five emails
  now drafted via the Claude CLI with a mechanical lint-and-retry safety
  pass.
- `company_intelligence` deferred from lead creation to Pipeline promotion,
  cutting AI cost on leads that never get promoted.

## 2026-07 (initial build)

- First working version: 14 agents behind an orchestrator (later grew to 17),
  20-stage pipeline, real-time WebSocket dashboard, Google Sheets/ClickUp
  sync, email sending (Gmail/M365/SMTP), niche-filter-driven lead discovery
  via the Claude CLI.
