# Changelog

## Step A2.4.2 — Failed acquisition rollback & operation-specific settlement isolation (draft PR #28)

- **A241-M01:** Updated `acquire()` (and `beginAttempt()` defensively) rollback paths to resolve the current authoritative map from `coord.entries.get(bk)` rather than a stale detached reference after `applyReconciliationPlan()`, removing only the exact failed intent/version and preserving unrelated siblings and tombstones.
- **A241-M02:** Replaced bucket-wide `recoveredFromTombstone` with per-slot `recoveredFromTombstones` (`Map<string, FinancialIntentRecord>`) and passed `{ target: { slotKey, intentId } }` into `flushBucket()` so terminal settlements return `uncertain_preserved` only when the recovered record belongs to that exact settling intent.
- **A241-L01:** Tightened `A24-M01` regression fixtures to use unique structurally valid envelope keys reaching candidate reconciliation, independently asserted dirty slots and tombstones via `__getBucketDebugStateForTest`, and aligned historical Windows authentication timing documentation with unresolved root-cause evidence.

## Step A2.4.1 — Settlement identity preservation & atomic reconciliation (draft PR #28)

- **A24-H01:** Expanded settlement `Tombstone` to store `{ settlement: "committed" | "definitive_failure", record: FinancialIntentRecord }` (cloned full immutable identity, attempt ID, count, version, timestamps, and progression). Both `markCommitted()` and `markDefinitiveFailure()` preserve trusted identity in memory first; reconciliation rejects contradictory equal-, older-, and newer-version persisted records, preserves raw storage, blocks replacement request-key adoption, and conservatively recovers genuinely newer same-identity records as `uncertain` (`uncertain_preserved`).
- **A24-M01:** Split reconciliation into pure `planBucketReconciliation()` (isolated cloned candidate maps, zero aliasing) and atomic `applyReconciliationPlan()`. Any validation failure leaves authoritative `coord.entries`, `coord.tombstones`, dirty flags, and live ownership untouched regardless of record ordering. `transitionToUncertain()` now preserves `flushed.reason` (reporting `corrupted_pending_state` accurately instead of hardcoding `storage_unavailable`).
- **A24-M02:** Removed the unsafe assumption that a different `intentId` occupying the same slot is older. Ambiguous different-intent records on active or tombstoned slots now fail closed as `corrupted_pending_state` while preserving raw storage and independent live outcome recording.
- **A24-L01:** Fixed contradictory ack test fixtures to read snapshots from `markUncertain()` (asserting `pendingRecoverySync === true` before reconciliation), use relative timestamps, and reach semantic validation paths cleanly. Updated documentation to use evidence-based wording for the Windows authentication timing failure and avoid claiming independent acceptance before review.
- **Scope boundary:** Client-side hardening only; PR #28 remains **DRAFT** pending focused independent acceptance and founder approval. Real authenticated financial writes and hosted financial activation remain **NOT APPROVED**.

## Step A2.4 — Immutable recovery identity, non-destructive sync & restored coverage (PR #28, reviewed head `cad3fdf`)

- Independent Codex review on `cad3fdf` returned **REQUEST CHANGES** (0 Critical, 1 High `A24-H01`, 2 Medium `A24-M01`/`A24-M02`, 1 Low `A24-L01`), addressed in Step A2.4.1 above.

- **A23-H01:** Enforced full immutable-identity checks (`schemaVersion`, `actorId`, `instituteId`, `operation`, `intentKey`, `intentId`, `requestKey`, `payloadHash`, `createdAt`) across all version comparisons, full record equality for equal-version acknowledgements, valid same-intent monotonic progression checks (including `pending → first attempt`), and cross-slot/cross-intent `intentId`/`requestKey` collision detection.
- **A23-H02:** Consolidated `readAndReconcileBucket()` so `flushBucket()` always reads and reconciles storage before writing/removing — preserving unknown unrelated valid records and never overwriting/deleting corrupted storage during outages or tombstoned settlements, while keeping live outcome recording independent of storage read availability.
- **A23-M01:** Added `FeeError.authConflict` for ambiguous `5xx`/`408`/`429` responses carrying auth/permission codes (`42501`, `PGRST301`, `PGRST303`, JWT errors) so `fetchFeesFoundation()` withholds configuration without triggering destructive logout kinds.
- **A23-M02:** Tightened HTTP `404` write classification in `classifyIntentError()` so plain proxy `404` and contradictory `404` responses (`40001`, `23514`, `PGRST301`, `42501`, etc.) preserve unresolved request keys while legitimate `P0002` and missing-resource codes remain definitive.
- **A23-M03:** Recovered newer persisted `in_flight` records lacking a matching live owner conservatively as `uncertain` (`stateVersion = 2k + 1`), preserving `requestKey` without requiring a browser reload.
- **A23-M04:** Restored A2.2 regression coverage (caller `request_key`, sparse arrays/non-plain objects, delayed acquire/begin, subsequent identical payments, prior uncertainty + 403, malformed/whitespace/duplicate/PII storage, invalid generated keys, corruption preservation, duplicate begin across managers, changed payloads) and fixed the equal-version ack fixture.
- **A23-L01 & A23-L02:** Enforced `everUncertain === (attemptCount > 1)` on persisted `in_flight` states, aligned scoped `getHealth(actorId, instituteId)` with active actor eligibility, bounded `activeCoordinators` tracking to stateful coordinators only, and refreshed documentation distinguishing client-side recovery from backend guarantees.
- **Scope boundary:** Client-side hardening only; real authenticated financial writes and hosted financial activation remain **NOT APPROVED** pending independent Codex acceptance, **H1**, authoritative backend outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PG commit-loss verification, and hosted DB/Auth/Storage/DR verification.

## Step A2.2 / A2.3 — Financial lifecycle ownership & hardening (PR #25, merged disabled `3064697`)

- Consolidated overlapping per-manager/module maps into a single `WeakMap<StorageLike, TabCoordinator>` in `src/lib/request-keys.ts` (`entries` with `dirty`, `tombstones`, `corruptedBuckets`, monotonic `slotSeq`) so all manager instances sharing storage observe one authoritative state.
- **A22-H01:** Uncertainty protection updates authoritative tab memory independently of storage read/write outages across multiple simultaneous transactions; tombstones prevent failed commit deletes from resurrecting stale records. (Storage-preservation edge cases remain under `A23-H02`.)
- **A22-H02:** Monotonic version merges reject older stored snapshots over newer transactions and reject contradictory equal-version uncertainty regressions. (Immutable identity & equal-version full consistency remain under `A23-H01`.)
- **A22-H03 & A22-M03:** Separated `suspendFinancialSession()` (temporary 503/network/re-verification — pauses new writes while preserving recoverable metadata) from destructive `invalidateFinancialSession()` (confirmed logout, 401/403, expiry, revoked workspace, password change/reset, global sign-out, account switch). `Protected` activates financial eligibility only after both Auth and workspace authorization succeed.
- **A22-M01 & A22-M02:** Kept read auth fail-closed while treating selected contradictory HTTP status + DB code combinations conservatively on writes; enforced closed-form reachable-state invariants (`pending: ver=1`, `in_flight: ver=2k`, `uncertain: ver=2k+1`), canonical ISO-8601 round-trip timestamps, safe-integer overflow guards, runtime `AttemptToken.sessionEpoch` validation, and SQL-valid `'Cash'` / `'UPI'` test fixtures.
- **Independent Codex verdict (head `9a6ac22d`, CI `52916144036`):** Disabled consolidation **APPROVED**; architecture direction **ACCEPTED**; generic financial lifecycle correctness **PARTIALLY ACCEPTED**; controlled operation-specific adapter development **CONDITIONALLY APPROVED**; real authenticated financial writes and hosted financial activation **NOT APPROVED**.
- **Remaining A2.4 findings (queued after PR #25 consolidation):** `A23-H01` (immutable recovery identity on equal/newer versions), `A23-H02` (non-destructive settlement sync preserving unknown/corrupted records), `A23-M01` (conflicting read auth evidence in `fetchFeesFoundation()`), `A23-M02` (incomplete HTTP `404` contradictory write classification), `A23-M03` (recovered in-flight ownership without matching live owner), `A23-M04` (restoring removed A2.2 regression assertions & equal-version ack fixture), `A23-L01` (`attemptCount > 1 && !everUncertain` invariant & scoped health alignment), and `A23-L02` (strong `activeCoordinators` lifetime assessment & doc accuracy).
- **Integration blockers:** **H1** (`fee_rules.note`), authoritative backend request-key outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PostgreSQL commit-loss verification, and hosted DB/Auth/Storage/DR verification remain unresolved. Windows authentication timing failure remains unresolved. Linux Chromium and WebKit CI passed. Root cause and baseline reproducibility require separate verification.

## Step A2 / A2.1 — Financial safety foundation (PR #24, disabled merge)

- Added shared `callFeeRpc` adapter (`src/lib/fees-api.ts`) preserving top-level PostgREST HTTP `status` so plain HTTP `401`/`403` responses without DB codes fail closed, and enforced parallel error precedence (`auth_invalid > permission_denied > other`) in `fetchFeesFoundation` (**A2-M01**). Preserved expired-subscription HTTP 200 read-only access.
- Stabilized `onRevalidate` via ref in `FeesFoundation` (`src/components/account/fees-integration.tsx`) for bounded one-time session/membership revalidation on `auth_invalid` and `permission_denied` without refetch loops.
- Hardened `FinancialIntentManager` (`src/lib/request-keys.ts`, replacing `RequestKeyManager`): `AttemptToken` CAS transitions (`A2-H01`), synchronous deeply immutable payload snapshots (`A2-H02`), permanent `everUncertain` preservation removing boolean-only `reconcileAndClear` (`A2-H03`), centralized `sessionEpoch` lifecycle wired to `Protected` (`A2-H04`), live in-tab attempt registry + optional Web Locks helper (`A2-H05`), hard fail-closed blocking on unavailable/quota/corrupted storage without deleting corrupt buckets (`A2-H06`), strict unsafe-integer/sparse-array/SQL-contract payload validation (`A2-M02`), and opaque intent keys + allowlisted error codes + exact-key envelope reconstruction (`A2-M03`).
- **Remaining findings & gates (`A2-L01`):** Approved for disabled merge only (`NEXT_PUBLIC_FEES_ENABLED=false`). Remaining client lifecycle findings (`A21-H01`–`A21-H04`, `A21-M01`–`A21-M03`, cleanup API separation, `A21-L01`) are queued for Step A2.2. Financial write integration and production activation are **NOT APPROVED**. Backend-dependent guarantees (H1 `fee_rules.note`, authoritative request-key outcome lookup, cross-device duplicate-payment prevention) remain unresolved under human backend engineer ownership.
- Added adversarial unit tests (`src/lib/request-keys.test.ts`, `src/lib/fees-api.test.ts`) and intercepted E2E regression tests (`tests/fees-integration.spec.ts`).

## Phase 06C.1A — Financial integration foundation (PR #23, disabled merge)

- Added default-disabled `NEXT_PUBLIC_FEES_ENABLED` flag (unset in Cloudflare Pages `production` and `preview`) and dynamic read-only `Fees` workspace tab in `/app/` with scrollable mobile nav (`minmax(64px, 1fr)` + focus scroll-into-view) and dedicated flag-OFF CI check verifying zero financial RPC requests when disabled.
- Added pure integer-paise parsing/formatting utilities (`src/lib/money.ts`) with strict Indian comma-grouping validation before stripping separators, real calendar-date/timestamp validation, and `Asia/Kolkata` date helpers.
- Added strict tenant-scoped read-only API infrastructure (`src/lib/fees-api.ts`) matching `000200` `consistent_term`, `000400` `plan_usage`, and `000700` `get_fee_configuration` contracts — fails closed on `401`/`403`/`42501`/`PGRST301`/`PGRST303` and ambiguous `null` usage, clears restricted state, revalidates session/membership via `Protected`, and rejects cross-tenant or inconsistent payloads. (Plain HTTP 401/403 responses where `@supabase/supabase-js` `PostgrestError` omits `status` remain an activation blocker.)
- Updated Fees UI to display exact 5-step database fee resolution order (`student_rule → batch_rule → batch_default → class_rule → class_default`) and distinguish latest saved, scheduled, and applicable dates in `Asia/Kolkata`.
- Documented unresolved backend dependency **H1** (Admin-only `fee_rules.note` policy already approved; backend migration owned by human backend engineer), **H2** plain HTTP 401/403 activation blocker, **M2**/**M3** residual contract limitations, `RequestKeyManager` non-production limitations (**M4**), and target UUID display deferral to Phase 06C.1C (**L2**).

## Combined staging readiness

- Reconciled account settings with the connected Classes and Students workspace and retained both database access suites. Added settings upgrade and rollback coverage.
- Added read-only ledger checks and bounded CLI workdirs. Replaced the staging direct-write workflow with RPC checks, private logo tests and guarded membership retirement that preserves enrollment history.

## Phase 06B.3 — Reporting audit

- Integrated the audited payment ledger at `96db9ef`. The [nine read-only reports](docs/financial-reports-rpc.md) reconcile event gross, reversals and refunds. Operator totals include refunds, mixed credit allocations appear once, and reversal codes stay private.
- Added detail cursors, scoped reminder contacts, real receipt upgrade fixtures, raw reconciliation checks and scale tests. The disposable concurrency harness observes the competing backend and retains the time-sensitive expiry test.
- Hosted staging, restore evidence and production rollout remain pending.

## Payment ledger (Phase 06B.2)

- Added immutable receipt snapshots and transactional collection, credit, reversal and refund RPCs. Restricted private notes and revalidated authorization after lock waits.
- Corrected advance discount rounding and source-specific clawbacks. Added period reconciliation and tests for late rollback, competing accountants and financial-year transitions.

## Financial database & fee generation engine (Phase 06B.1 — merged PR #18)

- Added `20261229000700_fee_generation_foundation.sql` covering fee categories, billing settings, versioned late-fee policies, effective-dated rules (`student → batch → class`), concessions/scholarships, append-only waivers, permanent fee charges, financial idempotency, and non-PII audit logs.
- Added set-based preview/execute monthly tuition generation with stale-preview rejection (`40001`), mid-month transfer history resolution, explicit zero vs missing fee handling, pro-rata/leap-year/free-last-N-days rules, and concurrency/upgrade/large-scale (>1,000 students) PostgreSQL tests.
- Confirmed Starter limit stays at **250** active students (proposed 199 cancelled) and documented the Phase 06B.2 payment/receipt contract (`RCP-YYYY-YY-00001`) in `docs/fee-rpc.md`.

## Connected classes and student verification

- Integrated the merged Classes workspace and exercised both modules against a shared synthetic roster. Both build flags remain opt-in.

## Student workspace integration (Phase 04B.2)

- Added the opt-in authenticated student directory, admission, profile edits, batch transfers, deactivation, reactivation and enrollment history.
- Added plan and batch capacity, duplicate confirmation, version conflict handling and same-request retries. The production default remains disabled.

## Fee management preview (Phase 06A)

- Added development-only fee structures, dues, collection, receipt and statement screens with fictional records.
- Reconciled payment allocations, advance discounts, credit, refunds, late fees and reversals. Added mobile navigation, duplicate warning, receipt and statement checks.
- Preserved assessed late fees on payment and added reasoned Admin waivers. Overdue totals include only the unpaid portion. Parent statements omit staff reasons.

## Classes and batches database (Phase 05B.1 — merged PR #13)

- Added tenant-scoped hierarchy RPCs, protected enrollment and legacy backfill checks. Updated the staging verifier for RPC-only hierarchy management and added PostgreSQL 17 coverage.

## Student lifecycle database (Phase 04B.1 — merged PR #15)

- Added versioned admissions and transitions, explicit profile clearing, admin history and bounded directory queries. Added actor-scoped retries, usage counts and upgrade and concurrency tests.

## Classes and batches preview

- Added a shared development-only roster with class, batch, archive, admission and transfer controls. Added short-screen and cross-route regression coverage.

## Student management preview

- Added development-only admissions, directory, CSV and print previews. Reject ambiguous CSV batch assignments.

## Phase 03C — Account security and settings (merged PR #10, `b3edb08`)

- Support the default Supabase recovery email with PKCE across tabs and retain optional token hash recovery.
- Added recovery, reauthenticated password changes, global sign-out and personal settings.
- Added admin institute details, private logos and authorized subscription usage. Signature images remain deferred.

## Phase 03B — Institute onboarding

- Added opt-in registration, PKCE email verification, pending review and atomic manual approval on the Free plan.

- Clarified email corrections and tightened registration spacing on short desktop screens.

## Phase 03A — Staff sign-in and protected workspace

- Added Supabase email/password login and a membership-checked workspace with role-aware navigation and sign-out.
- Added configuration guidance, simulated Auth browser tests and static export checks.

## Phase 02C — Hosted verification preparation

- Added an offline staging fixture generator and a manual Auth and Data API test runner. No hosted checks run automatically.

## Phase 02A — Supabase foundation

- Added versioned tenant, membership, subscription, academic, student and audit tables with RLS and serialized capacity checks.
- Added automatic student codes, accountant admissions, composite student references and audited subscription terms with read-only expiry.
- Added isolated PostgreSQL tests and a guide to access, migrations and recovery.

## Phase 01D.2 — Interactive marketing

- Added homepage-only sample payments, review, receipts, live fee totals and reset.
- Added synchronized monthly and yearly prices with computed savings and a student-count calculator.
- Added optional public WhatsApp enquiry links with editable drafts.
- Added unit and browser coverage for payment reconciliation, pricing boundaries, keyboard interaction and enquiry configuration.

## Phase 01D.1 — MyFeeDesk marketing and brand

- Added a public homepage with a responsive HTML fee register, notebook comparison, actual demo previews, planned pricing and accessible FAQ.
- Added the folded M, wordmarks, icons, social preview, local fonts and search metadata.
- Moved the demo to `/demo/` with separate navigation and noindex metadata. Old module bookmarks forward to the matching demo pages with their query and fragment.
- Extended static export and browser tests for both layouts and the transition between them.

## Phase 01B — Interactive prototype

- Clarified current and overdue balances, added pending fee filters and improved mobile search and payment reference handling.
- Added the responsive demo dashboard, student directory, pending fees and simulated collection flow.
- Added class, report, settings, profile and reminder previews.
- Extended validation to Chromium and WebKit from 320px to 1440px.

## 0.1.0 — Phase 01A

- Established FeeDesk engineering rules, setup instructions and phase tracking.
- Added a statically exported Next.js preview with responsive navigation, design tokens and release notes.
- Added automated type, lint, formatting, unit, production build and static browser checks.
