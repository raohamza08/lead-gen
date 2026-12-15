# Outly — AI Sales OS

An internal platform that discovers, researches, qualifies and contacts B2B
leads through a fleet of specialised AI agents, keeping a human in control
of review and approval, plus Upwork/social/ads integrations and a BI
dashboard layer on top.

**Live:** https://outly.euroshub.com (web) · https://api.outly.euroshub.com
(API)

## Documentation

| Document | What it covers |
|---|---|
| [`docs/features/`](./docs/features/) | One short brief per product feature — what it does, key modules, current status/constraints |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) | What shipped, newest first |
| [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | Production (Hetzner VPS) deploy workflow + local dev setup + known traps |

## Monorepo layout

```
apps/
  web/          Next.js dashboard (TypeScript, Tailwind)
  api/          NestJS core services (auth, leads, upwork, social-media, dashboard-center, ...)
  ai-workers/   Python/FastAPI agent fleet (Claude-CLI-driven lead-gen agents)
  desktop/      Electron shell (work in progress)
packages/
  types/        Shared TypeScript types used by web + api
extension/
  upwork-fetcher/   Chrome extension — fetches Upwork job pages past their Cloudflare challenge
.github/workflows/ci.yml   Node build/lint/test + Python lint, on PR/push
```

## Prerequisites

- Node.js >= 20, npm >= 10
- Python >= 3.11 (on Windows, use the `py` launcher if `python`/`python3`
  resolve to the Microsoft Store stub: `py -3 -m venv .venv`)
- Redis reachable somewhere (simplest locally:
  `docker run -d --name leadgen-redis -p 6379:6379 redis`)
- Postgres — practice has been to point at the same Supabase instance
  production uses rather than running one locally
- **No Anthropic API key needed.** The lead-finder
  (`apps/ai-workers/claude_agent`) shells out to a locally logged-in Claude
  Code CLI instead of calling the Anthropic API directly, so it runs on an
  existing Claude Code subscription. Requires the `claude` CLI installed and
  logged in on the machine running `apps/ai-workers`.
- Gemini, ClickUp, Google service account, Meta, mail-provider keys — see
  `.env.example`. **None of these are required to run the scaffold
  locally** — see Demo mode in `docs/DEPLOYMENT.md`.

## First-time setup

```bash
cp .env.example .env          # fill in real values (optional for local demo)
npm install
npm run prisma:deploy --workspace=apps/api
npm run prisma:seed --workspace=apps/api      # demo org, admin user, one niche filter
npm run dev:api                # builds packages/types first
npm run dev:web

# AI workers (separate Python env)
cd apps/ai-workers
py -3 -m venv .venv && .venv\Scripts\activate        # macOS/Linux: python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --port 8000
```

Full setup detail (demo mode, Windows-specific notes, first-install timing)
lives in [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).
