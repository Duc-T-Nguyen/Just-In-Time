# Just In Time

Proactive academic calendar orchestration for students — unifying LMS `.ics` feeds, conflict detection, priority organization, privacy-preserving group study scheduling, and peer messaging. See [project-outline.md](./project-outline.md) for the full phased specification.

## Core Guarantees

- **User Autonomy Gate:** Background jobs and orchestrator sweeps never silently move, delete, or accept calendar commitments. Every conflict resolution or group study proposal requires explicit user confirmation.
- **Privacy by Default:** Group scheduling and peer availability endpoints query and expose **only** anonymous busy/free intervals for opted-in connections—never raw event titles, descriptions, or LMS URLs.
- **Idempotency & Resilience:** Feed syncing upserts on `(source_id, external_uid)` with zero duplicates; failed fetches record `sync_status = "error"` and `last_error` without deleting previously synced events.
- **Abuse Protection:** Rate limiting is enforced on `/api/sources/:id/sync` (10 req/min/user) and `/api/peers/search` (30 req/min/user).

---

## Quickstart (Local Development)

```bash
npm install
cp .env.example .env          # set AUTH_SECRET, WORKER_SECRET, CRON_SECRET
npm run db:up                 # starts Postgres 16 in Docker on localhost:54329
npm run db:migrate            # applies Drizzle SQL migrations
npm run db:seed               # seeds 3 UTD students + schedules (password: Password123!)
npm run dev                   # http://localhost:3000
```

Seeded accounts (all use password `Password123!`):

- `alex.nguyen@utdallas.edu` (`America/Chicago`)
- `priya.patel@utdallas.edu` (`America/Chicago`)
- `marcus.johnson@utdallas.edu` (`America/New_York`)

---

## Environment Variables

Copy `.env.example` and configure the following variables:

| Variable                       | Required | Description                                                                            |
| ------------------------------ | -------- | -------------------------------------------------------------------------------------- |
| `DATABASE_URL`                 | Yes      | PostgreSQL connection string (local Docker or Neon pooled URL with `?sslmode=require`) |
| `AUTH_SECRET`                  | Yes      | 32+ byte random secret for Auth.js JWT sessions (`openssl rand -base64 32`)            |
| `AUTH_URL`                     | Prod     | Canonical app URL (e.g. `https://just-in-time.example.com`)                            |
| `AUTH_TRUST_HOST`              | Prod     | Set `true` behind reverse proxies / Vercel                                             |
| `CRON_SECRET`                  | Prod     | Bearer token authorizing `POST /api/orchestrator/sweep`                                |
| `WORKER_SECRET`                | Optional | Alternate bearer token for self-hosted worker calls                                    |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Optional | Web Push VAPID public key (`npx web-push generate-vapid-keys`)                         |
| `VAPID_PRIVATE_KEY`            | Optional | Web Push VAPID private key                                                             |
| `VAPID_SUBJECT`                | Optional | VAPID contact URI (`mailto:admin@example.com`)                                         |

---

## Cron & Background Orchestrator Setup

The orchestrator runs automatically on feed sync and manual event mutations, plus a **15-minute periodic sweep** for approaching deadlines and schedule hygiene.

### Option A: Vercel Cron (Serverless)

[vercel.json](./vercel.json) is preconfigured to invoke `POST /api/orchestrator/sweep` every 15 minutes (`*/15 * * * *`). Set `CRON_SECRET` in your Vercel project environment variables so Vercel sends `Authorization: Bearer <CRON_SECRET>`.

### Option B: Self-Hosted Worker / System Cron

Run the continuous 15-minute worker process alongside the Next.js server:

```bash
npm run worker
```

Or invoke a single sweep from system `crontab` / Kubernetes CronJob:

```bash
*/15 * * * * cd /app && npm run worker:once
```

Or via HTTP:

```bash
curl -X POST https://your-app.example.com/api/orchestrator/sweep \
  -H "Authorization: Bearer $CRON_SECRET"
```

---

## Production Deployment (Neon + Vercel / Node)

1. **Provision Neon Postgres:** Create a Neon project and copy the pooled connection string (`?sslmode=require`).
2. **Run Migrations:** Point `DATABASE_URL` at your Neon database and apply schema migrations:
   ```bash
   DATABASE_URL="postgres://..." npm run db:migrate
   ```
   _(All hot query indexes — `events (user_id, start_at)`, `conflicts (user_id, state)`, `events (source_id, external_uid)`, `activity_stream (user_id, created_at)`, and `messages` indexes — are created automatically.)_
3. **Configure Secrets:** Set `DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`, `AUTH_TRUST_HOST=true`, `CRON_SECRET`, and optional VAPID keys in your hosting provider.
4. **Build & Start:**
   ```bash
   npm ci
   npm run build
   npm start
   ```
5. **Verify Health:** `GET /api/health` returns `200 OK` with `{ "status": "ok", "database": "connected" }`.

---

## Scripts

| Script                                            | Purpose                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev` / `build` / `start`                 | Next.js dev server, production build, and production server               |
| `npm test`                                        | Full Vitest unit + PostgreSQL integration suite (isolated `<db>_test` DB) |
| `npm run typecheck` / `lint` / `format:check`     | TypeScript strict check, ESLint, and Prettier verification                |
| `npm run db:generate`                             | Generate forward SQL migration from `src/db/schema.ts`                    |
| `npm run db:migrate` / `db:rollback` / `db:reset` | Apply, roll back, or reset migrations                                     |
| `npm run db:seed`                                 | Wipe app tables and load demo data (refuses in production)                |
| `npm run worker` / `worker:once`                  | Run the 15-minute orchestrator sweep worker                               |
| `scripts/smoke.sh`                                | Live HTTP health & auth smoke test against a running server               |

## Project Layout

```
src/
  app/            Next.js App Router pages and /api route handlers
  auth/           Auth.js credentials auth, Zod validation, withAuth guard
  db/             Drizzle ORM schema + pg pool (Neon-compatible)
  ingestion/      RFC 5545 .ics parser, feed subscriptions, manual event CRUD
  orchestrator/   Conflict detector, resolution generator, alert dispatcher, sweep engine
  organization/   Deterministic priority scoring, verified origin links, Focus dashboard
  scheduler/      Privacy-safe availability intersection, study groups & proposals
  social/         Peer search, connections, real-time SSE messaging, opted-in peer activity
  ui/             Unified Control Center (Home, Calendar, Social Hub, DM Drawer, Settings)
  lib/            Environment validation, DST-safe timezone helpers, rate limiter
  proxy.ts        Edge auth gate (401 JSON for /api/*, redirect for pages)
drizzle/          Forward SQL migrations + down/ rollbacks
scripts/          migrate, seed, worker, smoke
tests/            Integration suites & UTD eLearning .ics fixture
```
