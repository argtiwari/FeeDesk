# Project status

> **Last updated:** 2026-12-30<br>
> **Baseline `main`:** `8796458a5f0cadc10028e54abbf65b0a194ec361` (`8796458`, post-merge of PR #18)  
> **Evidence labels used below:**
>
> - **Verified (repo / CI):** Checked directly against repository files, Git history, or GitHub Actions runs.
> - **Owner-reported (hosted staging):** Reported as verified by the project owner in a hosted staging environment; not independently re-run by CI.
> - **Planned / Not yet implemented:** Approved scope or roadmap item with no merged implementation yet.

## Approved Subscription Limits (Current & Unchanged)

| Plan    | Active students | Admins | Accountants | Monthly (INR) | Yearly (INR) |
| ------- | --------------: | -----: | ----------: | ------------: | -----------: |
| Free    |              49 |      1 |           0 |            ₹0 |           ₹0 |
| Starter |             250 |      1 |           1 |          ₹499 |       ₹4,999 |
| Growth  |             750 |      1 |           3 |          ₹999 |       ₹9,999 |

- The earlier proposed Starter reduction from 250 to 199 was **cancelled** by the owner. `src/lib/pricing.ts`, `supabase/migrations/20261224000100_foundation.sql`, and `docs/database.md` all agree on **49 / 250 / 750**.
- Pricing amounts and tier feature assignments remain deferred until product completion (`src/lib/feature-config.ts`).

## Merged Phases (`main` at `8796458`)

### Phase 01A — Foundation (PR #1, merged `3f56737`)

- [x] **Verified (repo / CI):** Next.js App Router static export, strict TypeScript, Tailwind CSS, shadcn/ui, design tokens, responsive shell, ESLint, Prettier, Vitest, Playwright, and GitHub Actions validation.

### Phase 01B — Interactive prototype (PR #2, merged `e13a0b6`)

- [x] **Verified (repo / CI):** Mobile-first dashboard and 7 secondary demo modules connected to one fictional dataset, simulated review/receipt/reminder previews, responsive checks across 7 viewport widths.

### Phase 01D.1 — MyFeeDesk marketing and brand (PR #3, merged `1f2ad30`)

- [x] **Verified (repo / CI):** Folded blue M identity (`public/brand`), locally hosted fonts, icons, social preview, static homepage at `/`, separate noindex demo at `/demo/`, legacy bookmark forwarding, canonical metadata, sitemap, robots directives, and `scripts/verify-export.mjs`.

### Phase 01D.2 — Interactive marketing (PR #4, merged `724c9fa`)

- [x] **Verified (repo / CI):** Independent homepage register simulation, synchronized billing controls and pricing calculator (`src/lib/pricing.ts`), optional `NEXT_PUBLIC_WHATSAPP_NUMBER` enquiry links (hidden by default).

### Phase 02A — Supabase foundation (PR #5, merged `20bcf80`)

- [x] **Verified (repo / CI):** Migrations `20261224000100_foundation.sql` and `20261224000200_admissions_and_terms.sql` adding tenant tables, RLS, restricted grants, audit logs, atomic student/role limits, independent student numbering, and audited subscription terms with read-only expiry.
- [x] **Owner-reported (hosted staging):** Both migrations applied and metadata checks passed.

### Phase 02C — Hosted verification preparation (PR #6, merged `ec9a5ad`)

- [x] **Verified (repo / CI):** Offline staging fixture generator (`supabase/verification/prepare.mjs`) and guarded manual Auth/Data API runner (`check.mjs` / `check.ps1`).
- [x] **Owner-reported (hosted staging):** All four hosted verification groups passed and staging SQL cleanup completed.

### Phase 03A — Authentication and protected workspace (PR #7, merged `9482a45`)

- [x] **Verified (repo / CI):** Optional `/login/` and `/app/` static shells using `@supabase/supabase-js` with PKCE, RLS-scoped membership reads, role-aware navigation, and simulated Auth browser tests.
- [x] **Owner-reported (hosted staging):** Login, session persistence, logout, and protected access confirmed.

### Phase 03B — Institute onboarding (PR #8 `650dfdf`, follow-up PR #9 `6aaedb0`)

- [x] **Verified (repo / CI):** Migration `20261224000300_onboarding.sql`, opt-in `/register/` flow (`NEXT_PUBLIC_REGISTRATION_ENABLED`), PKCE email verification, pending review screen, and `fee_private.approve_application`. Follow-up PR #9 improved email correction and short desktop layouts.
- [x] **Owner-reported (hosted staging):** Real registration, email confirmation, pending approval, manual SQL approval, and authenticated dashboard access verified.
- [ ] **Production:** Registration remains disabled pending launch approval, custom SMTP setup, and production migration review.

### Phase 04A — Student management UI prototype (PR #11, merged `308eab0`)

- [x] **Verified (repo / CI):** Development-only `/prototype/students/` (`*.dev.tsx`, excluded from production export). Fictional in-memory records, Smart Hybrid admission, sibling suggestions, CSV import preview, A4 print layout with physical photo box (no student image storage in MVP).

### Phase 05A — Classes and batches UI prototype (PR #12, merged `61c62ac`)

- [x] **Verified (repo / CI):** Development-only `/prototype/classes/` (`*.dev.tsx`, excluded from production export). Shares in-memory store with `/prototype/students/`, enforces single active batch per student, batch transfers, and role preview (fictional only).

### Phase 05B.1 — Sessions, classes and batches database foundation (PR #13, merged `a9b8e08`)

- [x] **Verified (repo / CI):** Migration `20261226000500_classes_batches_foundation.sql` with tenant/session/class composite foreign keys, normalized name uniqueness, single default batch per class, archive/restore lifecycle protection, preflight `preflight_05b1.sql`, legacy upgrade/rollback tests, and concurrency tests.
- [ ] **Hosted rollout:** Pending migration ledger reconciliation with PR #10 (`000400`) and owner approval.

### Phase 06A — Fee management, collection, receipts and ledger UI prototype (PR #14, merged `c657679`)

- [x] **Verified (repo / CI):** Development-only `/prototype/fees/`, `/prototype/collect/`, `/prototype/pending/`, and `/prototype/receipts/` (`*.dev.tsx`, excluded from production export). Covers fee rules, joining policies, concessions/waivers, late fees (default OFF), fast collection, split/partial/advance payments, A4/A4-dual/A5/thermal receipts, cancelled receipt watermark, statements, and duplicate warnings.
- Run locally via `npm run dev -- --hostname 127.0.0.1 --port 4312` with `node scripts/check-prototypes.mjs` and `node scripts/check-fees.mjs`.

### Phase 04B.1 — Student lifecycle database (PR #15, merged `b5648f4`)

- [x] **Verified (repo / CI):** Migration `20261228000600_student_lifecycle.sql` with RPC-only writes (`admit_student`, `update_student_profile`, `transfer_student_batch`, `deactivate_student`, `reactivate_student`), optimistic `version` checks, actor-scoped idempotency with SHA-256 payload fingerprints, append-only `student_enrollment_events` with honest `baseline` rows, bounded reads (`search_students`, `student_counts`, `check_student_duplicates`, `get_student_profile`), `preflight_04b1.sql`, upgrade/rollback, and concurrency tests. Contract: [docs/student-rpc.md](docs/student-rpc.md).
- [ ] **Hosted rollout:** Pending reconciliation with PR #10 (`000400`) and staging approval.

### Phase 05B.2 — Real classes and batches frontend integration (PR #16, merged `6337dc7`)

- [x] **Verified (repo / CI):** Authenticated Classes workspace using all nine hierarchy RPCs behind build-time flag `NEXT_PUBLIC_CLASSES_ENABLED` (default `false`), guided first-time setup, `student_counts`-bracketed occupancy scanning without 1,000-row truncation, and simulated browser E2E tests.
- [ ] **Hosted rollout:** Keep flag disabled in production until staging verification completes.

### Phase 04B.2 — Real student management frontend integration (PR #17, merged `30e10b1`)

- [x] **Verified (repo / CI):** Authenticated Students workspace using all nine student RPCs behind build-time flag `NEXT_PUBLIC_STUDENTS_ENABLED` (default `false`), shared enrollment and occupancy verification with Classes, duplicate confirmation, optimistic conflict handling, same-request retry key reuse, and latest 50 admin enrollment events.
- [ ] **Hosted rollout:** Keep flag disabled in production until staging verification completes.

### Phase 06B.1 — Financial database and fee generation engine (PR #18, merged `8796458`)

- [x] **Verified (repo / CI):** Migration `20261229000700_fee_generation_foundation.sql` with tenant-safe integer-paise financial tables, effective-dated fee rules (`student → batch → class`), explicit zero vs missing config, mid-month transfer resolution via enrollment history, joining/pro-rata/anniversary/free-last-N-days rules, concessions, append-only waivers, versioned late-fee policies, manual (default) and gated internal automatic monthly generation (`fee_private.execute_automatic_fee_generation`, revoked from all client/service roles), populated two-institute upgrade/rollback tests, and concurrency tests. Contract: [docs/fee-rpc.md](docs/fee-rpc.md).
- [ ] **Hosted rollout:** Pending PR #10/`000800`/`000900` sequence review and staging approval. No scheduler/cron is active.

## Open & Draft Pull Requests (Not Yet Merged)

| PR  | Branch                                | Base                           | Head Commit                | Status                                 | CI (Verified)                                                                                | Summary                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------- | ------------------------------ | -------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #10 | `feat/account-institute-settings`     | `main` (`8796458` merged in)   | `6958c6b`                  | **OPEN** (Ready; awaiting approval)    | Validate passed [52501437212](https://github.com/argtiwari/FeeDesk/actions/runs/52501437212) | Phase 03C: password recovery (PKCE), password changes, profile/institute settings, `20261224000400_account_settings.sql`, `institute-logo` Edge Function, `plan_usage`, updated staging verifier. **Owner reported `00400` and Edge Function verified on staging; recovery/email/partial-failure checks still gated before merge.**                                                                                      |
| #19 | `feat/payment-ledger-database`        | `main`                         | `96db9ef`                  | **DRAFT** (independent audit complete) | Validate passed [52571298179](https://github.com/argtiwari/FeeDesk/actions/runs/52571298179) | Phase 06B.2: `20261230000800_payment_ledger.sql` — transactional collection, `lock_student_write` + post-wait expiry check, preview hash binding balances & `include_future`, actor-bound idempotency, restricted direct reads & Admin-only refund/correction RLS, composite credit-origin FK, source-receipt-only advance discount provenance, event-based `get_financial_reconciliation` + strengthened `is_balanced`. |
| #20 | `feat/financial-reports-database`     | `feat/payment-ledger-database` | `9f77f64`                  | **DRAFT** (independent audit complete) | Validate passed [52677346869](https://github.com/argtiwari/FeeDesk/actions/runs/52677346869) | Phase 06B.3: `20261231000900_financial_reports.sql` — read-only dashboard, pending fees directory (cursor paginated), student statements, transaction-event collection reports, 11-scenario `R4` reconciliation suite.                                                                                                                                                                                                   |
| #21 | `docs/project-handover-documentation` | `main`                         | `08566de` (prior snapshot) | Draft                                  | Validate passed `52676650839` before this update                                             | Recheck the new head before approval.                                                                                                                                                                                                                                                                                                                                                                                    |
| #22 | `chore/ci-reliability`                | `main`                         | `c0c8919`                  | Draft                                  | Validate passed `52677076977`                                                                | Workflow only.                                                                                                                                                                                                                                                                                                                                                                                                           |

## Completed independent audits

The owner supplied these prior independent audit results. GitHub confirms both exact heads and successful Validate runs (database, prototype and WebKit). Hosted behavior remains a separate gate.

- **#19** at `96db9ef873369a837a0e1ef77f5048828896e454` corrected 11 defects. PostgreSQL 17 and 18 passed with 32 concurrency scenarios per version, zero reconciliation difference, intact receipt snapshots and verified migration and transaction rollback.
- **#20** at `9f77f6494177b33e9581a00a31ee0f5498bf6693` corrected 11 findings across nine reporting RPCs. PostgreSQL 17 and 18 passed, including reconciliation, confidentiality and security checks and scale testing through 1,050 students. This head includes the audited #19 commit.

Use targeted verification for changed code or new evidence. PR #22 (`c0c8919`, draft) passed Validate [52677076977](https://github.com/argtiwari/FeeDesk/actions/runs/52677076977). It raises WebKit to 25 minutes and database to 10 minutes, keeps Chromium at 15 minutes and allows two attempts per install step. Tests run once. The workflow has read-only contents access and no deploy step.

## Owner-Reported Hosted Staging Evidence (Separate from Repo / CI Verification)

> The items below were **reported by the project owner** from hosted staging and have **not** been independently re-verified by CI or automated agent access.

- **Hosted staging migration cutoff:** Through `20261224000400_account_settings.sql` (`00400`, PR #10).
- **Hosted PostgreSQL version:** `17.12`.
- **Encrypted application backup:** Taken covering `public` + `fee_private` schemas.
- **Local restore rehearsal:** Passed for the application dump (`public` + `fee_private`).
- **Institute logo backup:** Prepared separately from the SQL backup.
- **Still UNVERIFIED in hosted environment:** Complete `auth.users` / Auth recovery, end-to-end Storage object restore, effective hosted grants/owners audit, and full hosted disaster-recovery cutover.
- **Authorization gate:** **No authorization exists for further hosted migrations** (`000500`–`000900`) or production deployment.

## Known Documentation Gaps in Existing Merged Files

- `supabase/verification/README.md` on `main` documents the legacy `00500` rehearsal; PR #10 updates it for the `00600` cutoff.
- PR #19's `get_financial_reconciliation` exposes `event_gross_paise` (plus compatibility completed-only `gross_collection_paise`), while PR #20's `get_collection_report` calls event gross `gross_collection_paise`. Document/align clearly when integrating Phase 06C.
- Previously noted duplicated bullet block in `docs/database.md` (`00700` section) and stale `(draft)` headings in `docs/student-rpc.md` and `CHANGELOG.md` are **resolved** on this branch.

## Pending Work & Exact Next Tasks (Priority Order)

1. **Integration** — Prefer #22 first, then #10, #19 and #20. Reconcile #21 last. Preserve both sides of CHANGELOG.md and PROJECT_STATUS.md conflicts and rerun combined checks. Each merge requires owner approval.
2. **Complete independent review & merge of PR #10 (`000400`)** — Verify real staging PKCE recovery email, expired/reused link rejection, password change, two-device global sign-out, private logo replacement/removal, audit reconciliation on partial failure, and `00400` migration ordering.
3. **Complete final approval & merge of PR #19 (`000800`, `96db9ef`)** — Codex audit hardening landed and CI passed (`52571298179`).
4. **PR #20** — After #19 lands, verify the base and retarget #20 to `main` if needed. Check the diff contains only reporting changes and rerun CI before owner approval.
5. **Phase 06C — Real Fee Management, Collection, Receipts & Reports Frontend Integration** — Connect authenticated workspace behind default-disabled feature flags (e.g. `NEXT_PUBLIC_FEES_ENABLED`) to `000700`, `000800`, and `000900` RPCs; implement client-side PDF rendering (A4, A4-dual, A5 default, 80mm thermal) from immutable `receipt_snapshots` with zero persistent PDF storage; wire manual WhatsApp click-to-chat previews.
6. **End-to-End Staging Rehearsal & Private Beta Readiness** — Verify full Auth + Storage + grants + hosted DR recovery first; only after explicit approval, run preflights and apply `000500` → `000900`, configure custom SMTP (SPF/DKIM/DMARC), run real two-institute staging E2E tests for Admin and Accountant roles, and decide feature-flag enablement.
7. **Pre-launch Commercial Decisions (Deferred)** — Finalize tier feature eligibility (`src/lib/feature-config.ts`) and confirm launch pricing (Free ₹0 / Starter ₹499 / Growth ₹999).

See [docs/AI_HANDOVER.md](docs/AI_HANDOVER.md) for agent continuation instructions and [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) for dependency order.
