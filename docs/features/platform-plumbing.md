# Platform Plumbing

Cross-cutting infrastructure every other feature relies on — not a
user-facing feature on its own.

- **Realtime** (`apps/api/src/realtime/`): a WebSocket gateway pushing
  `lead.created`/`lead.stageChanged`/`agentRun.*`/`email.sent`/
  `notification.created` etc. to every connected dashboard, scoped per org.
  `apps/web/lib/realtime.ts`'s hooks are how a page subscribes instead of
  polling.
- **Notifications** (`apps/api/src/notifications/`, bell icon): fires only
  when automatic retry is exhausted (a queued agent-dispatch job or an email
  send that failed every attempt) — everyday OK/DEGRADED agent activity never
  appears here on purpose, so it doesn't bury what actually needs a human.
- **Agent dispatch queue** (`apps/api/src/common/queue/agent-dispatch.*`):
  every HTTP call from NestJS into the Python agent pipelines goes through a
  retrying BullMQ queue instead of a bare `fetch()`.
- **Webhooks** (`apps/api/src/webhooks/`): inbound provider events (email
  opens/clicks/replies/bounces, ClickUp stage changes, unsubscribe).
- **Sync** (`apps/api/src/sync/`): outbound Google Sheets / ClickUp
  integration.
- **Audit log** (`apps/api/src/audit-log/`): actor/entity/action/diff trail —
  write coverage is partial, concentrated on explicit creation endpoints
  added as each module needed it, not a blanket interceptor on every route.
- **Global search** (`apps/api/src/search/`): the dashboard's top search bar,
  querying across Leads, Email Hub, Social inbox and Upwork in one call.
- **Health check** (`apps/api/src/health/`): `/api/v1/health`, reports
  database + redis status — the standard post-deploy verification endpoint.
