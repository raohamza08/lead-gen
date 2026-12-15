# Pipeline, Sequencer & Sending

Takes a verified lead from `READY_FOR_OUTREACH` through a 5-email AI-drafted
sequence to `WON`/`LOST`, fully autonomous by default.

**Key modules:** `apps/api/src/sequencer/`, `apps/api/src/preparation/`
(`PreparationPipelineService` — gates a message as fully ready before it ever
reaches sending), `apps/api/src/sending/` (`SendingQueueService.fire()` sweeps
WAITING_FOR_SCHEDULE messages into a capacity-sized `SendingSession`),
`apps/api/src/email-hub/` (unified inbox for inbound replies),
`packages/types/src/pipeline.ts` (shared stage state machine).

**Pipeline:** 19 stages, state machine shared between API and dashboard so
the board only offers drops the API will actually accept. One level of undo
(`previousStage` + a "← Back" control). Leads can be permanently deleted
(ADMIN only, full history goes with it) or exported as CSV.

**The 5-email sequence** (all Claude-CLI-drafted, 3 business days apart):
Problem Trigger → Industry Insight → Proof → Soft Offer → Breakup. A
mechanical lint pass (`gemini_agent/lint.py`) checks every draft (word caps,
banned jargon, no emoji/urgency, no company name before step 3) and retries
once on failure; any draft with an unresolved `[BRACKET PLACEHOLDER]` is
force-held at `PENDING_APPROVAL` regardless of the org's auto-send setting.

**Sending capacity & scheduling:** a per-org `SendingSchedule` can park
prepared messages at `WAITING_FOR_SCHEDULE` until the configured fire time;
`fire()` sweeps them into a capacity-sized batch (capacity = sum of each
active mailbox's daily limit minus what it's already sent today) and defers
any overflow to the next scheduled run, notifying the org rather than
dropping it. Outreach entry itself is paced by a Claude-call budget — N leads
per hour, oldest first — because a retry multiplies real spend, not just wall
time.

**LinkedIn:** drafting only — the `linkedin` agent writes connection/
follow-up copy, but actually sending stays human-only permanently (ToS/ban
risk). See `social-media-linkedin.md` for the outreach-automation side.

**Known constraint:** a 2026-12-14 incident class — unbounded `findMany`
queries that grow with the table instead of being capped — has hit this area
twice (keyword snapshot generation, market-jobs overview, and `fire()`
itself); all three are now capped. Any new query against a table fed by a
background sync/cron must ship with a `take` cap or retention window from
day one, not just a per-bucket processing cap.
