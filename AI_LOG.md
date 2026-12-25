# AI Usage Log

This document records how AI coding assistants were used while building **Relay – Multi-Tenant Notification Campaign System**, including real examples where AI-generated code or design was incorrect or incomplete and how those issues were identified and corrected.

## AI Tools Used

- **Antigravity (Gemini)** — architecture planning, scaffolding, NestJS backend modules, BullMQ worker, Jest tests, Dockerfile/Compose, and documentation.

## Example Prompts Used

1. _"Just give me planning for this whole project. Do not code anything right now, just give me step by step planning to complete this project."_
2. _"now move ahead with step 2, add composite unique index in campaigns table on both keys (organisationId, name)"_
3. _"now move ahead with step 3's 1st task :- Multi-Tenant Isolation & RBAC and roles i have changes to :- ADMIN and MEMBER so take it accordingly"_
4. _"go ahead with automated tests tasks in backend — write tests for the 5 required scenarios"_
5. _"move on to /health + backend Dockerfile + docker-compose.yml (api & worker)"_

---

## Issues Caught and Corrected in AI-Generated Code

### Issue 1: Mongoose 8 `Model<TDocument>` vs `Schema<T>` Type Mismatch in `seed.ts`
- **What the AI generated:** Registered models in `src/database/seed.ts` using `mongoose.model<OrganisationDocument>(Organisation.name, OrganisationSchema)` (and the same for `UserDocument` and `ContactDocument`).
- **Problem:** In Mongoose 8, NestJS's `SchemaFactory.createForClass(Organisation)` returns `Schema<Organisation>`, not `Schema<HydratedDocument<Organisation>>`. This caused three `TS2345` errors (`Types of property 'add' are incompatible` / `toBSON()` missing Document methods).
- **How I identified it:** Editor diagnostics and running `tsc --noEmit` inside `multi_tenant_notification_system_backend/`.
- **How I fixed it:** Replaced the registrations with a typed `getOrCreateModel<T>(name: string, schema: mongoose.Schema<T>): Model<T>` helper matching `Schema<T>`, changed `orgMap` to `Map<string, Types.ObjectId>`, removed the unused `*Document` imports, and verified `tsc --noEmit` reported **0 errors**.

### Issue 2: Incorrect Relative Import Paths in `mock-notification.provider.ts`
- **What the AI generated:** Imported `./errors/notification-provider.errors` and `./interfaces/notification-provider.interface` using `../errors/...` and `../interfaces/...` inside `src/notifications/mock-notification.provider.ts`.
- **Problem:** Because `mock-notification.provider.ts` lives directly inside `src/notifications/` (the same folder containing `errors/` and `interfaces/`), both imports resolved one directory too high and failed TypeScript compilation (`TS2307`).
- **How I identified it:** Running `tsc --noEmit` immediately after creating the module.
- **How I fixed it:** Updated both relative imports to `./errors/notification-provider.errors` and `./interfaces/notification-provider.interface`, then re-ran `tsc --noEmit` to confirm **0 errors**.

### Issue 3: BullMQ v5 Custom `jobId` Colon Restriction & `removeOnComplete` Pause/Resume Bug
- **What the AI generated / initially planned:**
  1. Initial plan specified using `idempotencyKey` (`${campaignId}:${contactId}`) directly as the BullMQ `jobId`.
  2. Initial `buildDeduplicatedJobOptions()` omitted `removeOnComplete: true`.
- **Problem:**
  1. BullMQ v5 rejects custom `jobId` strings containing `:` (throwing `Custom Id cannot contain :` at runtime because Redis keys use `:` as a separator).
  2. With BullMQ's default `removeOnComplete: false`, a job that completed cleanly while a campaign was `PAUSED` would stay in Redis under that `jobId`, causing `resume()`'s `queue.addBulk()` to silently ignore re-enqueueing that still-`QUEUED` delivery.
- **How I identified it:** Reviewing BullMQ v5 job lifecycle behavior while implementing `queue.constants.ts` and `delivery.worker.ts`.
- **How I fixed it:** Added `buildBullMqJobId()` to translate `:` → `__` for BullMQ `jobId`s (while preserving `${campaignId}:${contactId}` as the canonical MongoDB `idempotencyKey`), set `removeOnComplete: true` in `buildDeduplicatedJobOptions()`, and added a unit test verifying `buildBullMqJobId()` never contains `:`. Duplicate-send prevention remains guaranteed by MongoDB's unique `idempotencyKey` index and atomic `claimForProcessing()`.

### Issue 4: Missing Note on In-Memory Provider Dedup Across Scaled Workers
- **What the AI initially suggested:** Described `MockNotificationProvider`'s in-memory `Map<string, string>` ledger as a general second-layer duplicate guard.
- **Problem:** An in-memory `Map` is per-process and does not share state across horizontally scaled worker containers (`--scale backend-worker=3`).
- **How I identified it:** Reviewing multi-worker concurrency guarantees before finalizing `README.md`.
- **How I fixed it:** Documented explicitly in `README.md` that cross-worker duplicate prevention is enforced by MongoDB's unique `idempotencyKey` index + atomic conditional `claimForProcessing()`, while the provider's in-memory ledger serves only as a single-process safeguard.
