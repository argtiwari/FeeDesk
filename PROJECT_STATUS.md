# Project status

> **Last updated:** 2026-12-30<br>
> PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default.
>
> **Hosted staging remains separate.** Compare the hosted migration ledger with the repository, verify recovery of Auth, Storage, grants and app data, then test PKCE recovery, expired links, two-device logout and logo failure handling. Obtain explicit approval before any hosted migration or activation.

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

## Merged Phases (`main` at `63bea97`, plus PR #23 disabled merge)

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

### Subsequent Merged Pull Requests (through `main` at `63bea97`)

- [x] **CI reliability (PR #22, merged `fbeb63b`):** Raised WebKit timeout to 25m and database timeout to 10m; kept Chromium at 15m with bounded install retries.
- [x] **Phase 03C — Account & institute settings (PR #10, merged `b3edb08`):** Migration `20261224000400_account_settings.sql`, PKCE password recovery, password changes, profile/institute settings, private `institute-logo` Edge Function, and `plan_usage`.
- [x] **Phase 06B.2 — Payment ledger (PR #19, merged `e9d2edf`):** Migration `20261230000800_payment_ledger.sql` (independently audited at `96db9ef`).
- [x] **Phase 06B.3 — Financial reports (PR #20, merged `c8284ff`):** Migration `20261231000900_financial_reports.sql` (independently audited at `9f77f64`).
- [x] **Handover documentation (PR #21, merged `63bea97`):** Repository-verified handover and architecture documentation suite.
- [x] **Phase 06C.1A — Read-only fee foundation (PR #23, approved for disabled merge):** `NEXT_PUBLIC_FEES_ENABLED` remains disabled/unset in Cloudflare Pages `production` and `preview` until activation blockers resolve.

## Repository integration

- [Account settings](docs/account-settings.md) includes password recovery, profile editing and private logo handling. Verify the deployed Edge Function separately.
- [Payment ledger](docs/payment-rpc.md) includes transactional receipts, credit movements, refunds and corrections.
- [Reporting](docs/financial-reports-rpc.md) includes nine read RPCs. Apply credit once, keep negative net periods visible and use redacted statements for parents.
- See [developer handover](docs/AI_HANDOVER.md) before starting a branch.

## Completed independent audits

The owner supplied these prior independent audit results. GitHub records the original audited commits and successful Validate runs (database, prototype and WebKit). Hosted behavior remains a separate gate.

- **#19** at `96db9ef873369a837a0e1ef77f5048828896e454` corrected 11 defects. PostgreSQL 17 and 18 passed with 32 concurrency scenarios per version, zero reconciliation difference, intact receipt snapshots and verified migration and transaction rollback.
- **#20** at `9f77f6494177b33e9581a00a31ee0f5498bf6693` corrected 11 findings across nine reporting RPCs. PostgreSQL 17 and 18 passed, including reconciliation, confidentiality and security checks and scale testing through 1,050 students. This head includes the audited #19 commit.

Use targeted verification for changed code or new evidence. PR #22 (`c0c8919`, merged) passed Validate [52677076977](https://github.com/argtiwari/FeeDesk/actions/runs/52677076977). It raises WebKit to 25 minutes and database to 10 minutes, keeps Chromium at 15 minutes and allows two attempts per install step. Tests run once. The workflow has read-only contents access and no deploy step.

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

- The staging verification guide covers the 00600 cutoff. Verify financial migrations separately.
- PR #19's `get_financial_reconciliation` exposes `event_gross_paise` (plus compatibility completed-only `gross_collection_paise`), while PR #20's `get_collection_report` calls event gross `gross_collection_paise`. Document/align clearly when integrating Phase 06C.
- Previously noted duplicated bullet block in `docs/database.md` (`00700` section) and stale `(draft)` headings in `docs/student-rpc.md` and `CHANGELOG.md` are **resolved**.

## Pending Work & Exact Next Tasks (Priority Order)

1. **Hosted staging remains separate.** Compare the hosted migration ledger with the repository, verify recovery of Auth, Storage, grants and app data, then test PKCE recovery, expired links, two-device logout and logo failure handling. Obtain explicit approval before any hosted migration or activation.

2. **Phase 06C — Real Fee Management, Collection, Receipts & Reports Frontend Integration**
   - **Phase 06C.1A (PR #23 — approved for disabled merge behind `NEXT_PUBLIC_FEES_ENABLED=false`):** Read-only financial integration foundation behind default-disabled `NEXT_PUBLIC_FEES_ENABLED` (unset in Cloudflare Pages `production` and `preview`) — pure integer-paise utilities with strict Indian comma grouping (`src/lib/money.ts`), tenant-scoped validated API with cross-field contract checks and fail-closed handling for coded auth/permission errors and ambiguous `null` usage (`src/lib/fees-api.ts`), `get_fee_configuration` + `plan_usage` read-only workspace UI distinguishing latest saved, scheduled, and applicable `Asia/Kolkata` dates, exact 5-step fee resolution order, flag-OFF CI verification, and expanded E2E coverage. No writes, generation, collection, PDF, or WhatsApp integration.
   - **Open backend dependency (H1 — unresolved; owned by human backend engineer):** The Admin-only `fee_rules.note` policy is **already approved**, but `public.fee_rules.note` remains readable by active Accountants via direct PostgREST `SELECT` under `000700` RLS. UI hiding is defense in depth only — **H1 remains unresolved** until the human backend engineer lands a separate migration restricting direct Accountant reads.
   - **Step A2 / A2.1 — Financial Safety Foundation (PR #24, approved for disabled merge behind `NEXT_PUBLIC_FEES_ENABLED=false`):**
     - **Disabled foundation safety:** Approved for disabled merge behind `NEXT_PUBLIC_FEES_ENABLED=false` (verified unset on Cloudflare Pages `production` and `preview`; zero financial write paths exist).
     - **Frontend safeguards implemented:** Shared `callFeeRpc` preserves top-level PostgREST HTTP `status`; `fetchFeesFoundation` enforces `auth_invalid > permission_denied > other` precedence across parallel RPCs; `FeesFoundation` stabilizes `onRevalidate` via ref (bounded one-time revalidation); `FinancialIntentManager` (`src/lib/request-keys.ts`) adds `AttemptToken` CAS transitions, synchronous deeply frozen snapshots, sticky `everUncertain`, centralized `sessionEpoch`, live in-tab attempt tracking, optional Web Locks helper, storage-failure blocking, strict payload validation, and allowlisted metadata.
     - **Remaining client lifecycle findings (`A21-*`, deferred to Step A2.2 follow-up PR):** `A21-H01` (async intent generation check on delayed acquire/begin), `A21-H02` (failed post-submission uncertainty persistence), `A21-H03` (require explicitly active authenticated actor across logout/global sign-out/password-change/expiry/account-switch), `A21-H04` (corrupted storage empty-value/duplicate-slot/impossible-state checks), `A21-M01` (RPC contract boundary & prevent caller overriding request keys), `A21-M02` (conservative ambiguous gateway/502/code-only `22023` handling), `A21-M03` (genuinely opaque identifiers & strict request-key format validation), cleanup API separation from settlement, and `A21-L01` (doc accuracy).
     - **Backend-dependent guarantees (human backend engineer):** H1 `public.fee_rules.note` restriction, authoritative uncertain-transaction / request-key outcome lookup RPC, cross-device/browser duplicate-payment prevention, and hosted DB/DR verification. **Unresolved.**
     - **Approval status:** Financial write integration: **NOT APPROVED**. Production feature activation: **NOT APPROVED**. (Unit tests cover _simulated_ client commit-loss state transitions, NOT live PostgreSQL commit-loss evidence.)
   - **Step A2.2 / A2.3 — Financial lifecycle ownership & hardening (PR #25, head `9a6ac22d`, CI `52916144036` — approved for disabled consolidation only):**
     - **Authoritative state ownership:** Replaced overlapping per-manager maps (`stickyUncertain`, `pendingSyncBuckets`, `corruptedBuckets`, `liveInFlightAttempts`, `slotGenerations`) with ONE `WeakMap<StorageLike, TabCoordinator>` (intents, `dirty` flags, tombstones, corrupted buckets) plus explicit 3-state session eligibility (`inactive | suspended | active`).
     - **Codex acceptance verdict on `9a6ac22d`:** Disabled consolidation **APPROVED**; architecture direction **ACCEPTED**; generic financial lifecycle correctness **PARTIALLY ACCEPTED**; controlled operation-specific adapter development **CONDITIONALLY APPROVED**; real authenticated financial writes **NOT APPROVED**; hosted financial activation **NOT APPROVED**. (Independent PR #26 `feat/fee-billing-settings-foundation` `7654e747` remains disjoint.)
     - **Remaining A2.4 findings (follow-up draft PR after consolidation):**
       - **`A23-H01` (High):** Immutable recovery identity — block contradictory request keys, payload hashes, attempt IDs, and relevant fields on equal and newer versions; require full record consistency for equal-version acknowledgements.
       - **`A23-H02` (High):** Non-destructive settlement sync — preserve unknown unrelated records and corrupted storage during partial/repeated outages; keep pending sync blocked and prevent tombstones from erasing unrelated records.
       - **`A23-M01` (Medium):** Conflicting read auth evidence in `fetchFeesFoundation()` (`502+42501`, `500+PGRST301`, `429+42501`) must withhold financial config without triggering destructive logout on temporary gateway conflicts.
       - **`A23-M02` (Medium):** Incomplete HTTP `404` write classification (`404+40001`, `404+23514`, `404+PGRST301`, `404+42501`, plain proxy `404`) must not release unresolved request keys.
       - **`A23-M03` (Medium):** Recovered newer persisted `in_flight` records without a matching live owner must recover conservatively as `uncertain` while preserving request key and version arithmetic.
       - **`A23-M04` (Medium):** Restore removed A2.2 regression assertions (caller `request_key`, sparse/non-plain payloads, delayed acquire/begin, subsequent identical txns, prior-uncertainty auth rejection, malformed/whitespace/duplicate/unknown-field storage, invalid generated IDs, corruption preservation, duplicate begin across managers, changed payload) and fix equal-version ack fixture.
       - **`A23-L01` (Low):** Reject retry states with `attemptCount > 1 && !everUncertain`; align scoped health reporting with actual actor eligibility.
       - **`A23-L02` (Low):** Assess strong `activeCoordinators` Set lifetime/cleanup; keep docs accurate and distinguish client-side recovery from backend guarantees.
     - **Open environmental note:** Pre-existing intermittent Windows Next.js 16 static-export RSC prefetch `404` timing flake on `auth.spec.ts:440` (Linux CI Chromium & WebKit passed).
   - **Frontend activation blocker status:** **H2** and initial **M4** safeguards are merged disabled in PR #24 (`5efc770`); **PR #25** is **approved for disabled consolidation only** (generic lifecycle **PARTIALLY ACCEPTED**). **A2.4** (`A23-*`), **H1**, authoritative backend outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PostgreSQL commit-loss verification, and hosted DB/Auth/Storage/DR verification remain **unresolved**.
   - **Residual contract limitations (M2 & M3):** **M2:** `get_fee_configuration` returns only the single latest saved `late_fee_policy`, hiding an earlier active policy when the latest row is future-dated/scheduled, and provides no server-computed effective fee resolution. **M3:** Semantic cross-checks such as `plan_usage` returning `status = 'active'` with a past `expires`, `fee_categories.code` regex/length, and `archived_at` vs `created_at` ordering remain server-authoritative.
   - **Experimental helper limitation (M4 — initial hardening merged disabled in PR #24; Step A2.2 + backend recovery pending):** `FinancialIntentManager` (`src/lib/request-keys.ts`) replaces `RequestKeyManager`. It is **not** wired into writes; real financial write integration remains **NOT APPROVED** pending Step A2.2, authoritative backend outcome-lookup decisions, and Codex re-review.
   - **Deferred UI enhancement (L2):** Rule target UUID short refs (`Ref: <8-char>`) are a known limitation; bounded authorized target display-name lookup is deferred to **Phase 06C.1C**.
   - **Remaining Phase 06C work (future):** Fee configuration writes (06C.1B), target label lookups (06C.1C), monthly fee generation, payment collection, client-side PDF rendering (A4, A4-dual, A5 default, 80mm thermal) from immutable `receipt_snapshots`, financial reports, and manual WhatsApp click-to-chat previews.
3. **End-to-End Staging Rehearsal & Private Beta Readiness** — Verify full Auth + Storage + grants + hosted DR recovery first; only after explicit approval, run preflights and apply `000500` → `000900`, configure custom SMTP (SPF/DKIM/DMARC), run real two-institute staging E2E tests for Admin and Accountant roles, and decide feature-flag enablement.
4. **Pre-launch Commercial Decisions (Deferred)** — Finalize tier feature eligibility (`src/lib/feature-config.ts`) and confirm launch pricing (Free ₹0 / Starter ₹499 / Growth ₹999).

See [docs/AI_HANDOVER.md](docs/AI_HANDOVER.md) for agent continuation instructions and [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) for dependency order.
