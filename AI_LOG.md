# AI Usage Log

This document records how AI coding assistants were used while building **Relay – Multi-Tenant Notification Campaign System**, including real instances where AI-generated code or design was incorrect, incomplete, or mismatched requirements, and how each issue was identified and corrected.

## AI Tools Used

- **Antigravity (Gemini)** — architecture planning, folder layout, NestJS backend API and separate BullMQ worker, MongoDB/Mongoose schemas & seed script, Jest automated tests, Dockerfile/Docker Compose setup, Next.js App Router frontend, and documentation.

## Example Prompts Used During Development

1. _"Just give me planning for this whole project. Do not code anything right now, just give me step by step planning to complete this project."_
2. _"Okay now start with 1st step, right now only create folder layout for the project... dont do anything else right now only create folder structure and project root level files and configuration for mongodb."_
3. _"now move ahead with step 2, add composite unique index in campaigns table on both keys (organisationId, name)"_
4. _"now move ahead with step 3's 1st task :- Multi-Tenant Isolation & RBAC and roles i have changes to :- ADMIN and MEMBER so take it accordingly"_
5. _"go ahead with automated tests tasks in backend — write tests for the 5 required scenarios"_
6. _"move on to /health + backend Dockerfile + docker-compose.yml (api & worker)"_
7. _"now start with frontend: login, dashboard, contacts, campaigns — complete all pages with api integration and all, whole frontend"_
8. _"fix message template issue, whoever person is logged in, if that person's name is in campaign, then on the message template their name should display in this message 'Hello {{name}}, your appointment is scheduled for {{date}}.' not static word 'name'. if i am Admin or another person who has no pending appointment reminder then message should be Hello Good morning or good afternoon according to time. fix in frontend only."_
9. _"update README.md file's Not Yet Completed section"_

---

## Issues Caught and Corrected in AI-Generated Code

### Issue 1: Raw Static `{{name}}` and `{{date}}` Shown in Message Template Card (Frontend)
- **What the AI generated:** On `/campaigns/[id]` (`src/app/campaigns/[id]/page.tsx`), the **Message Template** card rendered `campaign.messageTemplate` verbatim (displaying literal `Hello {{name}}, your appointment is scheduled for {{date}}. {{name}}`).
- **Problem:** Users saw raw placeholder tokens like `{{name}}` and `{{date}}` instead of a personalized message for the logged-in user or a clean greeting when no reminder applied to them.
- **How I identified it:** Visually inspecting the running campaign details page in the browser (captured via screenshot) and noticing static `{{name}}` / `{{date}}` text.
- **How I fixed it:** Instructed the AI to update only the frontend card so that:
  - When the logged-in user matches a contact with an active/sent delivery in the campaign (or a matching `DRAFT` target contact), it displays the backend's `renderedMessage` or substitutes all `{{name}}`, `{{email}}`, and `{{date}}` placeholders dynamically (falling back to `TBD` if `date` is missing).
  - When an `ADMIN` or any user without a pending appointment reminder views the campaign, it displays a time-based greeting (`Hello Good morning`, `Hello Good afternoon`, or `Hello Good evening`) with a subtle caption.
  - Verified with `tsc --noEmit` (**0 errors**).

### Issue 2: Role Names Initially Generated as `ORG_ADMIN` / `ORG_MEMBER` Instead of `ADMIN` / `MEMBER`
- **What the AI generated:** Initially defined the `Role` enum values as `'ORG_ADMIN'` and `'ORG_MEMBER'`.
- **Problem:** The application convention required concise role values `'ADMIN'` and `'MEMBER'` across JWT payloads, database records, RBAC error messages, and frontend UI checks/badges.
- **How I identified it:** Reviewing `src/common/enums/role.enum.ts` during Step 3 planning.
- **How I fixed it:** Changed the enum values in `src/common/enums/role.enum.ts` to `Role.ORG_ADMIN = 'ADMIN'` and `Role.ORG_MEMBER = 'MEMBER'`, then instructed the AI to align `RolesGuard`, automated RBAC tests, `README.md`, and the entire Next.js frontend (`UserRole = 'ADMIN' | 'MEMBER'`, navbar role pill, login quick-fill buttons, and role-aware campaign action buttons).

### Issue 3: Mongoose 8 `Model<TDocument>` vs `Schema<T>` Type Mismatch in `seed.ts`
- **What the AI generated:** Registered models in `src/database/seed.ts` using `mongoose.model<OrganisationDocument>(Organisation.name, OrganisationSchema)` (and the same for `UserDocument` and `ContactDocument`).
- **Problem:** In Mongoose 8, NestJS's `SchemaFactory.createForClass(Organisation)` returns `Schema<Organisation>`, not `Schema<HydratedDocument<Organisation>>`. This caused three `TS2345` errors (`Types of property 'add' are incompatible` / `toBSON()` missing Document methods).
- **How I identified it:** Editor diagnostics and running `tsc --noEmit` inside `multi_tenant_notification_system_backend/`.
- **How I fixed it:** Replaced the registrations with a typed `getOrCreateModel<T>(name: string, schema: mongoose.Schema<T>): Model<T>` helper matching `Schema<T>`, changed `orgMap` to `Map<string, Types.ObjectId>`, removed the unused `*Document` imports, and verified `tsc --noEmit` reported **0 errors**.

### Issue 4: Incorrect Relative Import Paths in `mock-notification.provider.ts`
- **What the AI generated:** Imported `./errors/notification-provider.errors` and `./interfaces/notification-provider.interface` using `../errors/...` and `../interfaces/...` inside `src/notifications/mock-notification.provider.ts`.
- **Problem:** Because `mock-notification.provider.ts` lives directly inside `src/notifications/` (the same folder containing `errors/` and `interfaces/`), both imports resolved one directory too high and failed TypeScript compilation (`TS2307`).
- **How I identified it:** Running `tsc --noEmit` immediately after creating the module.
- **How I fixed it:** Updated both relative imports to `./errors/notification-provider.errors` and `./interfaces/notification-provider.interface`, then re-ran `tsc --noEmit` to confirm **0 errors**.

### Issue 5: BullMQ v5 Custom `jobId` Colon Restriction & `removeOnComplete` Pause/Resume Bug
- **What the AI generated / initially planned:**
  1. Initial plan specified using `idempotencyKey` (`${campaignId}:${contactId}`) directly as the BullMQ `jobId`.
  2. Initial `buildDeduplicatedJobOptions()` omitted `removeOnComplete: true`.
- **Problem:**
  1. BullMQ v5 rejects custom `jobId` strings containing `:` (throwing `Custom Id cannot contain :` at runtime because Redis keys use `:` as a separator).
  2. With BullMQ's default `removeOnComplete: false`, a job that completed cleanly while a campaign was `PAUSED` would stay in Redis under that `jobId`, causing `resume()`'s `queue.addBulk()` to silently ignore re-enqueueing that still-`QUEUED` delivery.
- **How I identified it:** Reviewing BullMQ v5 job lifecycle behavior while implementing `queue.constants.ts` and `delivery.worker.ts`.
- **How I fixed it:** Added `buildBullMqJobId()` to translate `:` → `__` for BullMQ `jobId`s (while preserving `${campaignId}:${contactId}` as the canonical MongoDB `idempotencyKey`), set `removeOnComplete: true` in `buildDeduplicatedJobOptions()`, and added a unit test verifying `buildBullMqJobId()` never contains `:`. Duplicate-send prevention remains guaranteed by MongoDB's unique `idempotencyKey` index and atomic `claimForProcessing()`.

### Issue 6: Missing Note on In-Memory Provider Dedup Across Scaled Workers
- **What the AI initially suggested:** Described `MockNotificationProvider`'s in-memory `Map<string, string>` ledger as a general second-layer duplicate guard.
- **Problem:** An in-memory `Map` is per-process and does not share state across horizontally scaled worker containers (`--scale backend-worker=3`).
- **How I identified it:** Reviewing multi-worker concurrency guarantees before finalizing `README.md`.
- **How I fixed it:** Documented explicitly in `README.md` that cross-worker duplicate prevention is enforced by MongoDB's unique `idempotencyKey` index + atomic conditional `claimForProcessing()`, while the provider's in-memory ledger serves only as a single-process safeguard.
