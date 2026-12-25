# Relay – Multi-Tenant Notification Campaign System

A multi-tenant notification campaign management system built with **NestJS (strict TypeScript)**, **MongoDB (Mongoose)**, **Redis (BullMQ + Pub/Sub)**, **JWT**, **Server-Sent Events (SSE)**, **Docker Compose**, and **Next.js (App Router + Tailwind CSS)**.

---

## Architecture Overview

```text
                       ┌─────────────────────────────┐
   Next.js Frontend    │      NestJS HTTP API        │
   (port 3000)   ────▶ │   src/main.ts (port 3001)   │
                       │  Global: JWT → Tenant → RBAC│
                       └───────┬──────┬──────▲───────┘
                               │      │      │ SSE (Redis Pub/Sub)
                      Enqueue  │      │      │ relay:campaign:progress:{id}
                      BullMQ   ▼      │      │
                       ┌───────────┐  │  ┌───┴──────────────┐
                       │   Redis   │  │  │  NestJS Worker   │
                       │  BullMQ + │◀─┼──│  src/worker.ts   │
                       │  Pub/Sub  │  │  │  (scalable × N)  │
                       │ + Lua Sem │  │  └────────┬─────────┘
                       └───────────┘  │           │
                                      ▼           ▼
                             ┌──────────────────────┐
                             │       MongoDB        │
                             │ orgs, users, contacts│
                             │ campaigns, deliveries│
                             └──────────────────────┘
```

### Process Separation
- **`src/main.ts` (`AppModule`)**: HTTP API, JWT auth, RBAC, contacts/campaigns CRUD, BullMQ producer, `/health`, and SSE streaming. Never consumes queue jobs.
- **`src/worker.ts` (`WorkerModule`)**: Standalone NestJS `ApplicationContext` running `DeliveryWorker` (`BullMQ Worker`). Safely scales horizontally via `docker compose up --scale backend-worker=3`.

---

## Project Structure

```text
multi_tenant_notification_campaign_system/
├── docker-compose.yml              # mongodb, redis, backend-api, backend-worker
├── .env.example                    # Root shared env template
├── README.md
├── AI_LOG.md
├── multi_tenant_notification_system_backend/
│   ├── Dockerfile                  # Multi-stage Node 20 Alpine build (API & Worker)
│   ├── .env.example
│   ├── src/
│   │   ├── main.ts                 # HTTP API entrypoint
│   │   ├── worker.ts               # Separate background worker entrypoint
│   │   ├── common/                 # Guards (JWT, Tenant, Roles), decorators, tenant-scope & template utils
│   │   ├── database/               # database.config.ts, database.module.ts, seed.ts
│   │   ├── auth/                   # POST /auth/login, GET /auth/me, JWT strategy
│   │   ├── organisations/          # Organisation schema
│   │   ├── users/                  # User schema (ADMIN | MEMBER)
│   │   ├── contacts/               # Contacts CRUD, tag filter, opt-out toggle
│   │   ├── campaigns/              # Campaigns CRUD, launch/pause/resume/cancel, SSE progress events
│   │   ├── deliveries/             # Atomic claim, retries, stale lock recovery, processor orchestration
│   │   ├── queue/                  # BullMQ producer, worker, retry policy, Redis Lua fairness semaphore
│   │   ├── notifications/          # MockNotificationProvider (~70/10/10/10 + Retry-After)
│   │   └── health/                 # GET /health (MongoDB + Redis check)
│   └── test/                       # Jest automated tests (all 5 required scenarios)
└── multi_tenant_notification_system_frontend/
    ├── .env.example
    └── src/app/                    # Next.js 15 App Router + Tailwind CSS v4 shell
```

---

## Setup Instructions

### 1. Configure Environment Variables
```bash
cp .env.example .env
```
Separate templates are also provided in `multi_tenant_notification_system_backend/.env.example` and `multi_tenant_notification_system_frontend/.env.example`.

### 2. Start Everything with Docker Compose
```bash
docker compose up -d --build
```
To run **multiple worker instances** concurrently:
```bash
docker compose up -d --build --scale backend-worker=3
```
Check status & health:
```bash
docker compose ps
curl http://localhost:3001/health
```

### 3. Seed Demo Data (Idempotent)
Run from `multi_tenant_notification_system_backend/`:
```bash
npm install
npm run seed
```

#### Seeded Accounts (Password: `Password123!`)
| Organisation | Role | Email |
| --- | --- | --- |
| Acme Corp (`acme-corp`) | `ADMIN` | `admin@acme.test` |
| Acme Corp (`acme-corp`) | `MEMBER` | `member@acme.test` |
| Globex Inc (`globex-inc`) | `ADMIN` | `admin@globex.test` |
| Globex Inc (`globex-inc`) | `MEMBER` | `member@globex.test` |

Contacts seeded: **25** in Acme Corp (3 opted out, 4 missing `date`) and **10** in Globex Inc (2 opted out, 2 missing `date`), including `shared@example.com` in **both** orgs to demonstrate per-org uniqueness.

### 4. Local Development (Without Containerizing API/Worker)
```bash
# Start only MongoDB & Redis
docker compose up -d mongodb redis

# Terminal 1: Backend API
cd multi_tenant_notification_system_backend && npm run start:dev

# Terminal 2 (and optional Terminal 3): Background Worker
cd multi_tenant_notification_system_backend && npm run start:worker:dev
```

### 5. Run Automated Tests & Build
```bash
cd multi_tenant_notification_system_backend
npm test          # 3 suites, 22 tests covering all 5 required scenarios
npm run build     # Verifies dist/main.js and dist/worker.js compile under strict TS
```

---

## Key Database Indexes

- `organisations`: `{ slug: 1 }` (unique)
- `users`: `{ email: 1 }` (unique), `{ organisationId: 1 }`
- `contacts`: `{ organisationId: 1, email: 1 }` (unique), `{ organisationId: 1, tags: 1 }`
- `campaigns`: `{ organisationId: 1, name: 1 }` (unique), `{ organisationId: 1, status: 1 }`
- `deliveries`: `{ idempotencyKey: 1 }` (unique), `{ campaignId: 1, status: 1 }`, `{ organisationId: 1, campaignId: 1 }`, `{ status: 1, lockedAt: 1 }`

---

## API Endpoints

| Method & Path | Role | Description |
| --- | --- | --- |
| `GET /health` | Public | Checks MongoDB and Redis connectivity (`200` / `503`) |
| `POST /auth/login` | Public | Authenticates user and returns JWT + user/org info |
| `GET /auth/me` | Any auth | Returns current user, role, and `organisationId` |
| `GET /contacts?tag=...` | Any auth | Lists caller org's contacts (optional tag filter) |
| `POST /contacts` | Any auth | Creates contact (`409` on duplicate email in same org) |
| `PATCH /contacts/:id/opt-out` | Any auth | Updates contact opt-out status |
| `GET /campaigns` | Any auth | Lists caller org's campaigns |
| `POST /campaigns` | `ADMIN` / `MEMBER` | Creates campaign in `DRAFT` (`409` on duplicate name in same org) |
| `GET /campaigns/:id` | Any auth | Returns campaign details & counters |
| `GET /campaigns/:id/deliveries` | Any auth | Paginated delivery log (`status`, `page`, `limit`) |
| `POST /campaigns/:id/launch` | **`ADMIN` only** | Transitions `DRAFT → RUNNING`, creates deliveries, enqueues BullMQ jobs |
| `POST /campaigns/:id/pause` | **`ADMIN` only** | Transitions `RUNNING → PAUSED` |
| `POST /campaigns/:id/resume` | **`ADMIN` only** | Transitions `PAUSED → RUNNING`, re-enqueues pending deliveries |
| `POST /campaigns/:id/cancel` | **`ADMIN` only** | Transitions to `CANCELLED`, cancels pending deliveries |
| `GET /campaigns/:id/events` | Any auth | SSE stream of live campaign status & counter updates |

---

## Reliability, Concurrency & Fairness Design

1. **Multi-Tenant Isolation & RBAC**: Global `APP_GUARD` chain (`JwtAuthGuard` → `TenantGuard` → `RolesGuard`). `organisationId` is extracted solely from the verified JWT; spoofed `organisationId` values in `params`/`query`/`body` return `403`. Queries are always scoped via `tenantFilter()` / `tenantByIdFilter()` (returning `404` on cross-org IDs).
2. **Idempotency (Two Layers)**:
   - Queue layer: BullMQ `jobId` derived from `idempotencyKey` (`:` replaced with `__` because BullMQ v5 rejects `:` in custom `jobId`s).
   - DB layer: Unique `idempotencyKey` index + atomic conditional `claimForProcessing()` (`findOneAndUpdate`) ensuring a job executed twice sends at most once.
   - Provider layer: In-process dedup ledger inside `MockNotificationProvider` as an extra safeguard.
3. **Retries, Exponential Backoff & `Retry-After`**: Up to **5 attempts**, exponential backoff (`base * 2^(attempt-1)` capped at 60s + 0–20% jitter). On HTTP `429`, `parseRetryAfterHeader()` honors both delta-seconds and HTTP-date formats (`max(retryAfterMs, exponentialBackoff)`). BullMQ uses `job.moveToDelayed()` + `DelayedError` so exact delays are respected.
4. **Opt-Out & Template Rendering**: Checked **both** at launch time and freshly from MongoDB inside the worker right before calling the provider. Missing `{{variable}}` values (e.g., `{{date}}`) skip the contact gracefully and record `skipReason`.
5. **Pause & Cancel**: Enforced atomically in MongoDB and re-checked twice in the worker (before claiming and right before sending). Pausing mid-flight releases the claim without burning a retry attempt. `removeOnComplete: true` allows `resume()` to cleanly re-enqueue `QUEUED` jobs while MongoDB idempotency protects `SENT` deliveries.
6. **Crash Recovery**: BullMQ `lockDuration` (30s), `stalledInterval` (15s), `maxStalledCount` (2), plus MongoDB stale `PROCESSING` lock reclamation (`STALE_LOCK_TIMEOUT_MS=60000`).
7. **Noisy-Neighbor Fairness**: Atomic **Redis Lua** per-org in-flight semaphore (`MAX_INFLIGHT_PER_ORG=3` < `WORKER_CONCURRENCY=5`) with auto-healing TTL (`ORG_INFLIGHT_TTL_MS=60000`). Over-cap org jobs defer briefly via `moveToDelayed()` without burning retry attempts, keeping worker capacity available for smaller orgs.
8. **Known Trade-Offs / Limitations**:
   - The single-queue + Redis semaphore approach prevents starvation during active processing, but under extreme backlog (millions of queued jobs for Org A), BullMQ still polls Org A jobs before deferring them. At production scale, **per-org queues with weighted round-robin scheduling** or **BullMQ Pro Groups** would avoid deferred-job polling overhead.
   - `MockNotificationProvider`'s in-memory dedup `Map` only deduplicates within a single worker process; cross-worker idempotency relies on MongoDB's atomic `claimForProcessing()`.
   - SSE uses `Authorization: Bearer <jwt>`; browser clients should use `@microsoft/fetch-event-source` or `fetch` streaming rather than native `EventSource` (which cannot attach custom headers).
   - Launch creates deliveries and updates Redis separately (not a transactional outbox); if Redis were unreachable during launch, `resume`/reconciliation would be needed to finish enqueueing `QUEUED` deliveries.

---

## Completed vs. Incomplete / Future Improvements

### Completed
- [x] Project folder layout, root/backend/frontend `.env.example`, `.gitignore`, `README.md`, `AI_LOG.md`
- [x] NestJS strict TypeScript API (`src/main.ts`) and separate worker (`src/worker.ts`)
- [x] MongoDB Mongoose schemas & compound unique indexes (including `{ organisationId: 1, name: 1 }` on `campaigns` and `{ organisationId: 1, email: 1 }` on `contacts`)
- [x] JWT authentication, global `JwtAuthGuard` → `TenantGuard` → `RolesGuard` (`ADMIN` / `MEMBER`), and idempotent `seed.ts`
- [x] Contacts API (list, tag filter, create with `409` duplicate check, opt-out toggle)
- [x] Campaigns API (create, list, details, paginated deliveries, launch/pause/resume/cancel, completion detection)
- [x] Template renderer & opt-out checks at launch and send time
- [x] Mock notification provider (~70% success, ~10% 429 + `Retry-After`, ~10% 500, ~10% slow)
- [x] Two-layer idempotency, retries (max 5), exponential backoff, `Retry-After`, crash recovery, stale lock reclamation
- [x] Multi-tenant fairness (atomic Redis Lua per-org in-flight semaphore)
- [x] SSE live progress endpoint (`GET /campaigns/:id/events`) backed by Redis Pub/Sub
- [x] `GET /health`, multi-stage backend `Dockerfile`, and `docker-compose.yml` (`mongodb`, `redis`, `backend-api`, scalable `backend-worker`)
- [x] Automated Jest tests covering **all 5 required scenarios** (3 suites, 22/22 passing)
- [x] Next.js 15 App Router frontend (`/login`, `/dashboard`, `/contacts`, `/campaigns/new`, `/campaigns/[id]`) with JWT auth protection, role-aware controls (`ADMIN` / `MEMBER`), `fetch()` SSE live progress, personalized Message Template card (with time-based greeting fallback), loading skeletons, and inline `403`/`409` error handling (`tsc --noEmit`: 0 errors)

### Not Yet Completed
- [ ] Live end-to-end Docker Compose smoke test across all containers (`docker compose up -d --build --scale backend-worker=3`, verifying live SSE stream, crash recovery, and multi-org fairness under load)
- [ ] Bonus CSV contact import endpoint
- [ ] Next.js `npm run build` / `npm run lint` production build check and optional frontend service in `docker-compose.yml`

### Future Improvements (With Additional Time)
- Implement a **transactional outbox** pattern between MongoDB delivery creation and BullMQ enqueueing so launch is crash-safe if Redis fails mid-request
- Move to **per-org fair queues / BullMQ Pro Groups** to eliminate polling overhead under huge single-tenant backlogs
- Add **Testcontainers / integration tests** exercising real MongoDB + Redis + multiple concurrent worker processes (crash recovery & noisy-neighbor benchmark script)
- Add **CSV contact import** with partial error/duplicate summary, **API rate limiting**, and **structured logging / OpenTelemetry tracing**
