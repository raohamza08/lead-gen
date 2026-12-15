# Meta Ads

Read-only Meta Marketing API reporting — campaigns, ad sets, ads, daily
insights. `apps/api/src/meta-ads/` (backend), `/meta-ads/*` +
`/settings/meta-ads` (frontend).

**Deliberately a separate connection** from the Social Media module's
Facebook page: `ads_read` is a different OAuth grant than that module's
posting/DM/engagement scopes, reusing the same Meta App credentials without
touching the other module's requested scopes.

**Data model:** `MetaAdAccount → MetaCampaign → MetaAdSet → MetaAd`, plus one
`MetaAdInsightDaily` table at the finest granularity (one row per ad per
day) — rollups at higher levels are aggregated at read time, so exactly one
Meta Insights API call happens per sync window, not one per level.
Action-type metrics (purchases, leads, ROAS, etc.) are stored as Meta's raw
JSON, never hardcoded columns.

**Sync:** every 3h across every connected account (first sync back-fills 37
days; later ticks re-pull a rolling 3-day window to catch Meta's late
attribution updates). Token refresh runs proactively within 7 days of the
~60-day expiry.

**Status:** OAuth connect flow verified against Meta's real dialog. **Not
yet verified past that point** — no real ad account has actually been
connected/synced end-to-end, since that needs a human to complete a real
Facebook login. First real connect should double-check whether `ads_read`
needs App Review for accounts the logging-in user doesn't personally admin,
and the actual shape of a live Insights response against what
`meta-ads-metrics.util.ts` currently assumes from Meta's docs.

**Known gap:** no FK from an ad's reported "lead" action-count to an actual
`Lead` row — attribution stops at raw ad metrics; a Qualified Lead → Meeting
→ Client funnel isn't computable without a UTM/webhook-based join that
doesn't exist yet.
