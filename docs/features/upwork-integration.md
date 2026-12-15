# Upwork Integration

Covers everything Upwork: proposal tracking, AI cover-letter generation, live
marketplace job analytics, and agency-wide rollups.

**Key modules:** `apps/api/src/upwork/` (proposal/bid tracking, agency
overview), `apps/api/src/upwork-integration/` (market-jobs analytics +
keyword-research snapshots), `apps/api/src/upwork-proposal-writing/`
(AI cover-letter generator), `extension/upwork-fetcher/` (Chrome extension —
**still live, do not remove**: a plain server-side fetch of an Upwork job
page hits a Cloudflare challenge, so job content is fetched either via this
extension's content script (`postMessage` bridge to the proposal-writing
page) or via a real headless-Playwright browser server-side
(`UpworkJobFetcherService`) for automated flows.

**Proposal Writing:** Gemini-drafted cover letters (switched off OpenAI
specifically to avoid a billed API — Gemini's free tier needs no card).
Playwright launches one browser per request, closed immediately after, and
serializes requests through an in-process queue — the Hetzner VPS has only
2GB RAM, so a persistent/concurrent browser pool is not safe there without
first checking real headroom.

**Market Job Analytics:** hourly sync of every Upwork marketplace posting
(all categories, not a curated list) into `UpworkMarketJobPosting`, plus a
daily precomputed keyword-research snapshot per category/subcategory (too
expensive to compute live on every request once it covers every real
category). Gated behind its own access flag + an org password, separate from
general Upwork access.

**Known API constraints (Upwork's side, not a bug here):**
`marketplaceJobPostingsSearch` hard-caps at offset 5000 per query regardless
of the documented 40k/day rate limit; `daysPosted_eq` doesn't actually
filter; `RECENCY` sort isn't strictly date-ordered. Work around these, don't
assume they'll start behaving.

**OOM history:** both the keyword-snapshot generator and the overview
endpoint OOM-crashed production in restart loops (2026-12-08, 2026-12-14)
because a query against the ever-growing synced table had no `take` cap —
only a per-bucket processing cap. Both are now capped at 40k rows,
newest-first. Any new query against this table needs the same treatment from
day one.

**Connect cost:** `UpworkConnectPurchase` is a manually-entered ledger
(orgId, purchasedAt, connectsAmount, totalCost, currency) — Upwork doesn't
expose per-connect pricing via API to third parties, so every dollar metric
(cost/bid, cost/client, cost/invite) depends on someone actually typing in
each real purchase.
