# Deployment & Local Development

## Production: Hetzner Cloud VPS

Production runs on a Hetzner Cloud VPS under systemd — not Vercel, not
Render, not Docker. Deploys by `git pull` + build + restart.

**Access:** `ssh -i ~/.ssh/hetzner_outly root@188.245.73.222` (connect as
root, then `sudo -u outly` for repo-owned commands — a plain `outly@` login
is denied). Host: `ubuntu-2gb-nbg1-1`, Nuremberg — **2GB RAM / 1 vCPU,
resource-constrained, see the build trap below.** App root: `/opt/outly/app`
(owned `outly:outly`, branch `main`). Public domains:
`https://outly.euroshub.com` (web), `https://api.outly.euroshub.com` (API).

**Services** (all `User=outly`, `Restart=always`):
- `outly-api` — `WorkingDirectory=/opt/outly/app/apps/api`,
  `ExecStart=/usr/bin/node dist/main.js`, reads `/opt/outly/app/.env`.
- `outly-web` — `WorkingDirectory=/opt/outly/app/apps/web`,
  `ExecStart=/usr/bin/npx next start -p 3001`.
- `outly-ai-workers` — `WorkingDirectory=/opt/outly/app/apps/ai-workers`,
  `ExecStart=.venv/bin/python3.12 -m uvicorn main:app --host 127.0.0.1 --port 8000`,
  reads both `.env` and `/etc/outly/ai-workers.env`.

Check with `systemctl is-active outly-api outly-web outly-ai-workers`; logs
via `journalctl -u outly-api -n 50 --no-pager` (etc). A periodic crash loop
with a suspiciously consistent time-to-crash is almost always deterministic
app-level work (a cron/BullMQ tick), not flaky infra — check
`journalctl -u <service> --since '5 min ago'` for `FATAL ERROR`/`ABRT` before
assuming it's infra. `systemctl is-active` alone can lie: it reports
`active` moments after a crash-restart (`RestartSec=5`), so also check
`systemctl show <service> -p NRestarts` if something feels wrong.

### Deploy workflow (code changes to api/web)

1. Commit + push locally first — the VPS deploys by `git pull`, not by
   copying files.
2. On the VPS: `systemctl stop outly-web outly-api` (ai-workers can usually
   stay up unless Python changed).
3. `cd /opt/outly/app && sudo -u outly git checkout -- package-lock.json && sudo -u outly git pull origin main`
   — the checkout clears routine local `npm install` drift that otherwise
   blocks the pull.
4. `sudo -u outly npm install` (only if `package.json` changed).
5. `sudo -u outly npm run build --workspace=packages/types` (dependency of
   api/web).
6. `cd apps/api && sudo -u outly npx dotenv -e ../../.env -- npx prisma migrate deploy && sudo -u outly npx prisma generate`
   (only if the schema changed).
7. Build api and web — **read both traps below before doing this.**
8. `systemctl start outly-api`, wait ~3s, `systemctl start outly-web`.
9. Verify: `curl http://127.0.0.1:4001/api/v1/health` locally on the box,
   then the same path externally via both public domains.

### Build OOM trap

`--max-old-space-size=1536` is **not enough** on this 2GB box — confirmed
crashing at the same ~1552MB heap ceiling regardless of how the flag is
passed. What works: bump to `2200` **and** stop `outly-ai-workers` first to
free RAM headroom during the build (restart it after):

```bash
systemctl stop outly-ai-workers
cd /opt/outly/app/apps/api
sudo -u outly node --max-old-space-size=2200 /opt/outly/app/node_modules/.bin/nest build
cd /opt/outly/app/apps/web && rm -rf .next
sudo -u outly node --max-old-space-size=2200 /opt/outly/app/node_modules/.bin/next build
systemctl start outly-api; sleep 3; systemctl start outly-web; sleep 2; systemctl start outly-ai-workers
```

The `nest`/`next` binaries live in the **root-hoisted**
`/opt/outly/app/node_modules/.bin/` — `apps/api/node_modules/.bin/nest`
doesn't exist. A build can also get **silently OOM-killed with zero output**
(clean-looking exit, but `dist/` missing files) if only `ai-workers` was
stopped and `web` was still running — always verify
`ls -la apps/api/dist/main.js` right after a build, with an explicit
exit-code check, before restarting the service. If 2200 ever stops fitting
as the codebase grows further, the next step is more swap, not a higher
heap flag.

### Web build CWD trap

Always build web as
`cd /opt/outly/app/apps/web && rm -rf .next && sudo -u outly node --max-old-space-size=2200 /opt/outly/app/node_modules/.bin/next build`
— never pass a directory argument to `next build` from elsewhere. Running it
from the repo root makes Tailwind's `content` globs resolve against the
wrong working directory and ship almost-empty CSS (~7KB, no utility classes)
with **no build failure**, only a skippable `warn` line. If a rebuild
produces unchanged output after fixing the CWD, `rm -rf .next` first — the
webpack cache will otherwise silently keep serving the broken build.

Verify a web build actually worked by checking the shipped CSS directly, not
just build-log success:
`curl -s https://outly.euroshub.com/login | grep -o '/_next/static/css/[^"]*\.css'`
then fetch that URL and confirm it's tens of KB, not ~7KB.

### Playwright (Upwork Proposal Writing / job fetching)

```bash
npx playwright install --with-deps chromium
```

`--with-deps` matters on Linux (system libs Chromium needs). Adds real RAM
usage **at request time** (a launched headless Chromium instance) on a box
already tight at a 1536-2200MB build heap ceiling — the service launches one
browser per request, closes it immediately, and serializes requests through
an in-process queue specifically because of this. Don't turn that into a
persistent/concurrent browser pool without checking real headroom first.

## Local development

**Prerequisites:** Node.js >= 20, npm >= 10; Python >= 3.11 (Windows: use
the `py` launcher if `python`/`python3` resolve to the Microsoft Store stub
— `py -3 -m venv .venv`); Redis reachable somewhere (a standalone container
is simplest: `docker run -d --name leadgen-redis -p 6379:6379 redis`);
Postgres — practice has been to point `DATABASE_URL`/`DIRECT_URL` at the
same Supabase instance production uses rather than running Postgres
locally. **No Anthropic API key needed** — the lead-finder shells out to a
locally logged-in `claude` CLI instead of calling the Anthropic API
directly, so it runs on an existing Claude Code subscription.

```bash
cp .env.example .env          # fill in real values (optional — see Demo mode)
npm install
npm run prisma:deploy --workspace=apps/api
npm run prisma:seed --workspace=apps/api      # demo org, admin user, one niche filter
npm run dev:api                # builds packages/types first
npm run dev:web

cd apps/ai-workers
py -3 -m venv .venv && .venv\Scripts\activate        # macOS/Linux: python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --port 8000
# Windows: don't use --reload, it hasn't reliably picked up code changes in practice.
```

**Demo mode (no API keys needed):** every AI-worker piece that needs a
credential it doesn't have falls back to a clearly-labeled demo path instead
of failing — a fixed pool of synthetic candidates if the `claude` CLI isn't
reachable, a syntactic-only email check without a NeverBounce key, a
`[DEMO DRAFT]` template instead of a real AI draft where that path still
applies. The full pipeline is exercisable end-to-end locally with zero
external credentials beyond a logged-in `claude` CLI.

**First `npm install` can take 15-30+ minutes with no console output** on a
slow connection or with real-time antivirus scanning every extracted file —
that's expected, not a hang; check CPU time is climbing rather than killing
it.

## Traps worth knowing regardless of where this runs

**Claude CLI on Windows.** The prompt is piped on **stdin**, never passed as
an argv element. `claude` resolves to `claude.CMD`, so `subprocess.run` goes
through `cmd.exe`, whose parser stops at the first newline — a multi-line
prompt silently drops every flag after it (including `--output-format
json`), with no error, just unusable output.

**`prisma migrate dev` can silently drop indexes it doesn't know about,**
and migration folders using fabricated round-hour timestamps can sort
before a real-timestamped new migration generated the same day, breaking a
from-scratch replay even though the live DB (which replays by real applied
order) looks fine. Always add `@@index`/`@@unique` for every hand-written
index, run `--create-only` first to read the generated SQL, and verify with
`prisma migrate status` after any manual migration-folder rename.

**Windows process management:** use `Stop-Process -Id <pid> -Confirm:$false`,
never `taskkill //F` — it has killed unrelated dev servers in this
environment.

**Supabase blips used to kill the API outright** — `$connect()` throwing in
`onModuleInit` used to abort Nest's bootstrap and exit the process. Now
retries with backoff instead.
