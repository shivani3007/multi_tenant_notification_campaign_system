# Relay – Multi-Tenant Notification Campaign System

A multi-tenant notification campaign management system built with **NestJS**, **Next.js (App Router)**, **MongoDB (Mongoose)**, **Redis (BullMQ)**, **JWT**, **Tailwind CSS**, and **Server-Sent Events (SSE)**.

## Project Structure

- `multi_tenant_notification_system_backend/` — NestJS API and separate background worker
- `multi_tenant_notification_system_frontend/` — Next.js App Router web interface
- `docker-compose.yml` — Local infrastructure (currently MongoDB + Redis; API and worker services will be added next)
- `.env.example` — Template for required environment variables
- `AI_LOG.md` — Log of AI tools, prompts, and fixes made during development

## Local Infrastructure Setup

1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
2. Start MongoDB and Redis:
   ```bash
   docker compose up -d
   ```
3. Check service health:
   ```bash
   docker compose ps
   ```

## Status

- [x] Project folder layout and root configuration
- [x] Local MongoDB (with auth & named volume) and Redis Docker configuration
- [ ] Backend NestJS scaffold, schemas, auth, RBAC, and seed script
- [ ] BullMQ queue, separate worker process, retries, idempotency, and fairness
- [ ] SSE real-time progress stream
- [ ] Frontend Next.js pages
- [ ] Automated tests
- [ ] API & worker services in `docker-compose.yml`

## Architecture & Limitations

_To be completed as the backend and frontend are implemented._

## Completed vs. Incomplete / Future Improvements

_To be completed before submission._
