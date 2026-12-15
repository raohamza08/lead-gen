# Lead Generation & AI Agent Pipeline

Finds, verifies, researches and scores B2B leads using a fleet of **17
single-responsibility AI agents** coordinated by an orchestrator — not one
model doing everything. Agents never call each other; all sequencing happens
in the orchestrator (`apps/ai-workers/agents/orchestrator.py`), which is what
keeps each agent replaceable and independently testable.

**Key modules:** `apps/ai-workers/agents/*` (fleet + orchestrator + registry),
`apps/api/src/niche-filters/` (search criteria + daily cron per filter),
`apps/api/src/leads/` (CRUD, verification, promotion to Pipeline),
`apps/api/src/common/queue/agent-dispatch.*` (retrying BullMQ dispatch from
NestJS into the Python workers).

**How it works:**
- Every agent declares `requires`/`provides` context keys; the orchestrator
  validates the whole chain *before running any of it* — a mis-ordered
  pipeline fails in microseconds, not mid-run after paying for web searches.
- Failure is classified (`OK`/`DEGRADED`/`FAILED`/`FATAL`/`SKIPPED`), not just
  raised-or-didn't — `FATAL` is never retried, and a failed attempt's data
  never merges into context.
- `lead_discovery` → `lead_verification` → `company_intelligence` →
  `website_audit` → `buyer_intelligence` → `ai_opportunity` → `lead_scoring`
  is the full AI-discovery pipeline. Enrichment cost is tunable per niche
  filter (Full = 6 Claude CLI calls/candidate, Reduced = 3).
- Hand-entered/imported leads run a lighter pipeline immediately
  (`manual_lead_enrichment`); `company_intelligence` for those is deferred
  to promotion into Pipeline (`company_intelligence_only`), not spent on
  every raw import — a deliberate token-cost cut.
- The lead-finder shells out to a locally-authenticated `claude` CLI (not the
  metered Anthropic API) — this is why `apps/ai-workers` must run somewhere
  with that CLI logged in, and why a cloud-only worker host can't trigger
  real extraction.

**Dedup:** four-identity matching (domain, email, company name, LinkedIn),
the latter two via persisted normalized keys, plus DB unique constraints.

**Known pre-existing gaps:** no fuzzy/semantic near-duplicate detection
(exact-match only); the AI-discovery loop is bounded (stops on target
reached/max attempts/max runtime) but intermittently the Claude CLI exits 1
with both streams empty after several web-search turns — mitigated with 3×
backoff and a concurrency semaphore, not root-caused (looks like subscription
rate limiting).
