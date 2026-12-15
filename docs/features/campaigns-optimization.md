# Campaigns & Agent Optimization

**Campaigns** (`apps/api/src/campaigns/`) link a niche filter to a named
outreach effort — every AI-discovered lead from that filter is stamped with
`campaignId` automatically, which is what makes campaign performance
non-zero. Assigning leads to a campaign promotes them into Pipeline (it used
to silently skip this). Campaigns are now scoped to email outreach only —
assigning no longer auto-triggers LinkedIn/website/buyer research on its own.

**Agent Optimization** (`apps/api/src/optimization/`,
`AgentOptimizationService`) runs an automatic 15-day comparison cycle: win
rate (weighted highest — the actual business outcome), then reply rate, then
open rate, comparing the current period against the last decision point to
tell whether recent agent/prompt changes helped or hurt. Feeds the same
learning loop the `learning` agent (see `lead-generation-agents.md`) draws
conclusions from for niche/offer/subject-line performance.

**Status:** both are live. The optimization cycle's exact metric weighting
was an explicit user judgment call (business outcome weighted above
earlier/weaker funnel signals), not a formula — revisit only if the business
priority changes, not as a "more correct" math exercise.
