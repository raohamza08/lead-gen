# Accounts, Auth & Access Control

`apps/api/src/auth/`, `apps/api/src/users/`, `apps/api/src/organization/` —
JWT access + rotating refresh tokens, server-side role guards, a
PII-redaction interceptor for the Viewer role, and a global exception filter
with trace IDs.

**Team management** (`/settings`): ADMIN creates accounts with any
email/password/role, changes roles, activates/deactivates members (not
self). No self-service password reset — a locked-out account can only be
fixed by an admin setting a new password directly.

**Per-user, per-tab access flags:** beyond role, individual dashboard tabs
(12 flags, e.g. `upworkAccess`, `metaAdsAccess`, Dashboard Center's own
per-tab set, Job Market Analytics' own gate) are independently toggleable
per person in Settings → Team's access panel. Role is only the creation-time
seed for these flags, not a continuing hard gate — always check the live
flag, not just the role, when reasoning about who can see what.

**Known gaps:** no multi-tenant row-level security; unauthenticated users
hitting a protected route currently see a raw 401 rather than a redirect to
`/login`.
