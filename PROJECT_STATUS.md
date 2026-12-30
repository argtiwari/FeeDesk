# Project status

## Phase 06B.3 — Reporting audit

- Integrated the audited payment ledger at `96db9ef`. The [nine read-only reports](docs/financial-reports-rpc.md) reconcile event gross, reversals and refunds. Operator totals include refunds, mixed credit allocations appear once, and reversal codes stay private.
- Added detail cursors, scoped reminder contacts, real receipt upgrade fixtures, raw reconciliation checks and scale tests. The disposable concurrency harness observes the competing backend and retains the time-sensitive expiry test.
- Draft only. Hosted staging, restore evidence and production rollout remain pending.

## Phase 01A — Foundation

- [x] Inspect the README-only baseline and establish permanent engineering rules.
- [x] Configure Next.js static export, strict TypeScript, Tailwind and shadcn/ui.
- [x] Add design tokens, a responsive shell and a temporary foundation preview.
- [x] Configure ESLint, Prettier, Vitest, Playwright and pull request validation.
- [x] Document setup and environment boundaries.
- [x] Build the production export and test its pages at 320, 390, 768 and 1440 pixels.

- [x] Merge PR #1 and verify main.

## Phase 01B — Interactive prototype

- [x] Replace the temporary overview with a mobile-first dashboard and navigation.
- [x] Connect student, payment and overdue views to one fictional dataset.
- [x] Add simulated review, receipt and reminder previews and read-only secondary modules.
- [x] Expand automated coverage to eight routes and seven viewport widths.

- [x] Harden search, payment editing, filtered balances and mobile edge cases on PR #2.
- [x] Merge PR #2 into main.

## Phase 01D.1 — MyFeeDesk marketing and brand

- [x] Add the folded M identity, locally hosted fonts, icons and social preview.
- [x] Publishable static homepage with register comparison, real product previews, demo and planned features, launch pricing and FAQs.
- [x] Separate demo layout under `/demo/`, legacy bookmark forwarding and return navigation.
- [x] Add canonical metadata, sitemap, robots directives and an automated static export check.
- [x] Extend browser coverage for responsive marketing, keyboard navigation and demo entry and exit.
- [x] Merge PR #3 and verify the post-merge workflow and automatic Pages check.

## Phase 01D.2 — Interactive marketing

- [x] Add a separate in-memory register simulation, review, receipt and reset on the homepage.
- [x] Add billing controls and calculator using the central pricing configuration.
- [x] Support optional WhatsApp click-to-chat links. Leave them hidden by default.
- [x] Extend unit and responsive browser coverage. Keep the approved demo independent and the site English-only.

- [x] Merge PR #4 into main.

## Phase 02A — Supabase foundation

- [x] Add nine tables, tenant constraints, restricted grants, RLS, audit events and atomic student and role limits.
- [x] Add independent student numbering, accountant admissions, tenant student keys and audited subscription terms with read-only expiry.
- [x] Test two institutes and competing writers in disposable PostgreSQL and document future hosted setup and recovery.

- [x] Merge PR #5. The owner reports both hosted migrations applied and metadata checks passed.

## Phase 02C — Hosted verification preparation

- [x] Prepare isolated Auth and Data API checks with separate staging fixture setup and guarded cleanup.

- [x] Merge PR #6. The owner reports all four hosted verification groups passed and staging SQL cleanup completed.

## Phase 03A — Authentication and protected workspace

- [x] Add optional email/password sign-in, SDK-managed sessions and a protected static shell.
- [x] Read the authenticated user's profile and active institute memberships under existing RLS. Keep demo data separate.
- [x] Add simulated authentication browser tests and static export checks.

- [x] PR #7 merged. Owner confirmed staging login, session persistence, logout and protected access.

## Phase 03B — Institute onboarding

- [x] Add optional registration, email confirmation, pending status and owner-only approval. See [staging guide](docs/onboarding.md).
- [x] Test onboarding in disposable PostgreSQL and with simulated Auth.
- [x] PR #8 merged at `650dfdf`. The owner verified real registration, email confirmation, pending approval, manual SQL approval and authenticated dashboard access in hosted staging.
- Production registration stays disabled. Production migration and email setup require separate approval.

## Phase 03C — Account security, profile and institute settings

- [x] Support the unmodified Supabase reset email via PKCE and keep optional custom template support.
- [x] Start from merged PR #9. Add recovery and password management, profile and institute details, branding and plan usage.
- [x] Prepare migration 00400 and the private logo Edge Function. Validate locally with PostgreSQL and simulated services.
- [x] Owner verified staging 00400, recovery, password change, global logout after refresh, settings and private logo lifecycle.
- [ ] Complete the [combined rehearsal](supabase/verification/README.md) after recovery evidence and separate approval. Production registration stays disabled. Signature images are deferred.

## Student management preview

- Development only at `/prototype/students/`. Fictional in-memory records, initials and a printable physical photo box. Never enter real student details. No student image handling or backend writes.

## Classes and batches preview

- Development only at `/prototype/classes/`. Admissions and transfers share the student directory's in-memory store. One current batch per active student. Transfer preserves identity and records history. Role switches are fictional previews, never authorization.
- With Playwright Chromium installed, run `npm run dev -- --hostname 127.0.0.1 --port 4312` and in another terminal run `node scripts/check-prototypes.mjs`. This exercises the two development routes. The normal Playwright suite uses only the production export.
- Before production wiring, require tenant-scoped constraints, transactional capacity and history checks, and server-enforced permissions. The owner confirmed Starter remains at **250** students (proposed 199 reduction cancelled). Free stays at **49** and Growth at **750**.

## Phase 04B.1 — Student lifecycle database

- PR #15 merged at `b5648f4` with RPC-only writes, version checks, scoped retries, directory counts and admin enrollment history. See the [frontend contract](docs/student-rpc.md).
- Local upgrade and rollback coverage includes legacy identities, timestamps, audit history and numbering. Hosted rollout remains pending. Reconcile 00400 and 00500 before 00600.

## Phase 04B.2 — Student workspace integration

- The authenticated Students section uses all nine [student RPCs](docs/student-rpc.md). The real directory and development preview share presentation components only. Print templates, import tools and sample data remain in development.
- Leave `NEXT_PUBLIC_STUDENTS_ENABLED` unset or false in production. It is a build-time flag separate from Classes. CI enables it with intercepted Auth and Data API fixtures. No hosted verification is implied.
- Student writes use the current session and office. A retry within the active form reuses its request key and payload. On a reload or session change, check the directory and history before resubmitting. No personal drafts or keys are persisted. Profile history displays the latest 50 events available to admins.
- Pending separate approval, verify migration order, backups and staging access before enabling a staging build. Check both roles, tenant isolation, concurrent edits, seat limits and retry reconciliation with real staging sessions.

The Students and Classes flags are independent. Keep both off in production. CI uses an intercepted shared roster to check that enrollment changes update usage and batch counts across workspaces.

## Phase 05B.1 — Classes and batches database

- Draft 00500 includes guarded enrollment, legacy upgrade and rollback fixtures, and concurrent admission tests. See the [database guide](docs/database.md).
- PRs #16 and #17 connected Classes and Students behind independent flags. Hosted 00500 and 00600 validation remains pending.

## Phase 06A — Fee management preview

- PR #14 shares the in-memory student and batch store. The development routes are `/prototype/fees/`, `/prototype/collect/`, `/prototype/pending/` and `/prototype/receipts/`. Refresh resets the fictional ledger. No real transactions or database writes.
- Run `node scripts/check-fees.mjs` and `node scripts/check-prototypes.mjs` against the development server on port 4312 with Playwright Chromium installed. The fee test fixes the browser clock to December 2026 to match the examples.
- Current outstanding excludes upcoming periods. Gross collections exclude cancellations and credit applications. Refunds are separate. Credit applied plus fresh funds must equal fee allocations plus new credit.
- Only fully funded, previously unpaid future tuition months qualify for the configured advance discount. Round the combined amount once in paise. Excess funds become visible credit. A positive late fee is fixed on the first payment that includes it. Active receipt allocations carry both adjustments so cancellation can restore dues.
- Prospective tuition uses the latest applicable student, batch or class rate on the due date. Existing charges stay unchanged. Parent statements omit private adjustment reasons.
- Admin can waive unpaid late fees with a reason. The statement keeps the assessment and dated waiver separate. Reprints preserve the balance at payment.
- Before backend integration, define posting dates for historical adjustments. Persistent idempotency, concurrent transactions and authorization require separate backend work.

## Phase 06B.1 — Financial database & fee generation engine

- Draft PR adds `20261229000700_fee_generation_foundation.sql` with tenant-scoped integer-paise financial tables, fee categories, billing settings, versioned late-fee policies, effective-dated fee rules, concessions, waivers, permanent fee charges, financial idempotency, and audit history. See [docs/fee-rpc.md](docs/fee-rpc.md).
- Supports manual (default) and automatic monthly tuition generation (no hosted scheduler), preview hash revalidation, mid-month transfer history lookup, explicit zero vs missing fee configuration, and duplicate-charge prevention.
- Payment collection, receipt issuance (`RCP-YYYY-YY-00001`), advance discount awarding, refunds, and reversals remain Phase 06B.2.

## Phase 06B.2 — Payment ledger review

- PR #19 adds transactional receipts, credit movements, refunds, corrections and reconciliation. See [payment RPCs](docs/payment-rpc.md) for member access and period reporting.
- Hosted migration and frontend activation remain pending. Rehearse backup and restore, reconcile the migration sequence and verify access on staging first.
